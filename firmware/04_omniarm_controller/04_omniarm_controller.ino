// ============================================================
// Stage 4: OmniArm Hardened Wi-Fi AP Controller (http://192.168.4.1)
// Security Features:
//   - Unique MAC-suffixed AP SSID (OmniArm-XXXX) + limited max clients
//   - Strict integer parsing (rejects malformed/out-of-range inputs)
//   - Constant-time optional X-OmniArm-Token verification (E-STOP always works)
//   - HTTP security headers (nosniff, no-store, DENY framing)
//   - Preemptive INTERRUPT (/api/interrupt) + E-STOP (/api/estop)
// ============================================================

#include <WiFi.h>
#include <WebServer.h>
#include <omniarm_config.h>
#include <motion_engine.h>

OmniArmMotionEngine arm;
WebServer server(80);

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
<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OmniArm Controller</title>
<style>
  body{font-family:system-ui,sans-serif;background:#111;color:#eee;padding:16px;max-width:460px;margin:auto}
  h2{margin:0 0 12px}
  .card{background:#1c1c22;border-radius:12px;padding:12px;margin:10px 0}
  input[type=range]{width:100%}
  .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
  button{flex:1;padding:12px;border:none;border-radius:10px;font-weight:700;cursor:pointer}
  .stop{background:#e53935;color:#fff}
  .int{background:#fb8c00;color:#111}
  .ok{background:#2e7d32;color:#fff}
  .alt{background:#3949ab;color:#fff}
</style>
</head>
<body>
  <h2>OmniArm 4-DOF Control</h2>
  <div class="card">
    <label>Base (D18): <span id="vb">90</span>&deg;</label>
    <input id="b" type="range" min="10" max="170" value="90" oninput="send()">
    <label>Shoulder (D19): <span id="vs">90</span>&deg;</label>
    <input id="s" type="range" min="20" max="160" value="90" oninput="send()">
    <label>Elbow (D23): <span id="ve">90</span>&deg;</label>
    <input id="e" type="range" min="20" max="160" value="90" oninput="send()">
    <label>Claw (D25): <span id="vc">90</span>&deg;</label>
    <input id="c" type="range" min="35" max="135" value="90" oninput="send()">
  </div>
  <div class="row">
    <button class="int" onclick="fetch('/api/interrupt')">INTERRUPT</button>
    <button class="stop" onclick="fetch('/api/estop?action=engage')">E-STOP</button>
    <button class="ok" onclick="fetch('/api/estop?action=clear')">RESUME</button>
  </div>
  <div class="row">
    <button class="alt" onclick="fetch('/api/home')">HOME 90&deg;</button>
    <button class="alt" onclick="fetch('/api/demo')">PICK &amp; DROP</button>
  </div>
<script>
let t=0;
function send(){
  vb.textContent=b.value; vs.textContent=s.value; ve.textContent=e.value; vc.textContent=c.value;
  clearTimeout(t);
  t=setTimeout(()=>fetch(`/api/move?base=${b.value}&shoulder=${s.value}&elbow=${e.value}&claw=${c.value}&interrupt=1`),40);
}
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

// Constant-time string comparison to prevent timing side-channels on API token.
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

// Strict integer parser: rejects non-digits, empty strings, and out-of-range values.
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
  String json = String("{\"ok\":false,\"error\":\"ERR_INVALID_PAYLOAD\",\"message\":\"") + msg + "\"}";
  server.send(400, "application/json", json);
}

void sendStatusJson(bool interrupted = false) {
  addSecurityHeaders();
  String json = "{";
  json += "\"ok\":true,";
  json += "\"platform\":\"esp32\",";
  json += "\"angles\":{\"base\":" + String(arm.currentAngle(0))
        + ",\"shoulder\":" + String(arm.currentAngle(1))
        + ",\"elbow\":" + String(arm.currentAngle(2))
        + ",\"claw\":" + String(arm.currentAngle(3)) + "},";
  json += "\"moving\":" + String(arm.isMoving() ? "true" : "false") + ",";
  json += "\"estop\":" + String(arm.isEstop() ? "true" : "false") + ",";
  json += "\"queuePending\":" + String(arm.queuePending()) + ",";
  json += "\"interruptCount\":" + String(arm.interruptCount()) + ",";
  json += "\"interrupted\":" + String(interrupted ? "true" : "false") + ",";
  json += "\"epoch\":" + String(arm.epoch()) + ",";
  json += "\"uptimeMs\":" + String(millis());
  json += "}";
  server.send(200, "application/json", json);
}

void setup() {
  Serial.begin(115200);
  arm.begin();

  // Derive unique AP SSID suffix from hardware eFuse MAC
  uint64_t mac = ESP.getEfuseMac();
  char ssid[32];
  snprintf(ssid, sizeof(ssid), "%s-%04X", OMNIARM_AP_SSID_PREFIX, (uint16_t)(mac & 0xFFFF));

  WiFi.mode(WIFI_AP);
  WiFi.softAP(ssid, OMNIARM_AP_PASS, 1, 0, OMNIARM_MAX_CLIENTS);
  Serial.print("OmniArm AP ready: ");
  Serial.print(ssid);
  Serial.print(" @ http://");
  Serial.println(WiFi.softAPIP());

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

  // Safety-first: E-STOP engage is ALWAYS allowed so nothing can block halting the arm.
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

  server.onNotFound([]() {
    addSecurityHeaders();
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"ERR_UNKNOWN_COMMAND\"}");
  });

  server.begin();
}

void loop() {
  arm.update();
  server.handleClient();
}
