#pragma once

// ============================================================
// OmniArm Non-Blocking Smooth Motion Engine + Preemptive Interrupt
// Mirrors cli/src/sim/virtual-arm.js for sim <-> hardware parity.
//
// Angle Coordinate Convention:
//   - Incoming commands specify LOGICAL angles (0..180 deg).
//   - Per-joint calibration offsets_[] are added to produce PHYSICAL
//     angles written to SG92R servos, clamped to [minLimit_, maxLimit_].
//   - currentAngle()/targetAngle() report the clamped PHYSICAL angles.
// ============================================================

#include <Arduino.h>
#include <ESP32Servo.h>
#include "omniarm_config.h"

struct PoseStep {
  int base;      // 0..180, or -1 to keep unchanged
  int shoulder;  // 0..180, or -1 to keep unchanged
  int elbow;     // 0..180, or -1 to keep unchanged
  int claw;      // 0..180, or -1 to keep unchanged
  uint32_t holdMs;
};

class OmniArmMotionEngine {
public:
  static constexpr uint8_t MAX_QUEUE = 16;

  void begin() {
    ESP32PWM::allocateTimer(0);
    ESP32PWM::allocateTimer(1);
    ESP32PWM::allocateTimer(2);
    ESP32PWM::allocateTimer(3);

    minLimit_[0] = BASE_MIN_DEG;     maxLimit_[0] = BASE_MAX_DEG;
    minLimit_[1] = SHOULDER_MIN_DEG; maxLimit_[1] = SHOULDER_MAX_DEG;
    minLimit_[2] = ELBOW_MIN_DEG;    maxLimit_[2] = ELBOW_MAX_DEG;
    minLimit_[3] = CLAW_MIN_DEG;     maxLimit_[3] = CLAW_MAX_DEG;

    pinMode(PIN_STATUS_LED, OUTPUT);
    setLed(false);

    // Stagger servo attach + initial 90 deg write (1-by-1) during one-time boot setup()
    // so simultaneous 4-servo rush current never causes an ESP32 brownout reset.
    const uint8_t pins[4] = {
      PIN_SERVO_BASE, PIN_SERVO_SHOULDER, PIN_SERVO_ELBOW, PIN_SERVO_CLAW
    };
    for (int i = 0; i < 4; i++) {
      servos_[i].setPeriodHertz(SERVO_FREQ_HZ);
      servos_[i].attach(pins[i], SERVO_MIN_US, SERVO_MAX_US);
      current_[i] = HOME_ANGLE_DEG;
      target_[i] = HOME_ANGLE_DEG;
      offsets_[i] = 0;
      servos_[i].write(HOME_ANGLE_DEG);
      if (i < 3) {
        delay(BOOT_ATTACH_STAGGER_MS);
      }
    }

    lastTickMs_ = millis();
  }

  // Must be called continuously in loop() — NEVER uses blocking delay().
  void update() {
    if (estop_ || paused_) return;
    uint32_t now = millis();
    if (now - lastTickMs_ < stepDelayMs_) return;
    lastTickMs_ = now;

    if (isMoving()) {
      for (int i = 0; i < 4; i++) {
        int diff = target_[i] - current_[i];
        if (diff == 0) continue;
        int step = (abs(diff) < stepDeg_) ? abs(diff) : stepDeg_;
        current_[i] += (diff > 0) ? step : -step;
        servos_[i].write(current_[i]);
      }
      return;
    }

    if (holding_) {
      if ((int32_t)(now - holdUntilMs_) < 0) return;
      holding_ = false;
      holdUntilMs_ = 0;
    }

    if (queueCount_ > 0) {
      PoseStep next = queue_[queueHead_];
      queueHead_ = (queueHead_ + 1) % MAX_QUEUE;
      queueCount_--;
      applyPose(next.base, next.shoulder, next.elbow, next.claw);
      if (next.holdMs > 0) {
        holdUntilMs_ = now + next.holdMs;
        holding_ = true;
      } else {
        holdUntilMs_ = 0;
        holding_ = false;
      }
    }
  }

