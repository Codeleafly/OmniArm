// ============================================================
// OmniArm ALL-IN-ONE Daily Driver Firmware (http://192.168.4.1 or Wi-Fi IP)
// Combines full 4-DOF control + Auto Wi-Fi Setup (NVS) + UDP CLI Auto-Discovery
// + Tailwind CSS CDN Dashboard (with clean offline fallback styles) — well under 2 MB!
//
// Locked Circuit (ESP32-WROOM-32, 38-Pin, No Purple Board):
//   BASE     -> GPIO 18 (D18, Right) | SHOULDER -> GPIO 19 (D19, Right)
//   ELBOW    -> GPIO 23 (D23, Right) | CLAW     -> GPIO 25 (D25, Left)
//   LED      -> GPIO 2  (D2)         | 1000uF Cap across +5V & GND | Common GND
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
bool apMode = true;

const PoseStep DEMO_PICK_DROP[] = {
  { 90,  90,  90,  40, 250 },
  { 45, 125, 110,  40, 350 },
  { 45, 130, 115, 120, 350 },
  { 45,  80,  90, 120, 250 },
  {135,  80,  90, 120, 250 },
  {135, 125, 105,  40, 350 },
  { 90,  90,  90,  90, 250 },
};

const char INDEX_HTML[] PROGMEM = R"HTML(
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OmniArm Dashboard</title>
<script src="https://cdn.tailwindcss.com"></script>
<style>
  body{font-family:system-ui,sans-serif;background:#09090b;color:#f4f4f5;margin:0;padding:12px}
  .card{background:#18181b;border:1px solid #27272a;border-radius:14px;padding:14px;margin-bottom:12px}
  .btn{border:0;border-radius:10px;padding:10px 12px;font-weight:700;cursor:pointer;font-size:13px}
  input[type=range]{width:100%;accent-color:#6366f1}
  input[type=text],input[type=password]{width:100%;box-sizing:border-box;background:#09090b;border:1px solid #3f3f46;color:#fff;border-radius:8px;padding:8px 10px}
</style>
</head>
<body class="bg-zinc-950 text-zinc-100 min-h-screen p-3">
<div class="max-w-lg mx-auto space-y-3">
  <div class="flex items-center justify-between px-1">
    <div>
      <h1 class="text-xl font-bold tracking-tight text-white">OmniArm <span class="text-indigo-400">4-DOF</span></h1>
      <p class="text-xs text-zinc-400">All-in-One Controller &amp; Auto-Connect Dashboard</p>
    </div>
    <span id="badge" class="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-900/60 text-emerald-300 border border-emerald-700/50">READY</span>
  </div>

  <div class="card bg-zinc-900 border border-zinc-800 rounded-2xl p-3.5 space-y-1">
    <div class="flex justify-between text-xs text-zinc-400">
      <span>Mode: <b id="mode" class="text-zinc-200">—</b></span>
      <span>IP: <b id="ip" class="text-zinc-200">—</b></span>
    </div>
    <div class="text-xs text-zinc-400">CLI Server: <b id="cli" class="text-indigo-300">Scanning UDP 8766...</b></div>
    <div class="text-xs text-zinc-400">Angles: <b id="ang" class="text-white">B90 S90 E90 C90</b> | Queue: <b id="q">0</b> | Int: <b id="ic">0</b></div>
  </div>

  <div class="card bg-zinc-900 border border-zinc-800 rounded-2xl p-3.5 space-y-2.5">
    <div class="text-xs font-semibold uppercase tracking-wider text-zinc-400">Joint Controls (SG92R 180&deg; Soft-Clamped)</div>
    <div><div class="flex justify-between text-xs mb-1"><span>Base (D18 • Right)</span><b id="vb">90&deg;</b></div><input id="b" type="range" min="10" max="170" value="90" oninput="mv()"></div>
    <div><div class="flex justify-between text-xs mb-1"><span>Shoulder (D19 • Right)</span><b id="vs">90&deg;</b></div><input id="s" type="range" min="20" max="160" value="90" oninput="mv()"></div>
    <div><div class="flex justify-between text-xs mb-1"><span>Elbow (D23 • Right)</span><b id="ve">90&deg;</b></div><input id="e" type="range" min="20" max="160" value="90" oninput="mv()"></div>
    <div><div class="flex justify-between text-xs mb-1"><span>Claw (D25 • Left)</span><b id="vc">90&deg;</b></div><input id="c" type="range" min="35" max="135" value="90" oninput="mv()"></div>
    <div class="grid grid-cols-2 gap-2 pt-1">
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-zinc-100" onclick="api('/api/grip?state=open')">OPEN CLAW</button>
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-zinc-100" onclick="api('/api/grip?state=close')">CLOSE CLAW</button>
    </div>
  </div>

  <div class="grid grid-cols-3 gap-2">
    <button class="btn bg-amber-500 hover:bg-amber-400 text-zinc-950" onclick="api('/api/interrupt')">INTERRUPT</button>
    <button class="btn bg-rose-600 hover:bg-rose-500 text-white" onclick="api('/api/estop?action=engage')">E-STOP</button>
    <button class="btn bg-emerald-600 hover:bg-emerald-500 text-white" onclick="api('/api/estop?action=clear')">RESUME</button>
  </div>

  <div class="card bg-zinc-900 border border-zinc-800 rounded-2xl p-3.5 space-y-2">
    <div class="text-xs font-semibold uppercase tracking-wider text-zinc-400">Calibration &amp; Demos</div>
    <button class="btn w-full bg-indigo-600 hover:bg-indigo-500 text-white" onclick="api('/api/center-seq')">AUTO 1-BY-1 CENTER 90&deg; (SAFE)</button>
    <div class="grid grid-cols-2 gap-2">
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-white" onclick="api('/api/sweep-test')">WIRING TEST</button>
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-white" onclick="api('/api/home')">HOME 90&deg;</button>
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-white" onclick="api('/api/wave')">WAVE DEMO</button>
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-white" onclick="api('/api/demo')">PICK &amp; DROP</button>
    </div>
    <div class="grid grid-cols-3 gap-2">
      <button class="btn bg-zinc-800 text-zinc-200" onclick="api('/api/speed?level=slow')">SLOW</button>
      <button class="btn bg-zinc-800 text-zinc-200" onclick="api('/api/speed?level=normal')">NORMAL</button>
      <button class="btn bg-zinc-800 text-zinc-200" onclick="api('/api/speed?level=fast')">FAST</button>
    </div>
  </div>

  <div class="card bg-zinc-900 border border-zinc-800 rounded-2xl p-3.5 space-y-2">
    <div class="text-xs font-semibold uppercase tracking-wider text-zinc-400">Wi-Fi Auto-Connect (Saved Privately in ESP32 NVS)</div>
    <input id="ssid" type="text" placeholder="Wi-Fi Name (SSID)">
    <input id="pass" type="password" placeholder="Wi-Fi Password">
    <input id="tok" type="password" placeholder="Optional X-OmniArm-Token">
    <div class="grid grid-cols-2 gap-2">
      <button class="btn bg-indigo-600 hover:bg-indigo-500 text-white" onclick="saveWifi()">SAVE &amp; REBOOT</button>
      <button class="btn bg-zinc-800 hover:bg-zinc-700 text-zinc-200" onclick="api('/api/wifi/clear','POST')">RESET TO AP</button>
    </div>
    <p id="msg" class="text-xs text-zinc-400"></p>
  </div>

  <div class="text-center text-[11px] text-zinc-500 pb-2">
    ESP32-WROOM-32 38-Pin &bull; 1000&mu;F Cap (+5V/&minus;) &bull; Common GND &bull; 5V/2A+
  </div>
</div>

<script>
let t=0;
function hdr(){const h={};const tk=document.getElementById('tok').value.trim();if(tk)h['X-OmniArm-Token']=tk;return h;}
async function api(u,m='GET'){
  try{
    const r=await fetch(u,{method:m,headers:hdr()});
    const d=await r.json();
    paint(d);
    document.getElementById('msg').textContent=d.message||(r.ok?'OK':'HTTP '+r.status);
  }catch(e){document.getElementById('msg').textContent='Offline: '+e.message;}
}
function mv(){
  vb.textContent=b.value+'\u00b0';vs.textContent=s.value+'\u00b0';
  ve.textContent=e.value+'\u00b0';vc.textContent=c.value+'\u00b0';
  clearTimeout(t);
  t=setTimeout(()=>api(`/api/move?base=${b.value}&shoulder=${s.value}&elbow=${e.value}&claw=${c.value}&interrupt=1`),45);
}
async function saveWifi(){
  const fd=new URLSearchParams({ssid:ssid.value.trim(),pass:pass.value});
  try{
    const r=await fetch('/api/wifi/save',{method:'POST',headers:{...hdr(),'Content-Type':'application/x-www-form-urlencoded'},body:fd});
    const d=await r.json();
    msg.textContent=d.message||('HTTP '+r.status);
  }catch(e){msg.textContent='Error: '+e.message;}
}
function paint(d){
  if(!d||!d.ok)return;
  if(d.angles)ang.textContent=`B${d.angles.base} S${d.angles.shoulder} E${d.angles.elbow} C${d.angles.claw}`;
  if(d.mode)mode.textContent=d.mode;
  if(d.ip)ip.textContent=d.ip;
  if(d.cliServer)cli.textContent=d.cliServer;
  if(d.queuePending!==undefined)q.textContent=d.queuePending;
  if(d.interruptCount!==undefined)ic.textContent=d.interruptCount;
  if(d.estop){badge.textContent='E-STOP';badge.className='text-xs font-semibold px-2.5 py-1 rounded-full bg-rose-900/70 text-rose-300 border border-rose-700';}
  else{badge.textContent=d.moving?'MOVING':'READY';badge.className='text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-900/60 text-emerald-300 border border-emerald-700/50';}
}
setInterval(()=>api('/api/status'),2500);
api('/api/status');
</script>
</body>
</html>
)HTML";

void addSecurityHeaders() {
  server.sendHeader("X-Content-Type-Options", "nosniff");
  server.sendHeader("X-Frame-Options", "DENY");
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Referrer-Policy", "no-referrer");
}

bool constantTimeEquals(const String& a, const char* b) {
  size_t lenA = a.length();
  size_t lenB = strlen(b);
  size_t maxLen = (lenA > lenB) ? lenA : lenB;
  uint8_t diff = (lenA ^ lenB) & 0xFF;
  for (size_t i = 0; i < maxLen; i++) {
    uint8_t ca = (i < lenA) ? (uint8_t)a[i] : 0;
    uint8_t cb = (i < lenB) ? (uint8_t)b[i] : 0;
    diff |= (ca ^ cb);
  }
  return diff == 0;
}

bool authorizeRequest() {
  if (strlen(OMNIARM_API_TOKEN) == 0) return true;
  if (!server.hasHeader("X-OmniArm-Token")) {
    addSecurityHeaders();
    server.send(401, "application/json", "{\"ok\":false,\"error\":\"ERR_AUTH_FAILED\"}");
    return false;
  }
  if (!constantTimeEquals(server.header("X-OmniArm-Token"), OMNIARM_API_TOKEN)) {
    addSecurityHeaders();
    server.send(403, "application/json", "{\"ok\":false,\"error\":\"ERR_AUTH_FAILED\"}");
    return false;
  }
  return true;
}

bool parseStrictAngle(const String& raw, int& outVal) {
  if (raw.length() == 0 || raw.length() > 3) return false;
  for (size_t i = 0; i < raw.length(); i++) {
    if (!isDigit(raw[i])) return false;
  }
  int val = raw.toInt();
  if (val < 0 || val > 180) return false;
  outVal = val;
  return true;
}

bool readOptionalAngle(const char* name, int& outVal) {
  outVal = -1;
  if (!server.hasArg(name)) return true;
  return parseStrictAngle(server.arg(name), outVal);
}

void sendBadRequest(const char* msg) {
  addSecurityHeaders();
  server.send(400, "application/json",
    String("{\"ok\":false,\"error\":\"ERR_INVALID_PAYLOAD\",\"message\":\"") + msg + "\"}");
}

void sendStatusJson(bool interrupted = false) {
  addSecurityHeaders();
  String json = "{";
  json += "\"ok\":true,\"platform\":\"esp32\",";
  json += "\"mode\":\"" + String(apMode ? "AP" : "WiFi") + "\",";
  json += "\"ip\":\"" + (apMode ? WiFi.softAPIP().toString() : WiFi.localIP().toString()) + "\",";
  json += "\"cliServer\":\"" + (discoveredHost.length() ? ("ws://" + discoveredHost + ":" + String(discoveredPort)) : "") + "\",";
  json += "\"angles\":{\"base\":" + String(arm.currentAngle(0))
        + ",\"shoulder\":" + String(arm.currentAngle(1))
        + ",\"elbow\":" + String(arm.currentAngle(2))
        + ",\"claw\":" + String(arm.currentAngle(3)) + "},";
  json += "\"moving\":" + String(arm.isMoving() ? "true" : "false") + ",";
  json += "\"estop\":" + String(arm.isEstop() ? "true" : "false") + ",";
  json += "\"ledOn\":" + String(arm.isLedOn() ? "true" : "false") + ",";
  json += "\"queuePending\":" + String(arm.queuePending()) + ",";
  json += "\"interruptCount\":" + String(arm.interruptCount()) + ",";
  json += "\"interrupted\":" + String(interrupted ? "true" : "false") + ",";
  json += "\"epoch\":" + String(arm.epoch()) + ",";
  json += "\"uptimeMs\":" + String(millis()) + "}";
  server.send(200, "application/json", json);
}

void startFallbackAp() {
  apMode = true;
  uint64_t mac = ESP.getEfuseMac();
  char ssid[32];
  snprintf(ssid, sizeof(ssid), "%s-%04X", OMNIARM_AP_SSID_PREFIX, (uint16_t)(mac & 0xFFFF));
  WiFi.mode(WIFI_AP);
  WiFi.softAP(ssid, OMNIARM_AP_PASS, 1, 0, OMNIARM_MAX_CLIENTS);
  Serial.print("AP Mode ready: ");
  Serial.print(ssid);
  Serial.print(" @ http://");
  Serial.println(WiFi.softAPIP());
}

bool joinSavedWifi() {
  if (wifiSsid.length() == 0) return false;
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 9000) {
    arm.update();
    delay(50);
  }
  if (WiFi.status() == WL_CONNECTED) {
    apMode = false;
    udp.begin(DISCOVERY_PORT);
    Serial.print("Wi-Fi connected: http://");
    Serial.println(WiFi.localIP());
    return true;
  }
  return false;
}

void pollDiscoveryBeacon() {
  if (apMode || WiFi.status() != WL_CONNECTED) return;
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
    startFallbackAp();
  }

  const char* headerKeys[] = { "X-OmniArm-Token" };
  server.collectHeaders(headerKeys, 1);

  server.on("/", HTTP_GET, []() {
    addSecurityHeaders();
    server.send_P(200, "text/html", INDEX_HTML);
  });

  server.on("/api/status", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    sendStatusJson(false);
  });

  server.on("/api/pinmap", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    addSecurityHeaders();
    server.send(200, "application/json",
      "{\"ok\":true,\"board\":\"ESP32-WROOM-32-38pin\",\"servo\":\"SG92R-180\","
      "\"pins\":{\"base\":18,\"shoulder\":19,\"elbow\":23,\"claw\":25,\"led\":2},"
      "\"sides\":{\"base\":\"right\",\"shoulder\":\"right\",\"elbow\":\"right\",\"claw\":\"left\"},"
      "\"power\":{\"rail\":\"5V/2A+\",\"capacitor\":\"1000uF\",\"commonGnd\":true}}");
  });

  server.on("/api/move", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    int b, s, e, c;
    if (!readOptionalAngle("base", b) || !readOptionalAngle("shoulder", s) ||
        !readOptionalAngle("elbow", e) || !readOptionalAngle("claw", c)) {
      sendBadRequest("Angles must be integers between 0 and 180.");
      return;
    }
    if (b < 0 && s < 0 && e < 0 && c < 0) {
      sendBadRequest("Provide at least one joint angle.");
      return;
    }
    bool preempt = server.hasArg("interrupt") && server.arg("interrupt") == "1";
    arm.setTarget(b, s, e, c, preempt);
    sendStatusJson(preempt);
  });

  server.on("/api/home", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    arm.goHome(true);
    sendStatusJson(true);
  });

  server.on("/api/center-seq", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    arm.enqueueSequentialCenter90(true);
    sendStatusJson(true);
  });

  server.on("/api/sweep-test", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    arm.enqueueSweepTest(true);
    sendStatusJson(true);
  });

  server.on("/api/wave", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    arm.enqueueWaveDemo(true);
    sendStatusJson(true);
  });

  server.on("/api/grip", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    String state = server.hasArg("state") ? server.arg("state") : "open";
    if (state == "open") arm.setTarget(-1, -1, -1, CLAW_OPEN_DEG, true);
    else if (state == "close") arm.setTarget(-1, -1, -1, CLAW_CLOSE_DEG, true);
    else { sendBadRequest("state must be open or close."); return; }
    sendStatusJson(true);
  });

  server.on("/api/led", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    String on = server.hasArg("on") ? server.arg("on") : "0";
    if (on == "1" || on == "true") arm.setLed(true);
    else if (on == "0" || on == "false") arm.setLed(false);
    else { sendBadRequest("on must be 1 or 0."); return; }
    sendStatusJson(false);
  });

  server.on("/api/speed", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    String level = server.hasArg("level") ? server.arg("level") : "normal";
    if (level == "slow") arm.setSpeed(1, 25);
    else if (level == "normal") arm.setSpeed(2, 15);
    else if (level == "fast") arm.setSpeed(4, 10);
    else { sendBadRequest("level must be slow, normal, or fast."); return; }
    sendStatusJson(false);
  });

  server.on("/api/interrupt", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    bool didInterrupt = arm.interrupt();
    int b, s, e, c;
    if (!readOptionalAngle("base", b) || !readOptionalAngle("shoulder", s) ||
        !readOptionalAngle("elbow", e) || !readOptionalAngle("claw", c)) {
      sendBadRequest("Angles must be integers between 0 and 180.");
      return;
    }
    if (b >= 0 || s >= 0 || e >= 0 || c >= 0) {
      arm.setTarget(b, s, e, c, false);
    }
    sendStatusJson(didInterrupt);
  });

  // Safety-first: E-STOP engage is ALWAYS allowed (never blocked).
  server.on("/api/estop", HTTP_GET, []() {
    String action = server.hasArg("action") ? server.arg("action") : "engage";
    if (action == "clear") {
      if (!authorizeRequest()) return;
      arm.clearEstop();
    } else if (action == "engage") {
      arm.engageEstop();
    } else {
      sendBadRequest("action must be engage or clear.");
      return;
    }
    sendStatusJson(true);
  });

  server.on("/api/demo", HTTP_GET, []() {
    if (!authorizeRequest()) return;
    arm.enqueueSequence(DEMO_PICK_DROP, sizeof(DEMO_PICK_DROP) / sizeof(PoseStep), true);
    sendStatusJson(true);
  });

  // Save Wi-Fi credentials privately in ESP32 NVS Flash via POST (never in URL logs or Git!)
  server.on("/api/wifi/save", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    String s = server.arg("ssid");
    String p = server.arg("pass");
    if (s.length() == 0 || s.length() > 32 || (p.length() > 0 && (p.length() < 8 || p.length() > 63))) {
      sendBadRequest("SSID must be 1..32 chars; password empty or 8..63 chars.");
      return;
    }
    prefs.begin("omniarm", false);
    prefs.putString("ssid", s);
    prefs.putString("pass", p);
    prefs.end();
    addSecurityHeaders();
    server.send(200, "application/json", "{\"ok\":true,\"message\":\"Wi-Fi saved in NVS. Rebooting...\"}");
    delay(300);
    ESP.restart();
  });

  server.on("/api/wifi/clear", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    prefs.begin("omniarm", false);
    prefs.clear();
    prefs.end();
    addSecurityHeaders();
    server.send(200, "application/json", "{\"ok\":true,\"message\":\"Wi-Fi cleared. Rebooting to AP mode...\"}");
    delay(300);
    ESP.restart();
  });

  server.onNotFound([]() {
    addSecurityHeaders();
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"ERR_UNKNOWN_COMMAND\"}");
  });

  server.begin();
}

void loop() {
  arm.update();
  server.handleClient();
  pollDiscoveryBeacon();
}
