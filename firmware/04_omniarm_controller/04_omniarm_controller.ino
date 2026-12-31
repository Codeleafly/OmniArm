// ============================================================
// OmniArm ALL-IN-ONE Daily Driver Firmware (http://192.168.4.1 or Wi-Fi IP)
// Single consolidated sketch replacing legacy 01/02/03 sketches:
//   - Staggered 1-by-1 90 deg boot centering (prevents brownout spike)
//   - Full 4-DOF non-blocking smooth motion + preemptive interrupt + E-STOP
//   - Auto 1-by-1 Center 90, Wiring Test, Wave & Pick/Drop demos
//   - Serial test shortcuts: 9|t|w|p|h|s|e|c
//   - Auto Wi-Fi Setup (NVS) with reconnect + fallback AP
//   - Hardened UDP 8766 CLI Server Auto-Discovery (15s TTL + optional HMAC tag)
//   - 100% offline self-contained dashboard CSS (no CDN dependency!)
//
// OTA Trade-off: ArduinoOTA is intentionally omitted in v0.0.1-alpha to keep
// the merged binary compact (< 2 MB) and avoid exposing an unauthenticated
// flash surface on demo Wi-Fi. Optional OTA may be added behind a build flag
// after hardware bring-up.
//
// Locked Circuit (ESP32-WROOM-32, 38-Pin, No Purple Board):
//   BASE     -> GPIO 18 (D18, Right) | SHOULDER -> GPIO 19 (D19, Right)
//   ELBOW    -> GPIO 23 (D23, Right) | CLAW     -> GPIO 25 (D25, Left)
//   LED      -> GPIO 2  (D2)         | 1000uF Cap across +5V & GND | Common GND
// ============================================================

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <WebServer.h>
#include <Preferences.h>
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 4
#include <psa/crypto.h>
#else
#include <mbedtls/md.h>
#endif
#include <omniarm_config.h>
#include <motion_engine.h>

constexpr uint16_t DISCOVERY_PORT = 8766;
constexpr uint32_t DISCOVERY_TTL_MS = 15000;
constexpr uint32_t WIFI_CHECK_INTERVAL_MS = 10000;
constexpr uint8_t  WIFI_MAX_RECONNECT_RETRIES = 3;

OmniArmMotionEngine arm;
Preferences prefs;
WiFiUDP udp;
WebServer server(80);

String wifiSsid = "";
String wifiPass = "";
String discoveredHost = "";
uint16_t discoveredPort = 8765;
uint32_t lastBeaconMs = 0;
uint32_t lastWifiCheckMs = 0;
uint8_t wifiRetryCount = 0;
bool apMode = true;

