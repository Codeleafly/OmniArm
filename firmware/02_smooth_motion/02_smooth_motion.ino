// ============================================================
// Stage 2: OmniArm Safe Smooth Motion Engine Test
// Demonstrates soft clamping + non-blocking millis() stepping.
// ============================================================

#include <omniarm_config.h>
#include <motion_engine.h>

OmniArmMotionEngine arm;
uint32_t lastSwitchMs = 0;
uint8_t phase = 0;

void setup() {
  Serial.begin(115200);
  arm.begin();
  arm.goHome(true);
  Serial.println("OmniArm Stage 2: Smooth Motion Ready.");
}

void loop() {
  arm.update();

  if (!arm.isMoving() && millis() - lastSwitchMs > 1200) {
    lastSwitchMs = millis();
    switch (phase % 4) {
      case 0: arm.setTarget(120, 75, 110, 40, false); break;
      case 1: arm.setTarget(60,  75, 110, 120, false); break;
      case 2: arm.setTarget(90,  60, 125, 40, false); break;
      default: arm.goHome(false); break;
    }
    phase++;
  }
}
