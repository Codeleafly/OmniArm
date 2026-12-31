# AGENTS.md — OmniArm

## Project Overview

**OmniArm (`v0.0.1-alpha`)** is a low-cost (under ₹2,000), zero-solder, **4-DOF desktop robotic arm** controlled by AI coding agents (via MCP/CLI) and a specialized Android external camera & controller app:
- **`cli/` (`omniarm`, alias `omnia`, `omniarm-mcp`)**: Pure Node.js ESM CLI (`"type": "module"`, zero runtime npm dependencies) with RFC 6455 WebSocket daemon, HMAC-SHA256 pairing auth, local IPC (`~/.omniarm`), stdio MCP server, OmniScript DSL, 2D geometry `draw` engine, and a **Virtual ESP32 Arm Simulator (`cli/src/sim/virtual-arm.js`)** for zero-hardware testing on Termux.
- **`firmware/` (`OmniArmCore` + 4 ESP32 sketches)**: `ESP32-WROOM-32` (38-Pin) firmware driving `4× TowerPro SG92R (180°)` servos (`BASE=D18`, `SHOULDER=D19`, `ELBOW=D23`, `CLAW=D25`), non-blocking `millis()` stepping, soft angle clamping, **preemptive interrupt (`arm.interrupt`)**, **1-by-1 sequential 90° auto-calibration**, E-STOP, and hardened Wi-Fi AP (`192.168.4.1`, `OmniArm-XXXX`, constant-time `X-OmniArm-Token`).
- **`android/` (`dev.omniarm.app`)**: Kotlin + Jetpack Compose Material You companion app (`v0.0.1-alpha`) with external **`CAMERA`** permission, **`TorchController`** flashlight toggle, 4-joint sliders, **Auto 1-by-1 Center 90°**, wiring sweep test, wave & pick/drop demos, **`INTERRUPT` / `E-STOP` / `RESUME`**, optional `X-OmniArm-Token`, and embedded circuit pinmap matching `circuit_images/`.
- **`.github/workflows/`**:
  - `ci.yml`: Zero-dep Node.js checks + core tests (`cli-test`) and Gradle Android APK build (`android-check`, persistent signing secrets + auto-incrementing `ANDROID_VERSION_CODE`).
  - `build_esp32.yml`: Compiles all 4 sketches with `arduino-cli` (`esp32:esp32:esp32:PartitionScheme=huge_app` + `ESP32Servo`) into `*.ino.merged.bin` (OTG `ESPFlash` offset `0x0`).
  - `release.yml`: Publishes APK, 4× ESP32 `*.ino.merged.bin`, CLI tarball, and `SHA256SUMS.txt` on tag `v*`.

Read [PLAN.md](PLAN.md) for the verified BOM (₹2,000 budget), vendor links, locked wiring, and Sunboard cutout specs.

## Must-Follow Rules

1. **Zero External Runtime Dependencies in `cli/`** — pure Node.js ESM built-ins only; no Python source files anywhere in the repo.
2. **Termux Bandwidth & Build Policy (~1 GB/day):**
   - Run lightweight Node.js checks/tests **locally on Termux** (offline, 0 MB).
   - Never install JDK, Gradle, Android SDK, NDK, Arduino IDE, or `arduino-cli` on Termux — build Android APKs and ESP32 `.merged.bin` files strictly in GitHub Actions.
3. **Hardware Safety Boundaries:**
   - Locked pins: `BASE=D18` (Right), `SHOULDER=D19` (Right), `ELBOW=D23` (Right), `CLAW=D25` (Left), `LED=D2`.
   - Strictly **`SG92R 180°` positional servos** (never `360°` continuous).
   - Always use `1000µF` capacitor (`+` long leg → `+5V`, stripe `−` → `−`), external `5V/2A+` power, and `Common GND`.
   - Flash strictly via ESP32 Micro-USB port at offset `0x0` with external servo supply OFF.
4. **Security Invariants:**
   - No secrets/keystores/tokens committed to Git.
   - Android `network_security_config.xml` denies global cleartext HTTP (permits only `192.168.4.1`, `127.0.0.1`, `localhost`).
   - ESP32 `/api/estop?action=engage` always fails safe (never blocked).
   - Least-privilege `permissions: contents: read` on CI workflows and `umask 077` before keystore decode.
5. **Local Self-Verification Commands:**
   ```bash
   find cli -name "*.js" -print0 | xargs -0 -n1 node --check
   node --test cli/test/omniarm.test.js cli/test/protocol.test.js cli/test/auth.test.js cli/test/ws-frames.test.js
   ```
