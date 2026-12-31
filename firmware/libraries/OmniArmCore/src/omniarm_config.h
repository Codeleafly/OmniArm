#pragma once

// ============================================================
// OmniArm Hardware Configuration — ESP32-WROOM-32 (38-Pin)
// Actuators: 4x TowerPro SG92R Mini Servo (180 deg ONLY!)
// No Purple Expansion Board | Common GND | 1000uF Cap on +5V/-
// ============================================================

#include <Arduino.h>

// Locked GPIO Signal Pins (Orange / Yellow servo wire)
constexpr uint8_t PIN_SERVO_BASE     = 18; // D18 (Right side) — Left/Right
constexpr uint8_t PIN_SERVO_SHOULDER = 19; // D19 (Right side) — Up/Down
constexpr uint8_t PIN_SERVO_ELBOW    = 23; // D23 (Right side) — Extend/Fold
constexpr uint8_t PIN_SERVO_CLAW     = 25; // D25 (Left side)  — Open/Close
constexpr uint8_t PIN_STATUS_LED     = 2;  // D2  (Onboard blue LED)

// Servo PWM Timing (50 Hz standard for SG92R 180 deg positional servo)
constexpr int SERVO_FREQ_HZ  = 50;
constexpr int SERVO_MIN_US   = 500;
constexpr int SERVO_MAX_US   = 2400;

// Soft Angle Safety Limits (prevents Sunboard frame collision / stall)
constexpr int BASE_MIN_DEG     = 10;
constexpr int BASE_MAX_DEG     = 170;
constexpr int SHOULDER_MIN_DEG = 20;
constexpr int SHOULDER_MAX_DEG = 160;
constexpr int ELBOW_MIN_DEG    = 20;
constexpr int ELBOW_MAX_DEG    = 160;
constexpr int CLAW_MIN_DEG     = 35;
constexpr int CLAW_MAX_DEG     = 135;

// Useful Default Angles
constexpr int HOME_ANGLE_DEG   = 90;
constexpr int CLAW_OPEN_DEG    = 40;
constexpr int CLAW_CLOSE_DEG   = 120;

// Default Smooth Motion Settings (non-blocking millis() interpolation)
constexpr uint8_t  DEFAULT_STEP_DEG      = 2;
constexpr uint32_t DEFAULT_STEP_DELAY_MS = 15;

// Boot stagger delay between attaching each servo (avoids 4-servo brownout spike)
constexpr uint32_t BOOT_ATTACH_STAGGER_MS = 180;

// Security & Failsafe Defaults
// IMPORTANT: Override OMNIARM_AP_PASS & OMNIARM_API_TOKEN via compiler build flags
// (-DOMNIARM_AP_PASS="..." -DOMNIARM_API_TOKEN="...") or an untracked local header
// before any public exhibition! Never commit real passwords/tokens to Git.
#ifndef OMNIARM_AP_SSID_PREFIX
#define OMNIARM_AP_SSID_PREFIX "OmniArm"
#endif

#ifndef OMNIARM_DEFAULT_AP_PASS
#define OMNIARM_DEFAULT_AP_PASS "ChangeMe-OmniArm90"
#endif

#ifndef OMNIARM_AP_PASS
#define OMNIARM_AP_PASS OMNIARM_DEFAULT_AP_PASS
#warning "OmniArm: using default OMNIARM_AP_PASS. Override via build flags before public demo."
#endif

#ifndef OMNIARM_API_TOKEN
#define OMNIARM_API_TOKEN "" // Empty = local AP-only demo; set non-empty to require X-OmniArm-Token
#warning "OmniArm: OMNIARM_API_TOKEN is empty (auth disabled in AP demo mode). Set a token for LAN/exhibition use."
#endif

constexpr uint32_t OMNIARM_MAX_CLIENTS = 2;
