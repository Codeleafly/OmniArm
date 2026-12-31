// ============================================================
// Stage 5: OmniArm Compact Zero-IP Auto-Connect Client
// Architecture:
//   - CLI (`omniarm serve --host 0.0.0.0`) = CENTRAL SERVER (WS :8765 + UDP :8766)
//   - Android APK                          = CLIENT (Camera + Torch + Sliders + AUTO-FIND)
//   - ESP32-WROOM-32                       = CLIENT (4x SG92R + Preemptive Interrupt)
//
// Zero-IP Auto-Discovery (no Bluetooth bloat — saves ~600 KB flash!):
//   1. If no Wi-Fi saved yet (or router changed), ESP32 starts AP "OmniArm-XXXX"
//      at http://192.168.4.1 with a tiny 1-page Wi-Fi setup form.
//   2. Credentials save in NVS Flash (`Preferences`) permanently.
//   3. On every boot, ESP32 joins Wi-Fi & listens on UDP 8766 for the CLI server:
//        {"omniarm":1,"port":8765,"name":"omniarm-server"}
//      -> Automatically tracks CLI server IP even when DHCP changes it!
// ============================================================

#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <Preferences.h>
#include <omniarm_config.h>
#include <motion_engine.h>

constexpr uint16_t DISCOVERY_PORT = 8766;

OmniArmMotionEngine arm;
Preferences prefs;
WiFiUDP udp;
WebServer server(80);

String wifiSsid = "";
String wifiPass = "";
String discoveredHost = "";
uint16_t discoveredPort = 8765;
bool setupMode = false;

void addHeaders() {
  server.sendHeader("X-Content-Type-Options", "nosniff");
  server.sendHeader("Cache-Control", "no-store");
}

void startSetupAp() {
  setupMode = true;
  uint64_t mac = ESP.getEfuseMac();
  char ssid[32];
  snprintf(ssid, sizeof(ssid), "%s-%04X", OMNIARM_AP_SSID_PREFIX, (uint16_t)(mac & 0xFFFF));
  WiFi.mode(WIFI_AP);
  WiFi.softAP(ssid, OMNIARM_AP_PASS, 1, 0, OMNIARM_MAX_CLIENTS);
  Serial.print("Setup AP: ");
  Serial.print(ssid);
  Serial.println(" @ http://192.168.4.1");
}

bool joinSavedWifi() {
  if (wifiSsid.length() == 0) return false;
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 10000) {
    arm.update();
    delay(50);
  }
  if (WiFi.status() == WL_CONNECTED) {
    setupMode = false;
    udp.begin(DISCOVERY_PORT);
    Serial.print("Wi-Fi connected: ");
    Serial.println(WiFi.localIP());
    return true;
  }
  return false;
}

void pollDiscoveryBeacon() {
  if (setupMode || WiFi.status() != WL_CONNECTED) return;
  int packetSize = udp.parsePacket();
  if (packetSize <= 0 || packetSize > 256) return;

  char buf[257];
  int len = udp.read(buf, 256);
  if (len <= 0) return;
  buf[len] = '\0';

  if (strstr(buf, "\"omniarm\":1") != nullptr) {
    String sender = udp.remoteIP().toString();
    if (discoveredHost != sender) {
      discoveredHost = sender;
      const char* portPos = strstr(buf, "\"port\":");
      if (portPos != nullptr) {
        int p = atoi(portPos + 7);
        if (p > 0 && p < 65536) discoveredPort = (uint16_t)p;
      }
      Serial.print("Auto-discovered CLI server: ws://");
      Serial.print(discoveredHost);
      Serial.print(":");
      Serial.println(discoveredPort);
    }
  }
}

void setup() {
  Serial.begin(115200);
  arm.begin();

  prefs.begin("omniarm", true);
  wifiSsid = prefs.getString("ssid", "");
  wifiPass = prefs.getString("pass", "");
  prefs.end();

  if (!joinSavedWifi()) {
    startSetupAp();
  }

  server.on("/", HTTP_GET, []() {
    addHeaders();
    String html = F(
      "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'>"
      "<body style='font-family:sans-serif;background:#111;color:#eee;padding:16px'>"
      "<h3>OmniArm Auto-Connect</h3><form action=/save method=get>"
      "SSID:<br><input name=s style='width:100%;padding:8px'><br><br>"
      "Password:<br><input name=p type=password style='width:100%;padding:8px'><br><br>"
      "<button style='padding:10px 18px'>Save &amp; Connect</button></form></body>"
    );
    server.send(200, "text/html", html);
  });

  server.on("/save", HTTP_GET, []() {
    addHeaders();
    String s = server.arg("s");
    String p = server.arg("p");
    if (s.length() == 0 || s.length() > 32 || p.length() > 64) {
      server.send(400, "application/json", "{\"ok\":false,\"error\":\"ERR_INVALID_PAYLOAD\"}");
      return;
    }
    prefs.begin("omniarm", false);
    prefs.putString("ssid", s);
    prefs.putString("pass", p);
    prefs.end();
    server.send(200, "application/json", "{\"ok\":true,\"message\":\"Saved. Rebooting...\"}");
    delay(300);
    ESP.restart();
  });

  server.on("/api/status", HTTP_GET, []() {
    addHeaders();
    String json = "{\"ok\":true,\"platform\":\"esp32\",\"mode\":\"";
    json += setupMode ? "setup_ap" : "client";
    json += "\",\"ip\":\"" + (setupMode ? WiFi.softAPIP().toString() : WiFi.localIP().toString());
    json += "\",\"cliServer\":\"" + (discoveredHost.length() ? ("ws://" + discoveredHost + ":" + String(discoveredPort)) : "") + "\"}";
    server.send(200, "application/json", json);
  });

  server.on("/api/estop", HTTP_GET, []() {
    addHeaders();
    String action = server.hasArg("action") ? server.arg("action") : "engage";
    if (action == "clear") arm.clearEstop();
    else arm.engageEstop();
    server.send(200, "application/json", String("{\"ok\":true,\"estop\":") + (arm.isEstop() ? "true" : "false") + "}");
  });

  server.on("/api/interrupt", HTTP_GET, []() {
    addHeaders();
    bool hit = arm.interrupt();
    server.send(200, "application/json", String("{\"ok\":true,\"interrupted\":") + (hit ? "true" : "false") + "}");
  });

  server.on("/api/center-seq", HTTP_GET, []() {
    addHeaders();
    arm.enqueueSequentialCenter90(true);
    server.send(200, "application/json", "{\"ok\":true,\"seq\":\"center90\"}");
  });

  server.on("/api/home", HTTP_GET, []() {
    addHeaders();
    arm.goHome(true);
    server.send(200, "application/json", "{\"ok\":true,\"pose\":\"home\"}");
  });

  server.begin();
}

void loop() {
  arm.update();
  server.handleClient();
  pollDiscoveryBeacon();
}