  // Preemptive Interrupt: immediately stops current move/sequence & bumps epoch.
  bool interrupt() {
    bool hadWork = hasActiveWork();
    epoch_++;
    queueHead_ = 0;
    queueTail_ = 0;
    queueCount_ = 0;
    holding_ = false;
    holdUntilMs_ = 0;
    for (int i = 0; i < 4; i++) {
      target_[i] = current_[i];
    }
    if (hadWork) {
      interruptCount_++;
      setLed(true);
    }
    return hadWork;
  }

  bool setTarget(int base, int shoulder, int elbow, int claw, bool preempt = false) {
    if (estop_) return false;
    if (preempt) {
      interrupt();
    } else if (queueCount_ > 0 || holding_) {
      // Bump epoch when replacing an active queued sequence so callers can detect the transition.
      epoch_++;
      queueHead_ = 0;
      queueTail_ = 0;
      queueCount_ = 0;
      holding_ = false;
      holdUntilMs_ = 0;
    }
    applyPose(base, shoulder, elbow, claw);
    return true;
  }

  bool goHome(bool preempt = true) {
    return setTarget(HOME_ANGLE_DEG, HOME_ANGLE_DEG, HOME_ANGLE_DEG, HOME_ANGLE_DEG, preempt);
  }

  // Safe 1-by-1 90-degree calibration (prevents 4-servo startup current spike / brownout)
  bool enqueueSequentialCenter90(bool preempt = true) {
    const PoseStep seq[] = {
      { HOME_ANGLE_DEG, -1, -1, -1, 500 }, // 1. BASE (D18)
      { -1, HOME_ANGLE_DEG, -1, -1, 500 }, // 2. SHOULDER (D19)
      { -1, -1, HOME_ANGLE_DEG, -1, 500 }, // 3. ELBOW (D23)
      { -1, -1, -1, HOME_ANGLE_DEG, 500 }, // 4. CLAW (D25)
    };
    return enqueueSequence(seq, 4, preempt);
  }

  // Per-joint wiring verification test (verifies D18/D19/D23/D25 match physical servos)
  bool enqueueSweepTest(bool preempt = true) {
    const PoseStep seq[] = {
      { 110, -1, -1, -1, 250 }, { 70, -1, -1, -1, 250 }, { 90, -1, -1, -1, 250 },
      { -1, 105, -1, -1, 250 }, { -1, 75, -1, -1, 250 }, { -1, 90, -1, -1, 250 },
      { -1, -1, 110, -1, 250 }, { -1, -1, 70, -1, 250 }, { -1, -1, 90, -1, 250 },
      { -1, -1, -1, 50, 250 },  { -1, -1, -1, 115, 250 },{ -1, -1, -1, 90, 250 },
    };
    return enqueueSequence(seq, 12, preempt);
  }

  // Fun Science Day wave demo
  bool enqueueWaveDemo(bool preempt = true) {
    const PoseStep seq[] = {
      { 90,  60, 120,  45, 200 },
      {115,  60, 105, 110, 200 },
      { 65,  60, 125,  45, 200 },
      {115,  60, 105, 110, 200 },
      { 90,  90,  90,  90, 200 },
    };
    return enqueueSequence(seq, 5, preempt);
  }

  void setLed(bool on) {
    ledOn_ = on;
    digitalWrite(PIN_STATUS_LED, on ? HIGH : LOW);
  }

  bool isLedOn() const { return ledOn_; }

  bool enqueueSequence(const PoseStep* steps, uint8_t count, bool preempt = true) {
    if (estop_ || steps == nullptr || count == 0) return false;
    if (preempt) interrupt();
    if (queueCount_ >= MAX_QUEUE) return false;
    if (count > (MAX_QUEUE - queueCount_)) return false;

    for (uint8_t i = 0; i < count; i++) {
      if (queueCount_ >= MAX_QUEUE) break;
      queue_[queueTail_] = steps[i];
      queueTail_ = (queueTail_ + 1) % MAX_QUEUE;
      queueCount_++;
    }
    return true;
  }