// Single canonical Pick & Drop demo definition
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
<style>
  *{box-sizing:border-box}
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#09090b;color:#f4f4f5;margin:0;padding:12px;line-height:1.35}
  .wrap{max-width:512px;margin:0 auto}
  .card{background:#18181b;border:1px solid #27272a;border-radius:14px;padding:14px;margin-bottom:12px}
  .flex{display:flex;align-items:center}
  .between{justify-content:space-between}
  .gap{gap:8px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
  h1{margin:0;font-size:20px;letter-spacing:-.02em}
  .accent{color:#818cf8}
  .sub{margin:2px 0 0;font-size:12px;color:#a1a1aa}
  .lbl{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#a1a1aa;margin-bottom:8px}
  .row{display:flex;justify-content:space-between;font-size:12px;color:#a1a1aa;margin-bottom:4px}
  .row b{color:#e4e4e7}
  .badge{font-size:11px;font-weight:700;padding:4px 10px;border-radius:999px;border:1px solid #047857;background:#064e3b;color:#6ee7b7}
  .badge.stop{border-color:#be123c;background:#4c0519;color:#fda4af}
  .badge.move{border-color:#4338ca;background:#1e1b4b;color:#a5b4fc}
  .btn{border:0;border-radius:10px;padding:10px 8px;font-weight:700;cursor:pointer;font-size:12px;color:#fff;background:#27272a}
  .btn:active{opacity:.85}
  .w100{width:100%}
  .pri{background:#4f46e5}
  .amb{background:#f59e0b;color:#09090b}
  .red{background:#e11d48}
  .grn{background:#059669}
  .srow{margin-bottom:8px}
  .srow .top{display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px}
  input[type=range]{width:100%;accent-color:#6366f1;margin:0}
  input[type=text],input[type=password]{width:100%;background:#09090b;border:1px solid #3f3f46;color:#fff;border-radius:8px;padding:9px 10px;font-size:13px;margin-bottom:8px}
  .msg{font-size:12px;color:#a1a1aa;margin:8px 0 0;min-height:16px}
  .foot{text-align:center;font-size:11px;color:#71717a;padding:2px 0 8px}
  .mt8{margin-top:8px}
</style>
</head>
<body>
<div class="wrap">
  <div class="flex between" style="margin-bottom:12px;padding:0 2px">
    <div>
      <h1>OmniArm <span class="accent">4-DOF</span></h1>
      <p class="sub">Offline Controller &amp; Auto-Connect Dashboard</p>
    </div>
    <span id="badge" class="badge">READY</span>
  </div>

  <div class="card">
    <div class="row"><span>Mode: <b id="mode">&mdash;</b></span><span>IP: <b id="ip">&mdash;</b></span></div>
    <div class="row"><span>CLI Server: <b id="cli" style="color:#a5b4fc">Scanning UDP 8766...</b></span></div>
    <div class="row" style="margin-bottom:0"><span>Angles: <b id="ang">B90 S90 E90 C90</b></span><span>Q: <b id="q">0</b> | Int: <b id="ic">0</b></span></div>
  </div>

  <div class="card">
    <div class="lbl">Joint Controls (SG92R 180&deg; Soft-Clamped)</div>
    <div class="srow"><div class="top"><span>Base (D18 &bull; Right)</span><b id="vb">90&deg;</b></div><input id="b" type="range" min="10" max="170" value="90" onpointerdown="dg('b',1)" onpointerup="dg('b',0)" onpointercancel="dg('b',0)" oninput="mv('base',this.value,'vb')"></div>
    <div class="srow"><div class="top"><span>Shoulder (D19 &bull; Right)</span><b id="vs">90&deg;</b></div><input id="s" type="range" min="20" max="160" value="90" onpointerdown="dg('s',1)" onpointerup="dg('s',0)" onpointercancel="dg('s',0)" oninput="mv('shoulder',this.value,'vs')"></div>
    <div class="srow"><div class="top"><span>Elbow (D23 &bull; Right)</span><b id="ve">90&deg;</b></div><input id="e" type="range" min="20" max="160" value="90" onpointerdown="dg('e',1)" onpointerup="dg('e',0)" onpointercancel="dg('e',0)" oninput="mv('elbow',this.value,'ve')"></div>
    <div class="srow"><div class="top"><span>Claw (D25 &bull; Left)</span><b id="vc">90&deg;</b></div><input id="c" type="range" min="35" max="135" value="90" onpointerdown="dg('c',1)" onpointerup="dg('c',0)" onpointercancel="dg('c',0)" oninput="mv('claw',this.value,'vc')"></div>
    <div class="grid2 mt8">
      <button class="btn" onclick="api('/api/grip?state=open','POST')">OPEN CLAW</button>
      <button class="btn" onclick="api('/api/grip?state=close','POST')">CLOSE CLAW</button>
    </div>
  </div>

  <div class="grid3" style="margin-bottom:12px">
    <button class="btn amb" onclick="api('/api/interrupt','POST')">INTERRUPT</button>
    <button class="btn red" onclick="api('/api/estop?action=engage','POST')">E-STOP</button>
    <button class="btn grn" onclick="api('/api/estop?action=clear','POST')">RESUME</button>
  </div>

  <div class="card">
    <div class="lbl">Calibration &amp; Demos</div>
    <button class="btn w100 pri" onclick="api('/api/center-seq','POST')">AUTO 1-BY-1 CENTER 90&deg; (SAFE)</button>
    <div class="grid2 mt8">
      <button class="btn" onclick="api('/api/sweep-test','POST')">WIRING TEST</button>
      <button class="btn" onclick="api('/api/home','POST')">HOME 90&deg;</button>
      <button class="btn" onclick="api('/api/wave','POST')">WAVE DEMO</button>
      <button class="btn" onclick="api('/api/demo','POST')">PICK &amp; DROP</button>
    </div>
    <div class="grid3 mt8">
      <button class="btn" onclick="api('/api/speed?level=slow','POST')">SLOW</button>
      <button class="btn" onclick="api('/api/speed?level=normal','POST')">NORMAL</button>
      <button class="btn" onclick="api('/api/speed?level=fast','POST')">FAST</button>
    </div>
    <div class="grid2 mt8">
      <button class="btn" onclick="api('/api/led?on=1','POST')">LED ON (D2)</button>
      <button class="btn" onclick="api('/api/led?on=0','POST')">LED OFF (D2)</button>
    </div>
  </div>

  <div class="card">
    <div class="lbl">Wi-Fi Auto-Connect (Saved Privately in ESP32 NVS)</div>
    <input id="ssid" type="text" placeholder="Wi-Fi Name (SSID)">
    <input id="pass" type="password" placeholder="Wi-Fi Password">
    <input id="tok" type="password" placeholder="Optional X-OmniArm-Token" oninput="saveTok()">
    <div class="grid2">
      <button class="btn pri" onclick="saveWifi()">SAVE &amp; REBOOT</button>
      <button class="btn" onclick="api('/api/wifi/clear','POST')">RESET TO AP</button>
    </div>
    <p id="msg" class="msg"></p>
  </div>

  <div class="foot">ESP32-WROOM-32 38-Pin &bull; 1000&mu;F Cap (+5V/&minus;) &bull; Common GND &bull; 5V/2A+</div>
</div>

<script>
const timers={};
const dragging={b:0,s:0,e:0,c:0};
const jointKey={b:'base',s:'shoulder',e:'elbow',c:'claw'};
let authPaused=false;
const $=id=>document.getElementById(id);
try{const saved=sessionStorage.getItem('omniarm_tok');if(saved)$('tok').value=saved;}catch(e){}
function saveTok(){
  try{sessionStorage.setItem('omniarm_tok',$('tok').value.trim());}catch(e){}
  if(authPaused){authPaused=false;api('/api/status','GET',true);}
}
function dg(k,v){dragging[k]=v;}
function hdr(){const h={};const tk=$('tok').value.trim();if(tk)h['X-OmniArm-Token']=tk;return h;}
async function api(u,m='GET',silent=false){
  try{
    const r=await fetch(u,{method:m,headers:hdr()});
    let d=null;
    try{d=await r.json();}catch(e){}
    if(r.status===401||r.status===403){
      authPaused=true;
      if(!silent)$('msg').textContent='Auth required (HTTP '+r.status+'). Enter X-OmniArm-Token.';
      return;
    }
    if(d)paint(d);
    if(!silent)$('msg').textContent=(d&&d.message)||(r.ok?'OK':'HTTP '+r.status);
  }catch(e){
    if(!silent)$('msg').textContent='Offline: '+e.message;
  }
}
function mv(joint,val,lblId){
  $(lblId).textContent=val+'\u00b0';
  clearTimeout(timers[joint]);
  timers[joint]=setTimeout(()=>{
    timers[joint]=null;
    api(`/api/move?${joint}=${encodeURIComponent(val)}&interrupt=1`,'POST',false);
  },50);
}
async function saveWifi(){
  const fd=new URLSearchParams({ssid:$('ssid').value.trim(),pass:$('pass').value});
  try{
    const r=await fetch('/api/wifi/save',{method:'POST',headers:{...hdr(),'Content-Type':'application/x-www-form-urlencoded'},body:fd});
    let d=null;try{d=await r.json();}catch(e){}
    $('msg').textContent=(d&&d.message)||('HTTP '+r.status);
  }catch(e){$('msg').textContent='Error: '+e.message;}
}
function syncSlider(id,lblId,val){
  if(dragging[id]||timers[jointKey[id]]||val===undefined)return;
  $(id).value=val;
  $(lblId).textContent=val+'\u00b0';
}
function paint(d){
  if(!d||!d.ok)return;
  if(d.angles){
    $('ang').textContent=`B${d.angles.base} S${d.angles.shoulder} E${d.angles.elbow} C${d.angles.claw}`;
  }
  const src=d.target||d.angles;
  if(src){
    syncSlider('b','vb',src.base);
    syncSlider('s','vs',src.shoulder);
    syncSlider('e','ve',src.elbow);
    syncSlider('c','vc',src.claw);
  }
  if(d.mode)$('mode').textContent=d.mode;
  if(d.ip)$('ip').textContent=d.ip;
  $('cli').textContent=d.cliServer||'Scanning UDP 8766...';
  if(d.queuePending!==undefined)$('q').textContent=d.queuePending;
  if(d.interruptCount!==undefined)$('ic').textContent=d.interruptCount;
  const bd=$('badge');
  if(d.estop){bd.textContent='E-STOP';bd.className='badge stop';}
  else if(d.moving){bd.textContent='MOVING';bd.className='badge move';}
  else{bd.textContent='READY';bd.className='badge';}
}
setInterval(()=>{if(!authPaused)api('/api/status','GET',true);},2500);
api('/api/status','GET',true);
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
  size_t diff = lenA ^ lenB;
  for (size_t i = 0; i < maxLen; i++) {
    uint8_t ca = (i < lenA) ? (uint8_t)a[i] : 0;
    uint8_t cb = (i < lenB) ? (uint8_t)b[i] : 0;
    diff |= (size_t)(ca ^ cb);
  }
  return diff == 0;
}

bool authorizeRequest() {
  if (strlen(OMNIARM_API_TOKEN) == 0) return true;
  if (!server.hasHeader("X-OmniArm-Token")) {
    addSecurityHeaders();
    server.send(401, "application/json", "{\"ok\":false,\"error\":\"ERR_AUTH_FAILED\",\"message\":\"Missing X-OmniArm-Token header.\"}");
    return false;
  }
  if (!constantTimeEquals(server.header("X-OmniArm-Token"), OMNIARM_API_TOKEN)) {
    addSecurityHeaders();
    server.send(403, "application/json", "{\"ok\":false,\"error\":\"ERR_AUTH_FAILED\",\"message\":\"Invalid X-OmniArm-Token header.\"}");
    return false;
  }
  return true;
}

bool authorizeWifiMutation() {
  if (!authorizeRequest()) return false;
  if (!apMode && strlen(OMNIARM_API_TOKEN) == 0) {
    addSecurityHeaders();
    server.send(403, "application/json",
      "{\"ok\":false,\"error\":\"ERR_AUTH_FAILED\","
      "\"message\":\"Wi-Fi changes over LAN require OMNIARM_API_TOKEN to be set, or connect via AP mode (192.168.4.1).\"}");
    return false;
  }
  return true;
}

bool parseStrictAngle(const String& raw, int& outVal) {
  if (raw.length() == 0 || raw.length() > 3) return false;
  for (size_t i = 0; i < raw.length(); i++) {
    if (!isDigit((unsigned char)raw[i])) return false;
  }
  int val = raw.toInt();
  if (val < 0 || val > 180) return false;
  outVal = val;
  return true;
}

bool parseStrictIntRange(const String& raw, int minVal, int maxVal, int& outVal) {
  if (raw.length() == 0 || raw.length() > 5) return false;
  size_t idx = 0;
  if (raw[0] == '-') {
    if (raw.length() == 1) return false;
    idx = 1;
  }
  for (; idx < raw.length(); idx++) {
    if (!isDigit((unsigned char)raw[idx])) return false;
  }
  long val = raw.toInt();
  if (val < minVal || val > maxVal) return false;
  outVal = (int)val;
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

void sendConflict(const char* code, const char* msg) {
  addSecurityHeaders();
  server.send(409, "application/json",
    String("{\"ok\":false,\"error\":\"") + code + "\",\"message\":\"" + msg + "\"}");
}

void sendStatusJson(bool interrupted = false) {
  addSecurityHeaders();
  if (discoveredHost.length() > 0 && (uint32_t)(millis() - lastBeaconMs) > DISCOVERY_TTL_MS) {
    discoveredHost = "";
  }
  String json = "{";
  json += "\"ok\":true,\"platform\":\"esp32\",";
  json += "\"mode\":\"" + String(apMode ? "AP" : "WiFi") + "\",";
  json += "\"ip\":\"" + (apMode ? WiFi.softAPIP().toString() : WiFi.localIP().toString()) + "\",";
  json += "\"cliServer\":\"" + (discoveredHost.length() ? ("ws://" + discoveredHost + ":" + String(discoveredPort)) : "") + "\",";
  json += "\"angles\":{\"base\":" + String(arm.currentAngle(0))
        + ",\"shoulder\":" + String(arm.currentAngle(1))
        + ",\"elbow\":" + String(arm.currentAngle(2))
        + ",\"claw\":" + String(arm.currentAngle(3)) + "},";
  json += "\"target\":{\"base\":" + String(arm.targetAngle(0))
        + ",\"shoulder\":" + String(arm.targetAngle(1))
        + ",\"elbow\":" + String(arm.targetAngle(2))
        + ",\"claw\":" + String(arm.targetAngle(3)) + "},";
  json += "\"speedLevel\":\"" + String(arm.speedLevel()) + "\",";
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

void sendMotionResult(bool accepted, bool didInterrupt) {
  if (!accepted) {
    if (arm.isEstop()) {
      sendConflict("ERR_ESTOP_ACTIVE", "E-STOP is active. Clear E-STOP first.");
    } else {
      sendConflict("ERR_QUEUE_FULL", "Motion queue is full. Wait or interrupt first.");
    }
    return;
  }
  sendStatusJson(didInterrupt);
}

void startFallbackAp() {
  apMode = true;
  discoveredHost = "";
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
    wifiRetryCount = 0;
    lastWifiCheckMs = millis();
    udp.begin(DISCOVERY_PORT);
    Serial.print("Wi-Fi connected: http://");
    Serial.println(WiFi.localIP());
    return true;
  }
  return false;
}

void maintainWifiConnection() {
  if (apMode || wifiSsid.length() == 0) return;
  uint32_t now = millis();
  if ((uint32_t)(now - lastWifiCheckMs) < WIFI_CHECK_INTERVAL_MS) return;
  lastWifiCheckMs = now;

  if (WiFi.status() == WL_CONNECTED) {
    wifiRetryCount = 0;
    return;
  }

  discoveredHost = "";
  wifiRetryCount++;
  Serial.print("Wi-Fi lost. Reconnect attempt ");
  Serial.print(wifiRetryCount);
  Serial.print("/");
  Serial.println(WIFI_MAX_RECONNECT_RETRIES);

  if (wifiRetryCount > WIFI_MAX_RECONNECT_RETRIES) {
    Serial.println("Wi-Fi unreachable. Starting fallback AP mode.");
    startFallbackAp();
    return;
  }

  WiFi.disconnect();
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
}

// Computes first 16 lowercase hex chars of HMAC-SHA256(token, "omniarm:<port>")
bool verifyDiscoveryTag(uint16_t port, const char* buf) {
  if (strlen(OMNIARM_API_TOKEN) == 0) return true;
  const char* tagPos = strstr(buf, "\"tag\":\"");
  if (tagPos == nullptr) return false;
  tagPos += 7;
  char provided[17];
  for (int i = 0; i < 16; i++) {
    char ch = tagPos[i];
    if (!isxdigit((unsigned char)ch)) return false;
    provided[i] = tolower((unsigned char)ch);
  }
  provided[16] = '\0';
  if (tagPos[16] != '"') return false;

  char msg[24];
  snprintf(msg, sizeof(msg), "omniarm:%u", (unsigned)port);
  uint8_t digest[32];
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 4
  // Mbed TLS 4.x / ESP-IDF 6.x (arduino-esp32 >= 4.0) uses PSA Crypto API.
  if (psa_crypto_init() != PSA_SUCCESS) return false;
  const psa_algorithm_t alg = PSA_ALG_HMAC(PSA_ALG_SHA_256);
  psa_key_attributes_t attrs = PSA_KEY_ATTRIBUTES_INIT;
  psa_set_key_type(&attrs, PSA_KEY_TYPE_HMAC);
  psa_set_key_usage_flags(&attrs, PSA_KEY_USAGE_SIGN_MESSAGE);
  psa_set_key_algorithm(&attrs, alg);
  psa_key_id_t keyId = 0;
  psa_status_t st = psa_import_key(&attrs,
        (const uint8_t*)OMNIARM_API_TOKEN, strlen(OMNIARM_API_TOKEN), &keyId);
  psa_reset_key_attributes(&attrs);
  if (st != PSA_SUCCESS) return false;
  size_t macLen = 0;
  st = psa_mac_compute(keyId, alg,
        (const uint8_t*)msg, strlen(msg),
        digest, sizeof(digest), &macLen);
  psa_destroy_key(keyId);
  if (st != PSA_SUCCESS || macLen != sizeof(digest)) return false;
#else
  const mbedtls_md_info_t* md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (md == nullptr) return false;
  if (mbedtls_md_hmac(md,
        (const unsigned char*)OMNIARM_API_TOKEN, strlen(OMNIARM_API_TOKEN),
        (const unsigned char*)msg, strlen(msg),
        digest) != 0) {
    return false;
  }
#endif

  char expected[17];
  for (int i = 0; i < 8; i++) {
    snprintf(expected + i * 2, 3, "%02x", digest[i]);
  }
  expected[16] = '\0';

  uint8_t diff = 0;
  for (int i = 0; i < 16; i++) {
    diff |= (uint8_t)(provided[i] ^ expected[i]);
  }
  return diff == 0;
}

void pollDiscoveryBeacon() {
  if (discoveredHost.length() > 0 && (uint32_t)(millis() - lastBeaconMs) > DISCOVERY_TTL_MS) {
    discoveredHost = "";
    Serial.println("Discovery beacon expired (15s TTL). Cleared stale CLI server.");
  }
  if (apMode || WiFi.status() != WL_CONNECTED) return;

  int packetSize = udp.parsePacket();
  if (packetSize <= 0 || packetSize > 256) return;

  char buf[257];
  int len = udp.read(buf, 256);
  if (len <= 0) return;
  buf[len] = '\0';

  // Strict JSON envelope sanity check (ignore trailing whitespace/newlines, reject embedded NULs)
  while (len > 0 && (buf[len - 1] == '\r' || buf[len - 1] == '\n' || buf[len - 1] == ' ')) {
    buf[--len] = '\0';
  }
  if (len < 12 || buf[0] != '{' || buf[len - 1] != '}') return;
  if (memchr(buf, '\0', (size_t)len) != nullptr) return;
  const char* verPos = strstr(buf, "\"omniarm\":1");
  if (verPos == nullptr) return;
  char verAfter = verPos[11];
  if (verAfter != ',' && verAfter != '}' && verAfter != ' ') return;

  const char* portPos = strstr(buf, "\"port\":");
  if (portPos == nullptr) return;
  portPos += 7;
  while (*portPos == ' ') portPos++;
  if (!isdigit((unsigned char)*portPos)) return;
  long parsedPort = strtol(portPos, nullptr, 10);
  if (parsedPort < 1024 || parsedPort > 65535) return;

  if (!verifyDiscoveryTag((uint16_t)parsedPort, buf)) return;

  String sender = udp.remoteIP().toString();
  bool changed = (discoveredHost != sender || discoveredPort != (uint16_t)parsedPort);
  discoveredHost = sender;
  discoveredPort = (uint16_t)parsedPort;
  lastBeaconMs = millis();

  if (changed) {
    Serial.print("Auto-discovered CLI server: ws://");
    Serial.print(discoveredHost);
    Serial.print(":");
    Serial.println(discoveredPort);
  }
}

void handleSerialCommands() {
  if (!Serial.available()) return;
  char cmd = Serial.read();
  switch (cmd) {
    case '9':
      Serial.println(arm.enqueueSequentialCenter90(true) ? "1-by-1 90 deg calibration started." : "Blocked: E-STOP is active (press 'c' to clear).");
      break;
    case 't':
      Serial.println(arm.enqueueSweepTest(true) ? "Wiring sweep test started." : "Blocked: E-STOP is active (press 'c' to clear).");
      break;
    case 'w':
      Serial.println(arm.enqueueWaveDemo(true) ? "Wave demo started." : "Blocked: E-STOP is active (press 'c' to clear).");
      break;
    case 'p':
      Serial.println(arm.enqueueSequence(DEMO_PICK_DROP, sizeof(DEMO_PICK_DROP) / sizeof(PoseStep), true) ? "Pick & Drop demo started." : "Blocked: E-STOP is active (press 'c' to clear).");
      break;
    case 'h':
      Serial.println(arm.goHome(true) ? "Interrupted -> Going HOME." : "Blocked: E-STOP is active (press 'c' to clear).");
      break;
    case 's': arm.interrupt();       Serial.println("Interrupted -> STOPPED."); break;
    case 'e': arm.engageEstop();     Serial.println("E-STOP ENGAGED."); break;
    case 'c': arm.clearEstop();      Serial.println("E-STOP CLEARED."); break;
    default: break;
  }
}

void setup() {
  Serial.begin(115200);
  if (strcmp(OMNIARM_AP_PASS, OMNIARM_DEFAULT_AP_PASS) == 0) {
    Serial.println("[SECURITY WARNING] Default OMNIARM_AP_PASS is active! Override via build flags before public demo.");
  }
  if (strlen(OMNIARM_API_TOKEN) == 0) {
    Serial.println("[SECURITY WARNING] OMNIARM_API_TOKEN is empty (AP demo mode). Set a token before LAN/exhibition use.");
  }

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

  // Read-only routes (HTTP_GET)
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

  // State-mutating routes (HTTP_POST only)
  server.on("/api/move", HTTP_POST, []() {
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
    bool didInterrupt = preempt ? arm.hasActiveWork() : (arm.queuePending() > 0 || arm.isHolding());
    bool ok = arm.setTarget(b, s, e, c, preempt);
    sendMotionResult(ok, didInterrupt);
  });

  server.on("/api/home", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    bool didInterrupt = arm.hasActiveWork();
    bool ok = arm.goHome(true);
    sendMotionResult(ok, didInterrupt);
  });

  server.on("/api/center-seq", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    bool didInterrupt = arm.hasActiveWork();
    bool ok = arm.enqueueSequentialCenter90(true);
    sendMotionResult(ok, didInterrupt);
  });

  server.on("/api/sweep-test", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    bool didInterrupt = arm.hasActiveWork();
    bool ok = arm.enqueueSweepTest(true);
    sendMotionResult(ok, didInterrupt);
  });

  server.on("/api/wave", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    bool didInterrupt = arm.hasActiveWork();
    bool ok = arm.enqueueWaveDemo(true);
    sendMotionResult(ok, didInterrupt);
  });

  server.on("/api/grip", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    String state = server.hasArg("state") ? server.arg("state") : "open";
    int clawAngle = -1;
    if (state == "open") clawAngle = CLAW_OPEN_DEG;
    else if (state == "close") clawAngle = CLAW_CLOSE_DEG;
    else { sendBadRequest("state must be open or close."); return; }
    bool didInterrupt = arm.hasActiveWork();
    bool ok = arm.setTarget(-1, -1, -1, clawAngle, true);
    sendMotionResult(ok, didInterrupt);
  });

  server.on("/api/led", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    String on = server.hasArg("on") ? server.arg("on") : "0";
    if (on == "1" || on == "true") arm.setLed(true);
    else if (on == "0" || on == "false") arm.setLed(false);
    else { sendBadRequest("on must be 1 or 0."); return; }
    sendStatusJson(false);
  });

  server.on("/api/speed", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    String level = server.hasArg("level") ? server.arg("level") : "normal";
    if (level == "slow") arm.setSpeed(1, 25, "slow");
    else if (level == "normal") arm.setSpeed(2, 15, "normal");
    else if (level == "fast") arm.setSpeed(4, 10, "fast");
    else { sendBadRequest("level must be slow, normal, or fast."); return; }
    sendStatusJson(false);
  });

  server.on("/api/calibrate", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    if (!server.hasArg("joint")) {
      sendBadRequest("joint must be base, shoulder, elbow, or claw.");
      return;
    }
    String jName = server.arg("joint");
    int jIdx = -1;
    if (jName == "base") jIdx = 0;
    else if (jName == "shoulder") jIdx = 1;
    else if (jName == "elbow") jIdx = 2;
    else if (jName == "claw") jIdx = 3;
    else { sendBadRequest("joint must be base, shoulder, elbow, or claw."); return; }

    int off = arm.offset((uint8_t)jIdx);
    int minD = arm.minLimit((uint8_t)jIdx);
    int maxD = arm.maxLimit((uint8_t)jIdx);
    if (server.hasArg("offset") && !parseStrictIntRange(server.arg("offset"), -45, 45, off)) {
      sendBadRequest("offset must be integer -45..45.");
      return;
    }
    if (server.hasArg("min") && !parseStrictIntRange(server.arg("min"), 0, 180, minD)) {
      sendBadRequest("min must be integer 0..180.");
      return;
    }
    if (server.hasArg("max") && !parseStrictIntRange(server.arg("max"), 0, 180, maxD)) {
      sendBadRequest("max must be integer 0..180.");
      return;
    }
    if (minD > maxD) {
      sendBadRequest("min must be <= max.");
      return;
    }
    arm.setCalibration((uint8_t)jIdx, off, minD, maxD);
    sendStatusJson(false);
  });

  server.on("/api/interrupt", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    int b, s, e, c;
    if (!readOptionalAngle("base", b) || !readOptionalAngle("shoulder", s) ||
        !readOptionalAngle("elbow", e) || !readOptionalAngle("claw", c)) {
      sendBadRequest("Angles must be integers between 0 and 180.");
      return;
    }
    bool didInterrupt = arm.interrupt();
    if (b >= 0 || s >= 0 || e >= 0 || c >= 0) {
      bool ok = arm.setTarget(b, s, e, c, false);
      sendMotionResult(ok, didInterrupt);
      return;
    }
    sendStatusJson(didInterrupt);
  });

  // Safety-first: POST /api/estop?action=engage ALWAYS succeeds (never blocked by auth).
  server.on("/api/estop", HTTP_POST, []() {
    String action = server.hasArg("action") ? server.arg("action") : "engage";
    bool didInterrupt = arm.hasActiveWork();
    if (action == "clear") {
      if (!authorizeRequest()) return;
      arm.clearEstop();
      sendStatusJson(false);
      return;
    }
    if (action == "engage") {
      arm.engageEstop();
      sendStatusJson(didInterrupt);
      return;
    }
    sendBadRequest("action must be engage or clear.");
  });

  server.on("/api/demo", HTTP_POST, []() {
    if (!authorizeRequest()) return;
    bool didInterrupt = arm.hasActiveWork();
    bool ok = arm.enqueueSequence(DEMO_PICK_DROP, sizeof(DEMO_PICK_DROP) / sizeof(PoseStep), true);
    sendMotionResult(ok, didInterrupt);
  });

  // Save Wi-Fi credentials privately in ESP32 NVS Flash via POST (never in URL logs or Git!)
  server.on("/api/wifi/save", HTTP_POST, []() {
    if (!authorizeWifiMutation()) return;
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

  // Only remove Wi-Fi keys so future calibration values in "omniarm" NVS namespace stay intact.
  server.on("/api/wifi/clear", HTTP_POST, []() {
    if (!authorizeWifiMutation()) return;
    prefs.begin("omniarm", false);
    prefs.remove("ssid");
    prefs.remove("pass");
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
  Serial.println("OmniArm All-in-One Ready. Serial keys: 9=center90 t=sweep w=wave p=pick&drop h=home s=stop e=estop c=clear");
}

void loop() {
  arm.update();
  server.handleClient();
  maintainWifiConnection();
  pollDiscoveryBeacon();
  handleSerialCommands();
}
