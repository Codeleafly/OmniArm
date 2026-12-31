# Changelog

All notable changes to **OmniArm** are documented in this file.

## [0.0.1-alpha] - 2026-12-31

### Added
- **ESP32-WROOM-32 (38-Pin) Firmware (`firmware/`):**
  - `OmniArmCore` Arduino library (`omniarm_config.h` + `motion_engine.h`) with locked pins (`BASE=D18`, `SHOULDER=D19`, `ELBOW=D23`, `CLAW=D25`, `LED=D2`), soft angle limits, non-blocking `millis()` stepping, **preemptive interrupt**, and E-STOP.
  - 4 sketches: `01_center90`, `02_smooth_motion`, `03_demo_sequences`, and hardened `04_omniarm_controller` (`OmniArm-XXXX` AP at `192.168.4.1`, constant-time `X-OmniArm-Token`, strict angle parsing, HTTP security headers, `/api/center-seq`, `/api/sweep-test`, `/api/wave`, `/api/grip`, `/api/led`, `/api/speed`, `/api/pinmap`).
- **Specialized Android App (`dev.omniarm.app`, `v0.0.1-alpha`):**
  - External **`CAMERA`** permission + native Camera2 **`TorchController`** flashlight toggle for illuminating the workspace.
  - Material You UI with 4-joint sliders, **Auto 1-by-1 Center 90°**, Wiring Test, Wave & Pick/Drop demos, **`INTERRUPT` / `E-STOP` / `RESUME`**, optional `X-OmniArm-Token`, live ESP32 telemetry, and embedded circuit wiring reference.
  - Persistent signing config (`ciDebug` / `release`) + auto-incrementing `ANDROID_VERSION_CODE` via GitHub Actions.
- **CLI, Protocol & Virtual Arm Simulator (`cli/` — `omniarm`, `omnia`, `omniarm-mcp`):**
  - Pure Node.js ESM (`0` runtime deps), `arm.*` + `camera.*` (`camera.torch`) protocol schemas with prototype-pollution guards.
  - `cli/src/sim/virtual-arm.js` for zero-hardware testing on Termux (preemptive interrupt, soft limits, E-STOP, 1-by-1 90° centering, sweep test, wave).
- **Cloud CI & Release Pipelines (`.github/workflows/`):**
  - `ci.yml` (`cli-test` + `android-check`), `build_esp32.yml` (`*.ino.merged.bin` at offset `0x0`), and `release.yml`.

### Removed
- Complete debranding from legacy project references; removed browser extension, Go desktop agent, Android Accessibility/IME/MediaProjection/file-manager modules, and legacy OS-automation docs/skills.