  // E-STOP holds the arm at its current interpolated position by locking targets and
  // halting updates. Trade-off: keeps suspended payloads from dropping suddenly, though
  // a mechanically jammed SG92R may draw stall current — always cut external 5V power if
  // a servo is physically obstructed or buzzing loudly.
  void engageEstop() {
    interrupt();
    estop_ = true;
    setLed(true);
  }

  void clearEstop() {
    estop_ = false;
    setLed(false);
  }

  void setPaused(bool p) { paused_ = p; }
  void setSpeed(uint8_t stepDeg, uint32_t stepDelayMs, const char* level = "normal") {
    stepDeg_ = constrain(stepDeg, 1, 6);
    stepDelayMs_ = constrain(stepDelayMs, 5, 100);
    speedLevel_ = level;
  }

  const char* speedLevel() const { return speedLevel_; }

  void setCalibration(uint8_t joint, int offset, int minDeg, int maxDeg) {
    if (joint >= 4) return;
    offsets_[joint] = constrain(offset, -45, 45);
    minLimit_[joint] = constrain(minDeg, 0, 180);
    maxLimit_[joint] = constrain(maxDeg, minLimit_[joint], 180);
  }

  int offset(uint8_t joint) const { return (joint < 4) ? offsets_[joint] : 0; }
  int minLimit(uint8_t joint) const { return (joint < 4) ? minLimit_[joint] : 0; }
  int maxLimit(uint8_t joint) const { return (joint < 4) ? maxLimit_[joint] : 180; }

  bool isMoving() const {
    for (int i = 0; i < 4; i++) {
      if (current_[i] != target_[i]) return true;
    }
    return false;
  }

  bool isHolding() const { return holding_; }
  bool hasActiveWork() const { return isMoving() || queueCount_ > 0 || holding_; }

  bool isEstop() const { return estop_; }
  bool isPaused() const { return paused_; }
  uint8_t queuePending() const { return queueCount_; }
  uint32_t epoch() const { return epoch_; }
  uint32_t interruptCount() const { return interruptCount_; }
  int currentAngle(uint8_t joint) const { return (joint < 4) ? current_[joint] : 90; }
  int targetAngle(uint8_t joint) const { return (joint < 4) ? target_[joint] : 90; }

private:
  void applyPose(int b, int s, int e, int c) {
    const int req[4] = { b, s, e, c };
    for (int i = 0; i < 4; i++) {
      if (req[i] >= 0) {
        int adj = req[i] + offsets_[i];
        target_[i] = constrain(adj, minLimit_[i], maxLimit_[i]);
      }
    }
  }

  Servo servos_[4];
  int current_[4] = { 90, 90, 90, 90 };
  int target_[4] = { 90, 90, 90, 90 };
  int offsets_[4] = { 0, 0, 0, 0 };
  int minLimit_[4] = { 10, 20, 20, 35 };
  int maxLimit_[4] = { 170, 160, 160, 135 };

  uint8_t stepDeg_ = DEFAULT_STEP_DEG;
  uint32_t stepDelayMs_ = DEFAULT_STEP_DELAY_MS;
  const char* speedLevel_ = "normal";
  uint32_t lastTickMs_ = 0;
  uint32_t holdUntilMs_ = 0;
  bool holding_ = false;

  PoseStep queue_[MAX_QUEUE];
  uint8_t queueHead_ = 0;
  uint8_t queueTail_ = 0;
  uint8_t queueCount_ = 0;

  bool estop_ = false;
  bool paused_ = false;
  bool ledOn_ = false;
  uint32_t epoch_ = 0;
  uint32_t interruptCount_ = 0;
};
