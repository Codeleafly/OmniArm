// ============================================================
// Stage 5: OmniArm Compact BLE Auto-Provision + UDP Auto-Discovery Client
// Architecture:
//   - CLI (`omniarm serve`) = CENTRAL SERVER (WS :8765 + UDP Beacon :8766)
//   - Android APK           = CLIENT (Camera + Torch + Sliders + E-STOP)
//   - ESP32-WROOM-32        = CLIENT (4x SG92R + Preemptive Interrupt)
//
// How Zero-IP Auto-Connect works:
//   1. First time (or when Wi-Fi changes): connect to BLE "OmniArm-XXXX"
//      and write "WIFI_SSID|WIFI_PASSWORD" to the Config Characteristic.
//   2. ESP32 saves credentials in NVS Flash (`Preferences`) and joins Wi-Fi.
//   3. ESP32 listens on UDP port 8766 for `omniarm serve` beacon:
//        {"omniarm":1,"port":8765,"name":"omniarm-server"}
//      -> Automatically learns the CLI server's live IP even after DHCP changes!
// ============================================================

#include <WiFi.h>
#include <WiFiUdp.h>
#include <Preferences.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <omniarm_config.h>
#include <motion_engine.h>

#define SERVICE_UUID "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define CONFIG_UUID  "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
#define STATUS_UUID  "6e400003-b5a3-f393-e0a9-e50e24dcca9e"

constexpr uint16_t DISCOVERY_PORT = 8766;

OmniArmMotionEngine arm;
Preferences prefs;
WiFiUDP udp;
BLECharacteristic* statusChar = nullptr;

String wifiSsid = "";
String wifiPass = "";
String discoveredHost = "";
uint16_t discoveredPort = 8765;
bool wifiConnectRequested = false;

void saveWifiAndReconnect(const String& payload) {
  int sep = payload.indexOf('|');
  if (sep <= 0 || sep >= (int)payload.length() - 1) return;
  wifiSsid = payload.substring(0, sep);
  wifiPass = payload.substring(sep + 1);
  if (wifiSsid.length() > 32 || wifiPass.length() > 64) return;

  prefs.begin("omniarm", false);
  prefs.putString("ssid", wifiSsid);
  prefs.putString("pass", wifiPass);
  prefs.end();

  wifiConnectRequested = true;
}

class ConfigCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* pChar) override {
    String val = pChar->getValue().c_str();
    if (val == "STOP") {
      arm.engageEstop();
    } else if (val == "INT") {
      arm.interrupt();
    } else if (val == "HOME") {
      arm.goHome(true);
    } else if (val == "CENTER90") {
      arm.enqueueSequentialCenter90(true);
    } else if (val.indexOf('|') > 0) {
      saveWifiAndReconnect(val);
    }
  }
};

void updateBleStatus(const String& msg) {
  if (statusChar != nullptr) {
    statusChar->setValue(msg.c_str());
    statusChar->notify();
  }
}

void connectWifi() {
  if (wifiSsid.length() == 0) return;
  Serial.print("Connecting Wi-Fi: ");
  Serial.println(wifiSsid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 10000) {
    arm.update();
    delay(50);
  }
  if (WiFi.status() == WL_CONNECTED) {
    udp.begin(DISCOVERY_PORT);
    String info = "WIFI:" + WiFi.localIP().toString();
    Serial.println(info);
    updateBleStatus(info);
  } else {
    updateBleStatus("WIFI_FAIL");
  }
}

void pollDiscoveryBeacon() {
  if (WiFi.status() != WL_CONNECTED) return;
  int packetSize = udp.parsePacket();
  if (packetSize <= 0 || packetSize > 256) return;

  char buf[257];
  int len = udp.read(buf, 256);
  if (len <= 0) return;
  buf[len] = '\0';

  if (strstr(buf, "\"omniarm\":1") != nullptr) {
    IPAddress sender = udp.remoteIP();
    if (discoveredHost != sender.toString()) {
      discoveredHost = sender.toString();
      const char* portPos = strstr(buf, "\"port\":");
      if (portPos != nullptr) {
        int p = atoi(portPos + 7);
        if (p > 0 && p < 65536) discoveredPort = (uint16_t)p;
      }
      String msg = "SERVER:ws://" + discoveredHost + ":" + String(discoveredPort);
      Serial.println(msg);
      updateBleStatus(msg);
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

  uint64_t mac = ESP.getEfuseMac();
  char bleName[24];
  snprintf(bleName, sizeof(bleName), "OmniArm-%04X", (uint16_t)(mac & 0xFFFF));

  BLEDevice::init(bleName);
  BLEServer* server = BLEDevice::createServer();
  BLEService* service = server->createService(SERVICE_UUID);

  BLECharacteristic* cfgChar = service->createCharacteristic(
    CONFIG_UUID,
    BLECharacteristic::PROPERTY_WRITE
  );
  cfgChar->setCallbacks(new ConfigCallbacks());

  statusChar = service->createCharacteristic(
    STATUS_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
  );
  statusChar->setValue("READY");

  service->start();
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();

  Serial.print("BLE Auto-Connect Ready: ");
  Serial.println(bleName);

  if (wifiSsid.length() > 0) {
    connectWifi();
  }
}

void loop() {
  arm.update();
  if (wifiConnectRequested) {
    wifiConnectRequested = false;
    connectWifi();
  }
  pollDiscoveryBeacon();
}
