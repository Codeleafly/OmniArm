// ============================================================
// Stage 1: OmniArm 90-Degree Calibration Sketch
// Run this BEFORE tightening white plastic servo horns!
// Locked Pins: BASE=D18, SHOULDER=D19, ELBOW=D23, CLAW=D25
// ============================================================

#include <ESP32Servo.h>

constexpr uint8_t PIN_BASE     = 18;
constexpr uint8_t PIN_SHOULDER = 19;
constexpr uint8_t PIN_ELBOW    = 23;
constexpr uint8_t PIN_CLAW     = 25;

Servo sBase, sShoulder, sElbow, sClaw;

void setup() {
  Serial.begin(115200);
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);

  sBase.setPeriodHertz(50);
  sShoulder.setPeriodHertz(50);
  sElbow.setPeriodHertz(50);
  sClaw.setPeriodHertz(50);

  sBase.attach(PIN_BASE, 500, 2400);
  sShoulder.attach(PIN_SHOULDER, 500, 2400);
  sElbow.attach(PIN_ELBOW, 500, 2400);
  sClaw.attach(PIN_CLAW, 500, 2400);

  // Move all 4 SG92R (180 deg) servos to 90 deg center
  sBase.write(90);
  sShoulder.write(90);
  sElbow.write(90);
  sClaw.write(90);

  Serial.println("OmniArm: All 4 servos centered at 90 deg. Power OFF before attaching horns.");
}

void loop() {
  // Hold 90 deg center safely
  delay(1000);
}
