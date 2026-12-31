// ============================================================
// Stage 4: OmniArm Wi-Fi AP Controller (http://192.168.4.1)
// Features:
//   - Zero-internet standalone AP with mobile touch sliders
//   - Preemptive INTERRUPT (/api/interrupt) + E-STOP (/api/estop)
//   - JSON REST endpoints for Android app & AI agent bridges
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

void sendStatusJson(bool interrupted = false) {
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

  WiFi.mode(WIFI_AP);
  WiFi.softAP(OMNIARM_AP_SSID, OMNIARM_AP_PASS);
  Serial.print("OmniArm AP ready at http://");
  Serial.println(WiFi.softAPIP());

  server.on("/", HTTP_GET, []() {
    server.send_P(200, "text/html", INDEX_HTML);
  });

  server.on("/api/status", HTTP_GET, []() {
    sendStatusJson(false);
  });

  server.on("/api/move", HTTP_GET, []() {
    int b = server.hasArg("base") ? server.arg("base").toInt() : -1;
    int s = server.hasArg("shoulder") ? server.arg("shoulder").toInt() : -1;
    int e = server.hasArg("elbow") ? server.arg("elbow").toInt() : -1;
    int c = server.hasArg("claw") ? server.arg("claw").toInt() : -1;
    bool preempt = server.hasArg("interrupt") && server.arg("interrupt") == "1";
    arm.setTarget(b, s, e, c, preempt);
    sendStatusJson(preempt);
  });

  server.on("/api/home", HTTP_GET, []() {
    arm.goHome(true);
    sendStatusJson(true);
  });

  server.on("/api/interrupt", HTTP_GET, []() {
    bool didInterrupt = arm.interrupt();
    if (server.hasArg("base") || server.hasArg("shoulder") || server.hasArg("elbow") || server.hasArg("claw")) {
      int b = server.hasArg("base") ? server.arg("base").toInt() : -1;
      int s = server.hasArg("shoulder") ? server.arg("shoulder").toInt() : -1;
      int e = server.hasArg("elbow") ? server.arg("elbow").toInt() : -1;
      int c = server.hasArg("claw") ? server.arg("claw").toInt() : -1;
      arm.setTarget(b, s, e, c, false);
    }
    sendStatusJson(didInterrupt);
  });

  server.on("/api/estop", HTTP_GET, []() {
    String action = server.hasArg("action") ? server.arg("action") : "engage";
    if (action == "clear") arm.clearEstop();
    else arm.engageEstop();
    sendStatusJson(true);
  });

  server.on("/api/demo", HTTP_GET, []() {
    arm.enqueueSequence(DEMO_PICK_DROP, sizeof(DEMO_PICK_DROP) / sizeof(PoseStep), true);
    sendStatusJson(true);
  });

  server.begin();
}

void loop() {
  arm.update();
  server.handleClient();
}
