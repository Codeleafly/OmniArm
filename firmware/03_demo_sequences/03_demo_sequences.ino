// ============================================================
// Stage 3: OmniArm Demo Sequences + Serial Interrupt Test
// Serial commands:
//   p = Pick & Place demo
//   h = Interrupt & go Home (90 deg)
//   s = Interrupt & Stop right here
//   e = E-STOP engage
//   c = Clear E-STOP
// ============================================================

#include <omniarm_config.h>
#include <motion_engine.h>

OmniArmMotionEngine arm;

const PoseStep PICK_AND_DROP[] = {
  { 90,  90,  90,  40, 300 }, // Open claw at home
  { 45, 125, 110,  40, 400 }, // Move above pick
  { 45, 130, 115, 120, 400 }, // Grab object
  { 45,  80,  90, 120, 300 }, // Lift up
  {135,  80,  90, 120, 300 }, // Rotate to drop zone
  {135, 125, 105,  40, 400 }, // Release object
  { 90,  90,  90,  90, 300 }, // Return home
};

void setup() {
  Serial.begin(115200);
  arm.begin();
  arm.enqueueSequence(PICK_AND_DROP, sizeof(PICK_AND_DROP) / sizeof(PoseStep), true);
  Serial.println("OmniArm Stage 3 Ready. Send p|h|s|e|c over Serial.");
}

void loop() {
  arm.update();

  if (Serial.available()) {
    char cmd = Serial.read();
    if (cmd == 'p') {
      arm.enqueueSequence(PICK_AND_DROP, sizeof(PICK_AND_DROP) / sizeof(PoseStep), true);
      Serial.println("Started Pick & Place sequence.");
    } else if (cmd == 'h') {
      arm.goHome(true); // Preemptive interrupt + home
      Serial.println("Interrupted -> Going HOME.");
    } else if (cmd == 's') {
      arm.interrupt();
      Serial.println("Interrupted -> STOPPED.");
    } else if (cmd == 'e') {
      arm.engageEstop();
      Serial.println("E-STOP ENGAGED.");
    } else if (cmd == 'c') {
      arm.clearEstop();
      Serial.println("E-STOP CLEARED.");
    }
  }
}
