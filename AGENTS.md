# AGENTS.md — OmniArm

## Project Overview

**OmniArm (`v0.0.1-alpha`)** is a low-cost (under ₹2,000), zero-solder, **4-DOF desktop robotic arm** controlled by AI coding agents (via MCP/CLI) and a specialized Android companion app:
- **`cli/` (`omniarm`, alias `omnia`, `omniarm-mcp`)**: Pure Node.js ESM CLI (`"type": "module"`, zero runtime npm dependencies, **71 verified features**) with RFC 6455 WebSocket daemon, HMAC-SHA256 pairing auth, local IPC (`~/.omniarm`), **`2026-07-28` MCP spec stdio server (`39` tools, `4` resources, `3` prompts, `server/discover`, `-32022`, `logging/setLevel`, strict `rejectUnknownKeys`)**, pure robotics/camera **OmniArmScript DSL** (UI `draw.js` removed), **`omniarm sim`/`torch`/`snap`/`arm`/`observe-arm`/`features`**, **ESP32 HTTP Bridge (`cli/src/bridge/esp32-http.js`, `omniarm esp32`, `omniarm serve --esp32-url`)**, and a **Virtual ESP32 Arm Simulator (`cli/src/sim/virtual-arm.js`)** for zero-hardware testing on Termux.
- **`firmware/` (`OmniArmCore` + consolidated `04_omniarm_controller`)**: Single all-in-one `ESP32-WROOM-32` (38-Pin) firmware driving `4× TowerPro SG92R (180°)` servos (`BASE=D18`, `SHOULDER=D19`, `ELBOW=D23`, `CLAW=D25`, `LED=D2`), staggered 1-by-1 boot centering, non-blocking `millis()` stepping, soft angle clamping, **preemptive interrupt (`POST /api/interrupt`)**, **1-by-1 sequential 90° auto-calibration**, E-STOP, Wi-Fi reconnect + fallback AP, hardened UDP `8766` auto-discovery (`15s` TTL + optional HMAC tag), 100% offline dashboard CSS, and `POST`-only mutating endpoints with constant-time `X-OmniArm-Token`.
- **`android/` (`dev.omniarm.app`, `v0.0.1-alpha`)**: Kotlin + Jetpack Compose Material You companion app with **real `PilotForegroundService` + `PilotWsClient` WebSocket streaming**, **Direct ESP32 HTTP (`POST` mutations)**, `50ms` slider debounce, persisted `esp32Url` + opt-in LAN HTTP toggle, external **`CAMERA`** permission, **zero-dep `Camera2` snapshot (`CameraSnapshotController` / `camera.snapshot`)**, **`TorchController`** flashlight toggle (live `torchState` synced via `TorchCallback` / `camera.torch`), Auto-Find CLI (UDP `8766`), 4-joint sliders, **Auto 1-by-1 Center 90°**, wiring sweep test, wave & pick/drop demos, **`STOP` / `E-STOP` / `RESUME`**, optional in-memory `X-OmniArm-Token`, and embedded circuit pinmap matching `circuit_images/`.
- **`.github/workflows/`**:
  - `ci.yml`: Zero-dep Node.js checks + core tests (`cli-test`) and Gradle Android APK build (`android-check`, persistent signing secrets + auto-incrementing `ANDROID_VERSION_CODE`).
  - `build_esp32.yml`: Compiles the single all-in-one `04_omniarm_controller` sketch with `arduino-cli` (`esp32:esp32:esp32:PartitionScheme=default` + `ESP32Servo`) and trims trailing `0xFF` padding via `firmware/scripts/trim-merged-bin.mjs` into a compact `*.ino.merged.bin` (OTG `ESPFlash` offset `0x0`).
  - `release.yml`: Publishes APK, ESP32 `*.ino.merged.bin`, CLI tarball, and `SHA256SUMS.txt` on tag `v*`.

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
   - All mutating ESP32 endpoints require `HTTP_POST`; `POST /api/estop?action=engage` always fails safe (never blocked).
   - Least-privilege `permissions: contents: read` on CI workflows and `umask 077` before keystore decode.
5. **Local Self-Verification Commands:**
   ```bash
   find cli -name "*.js" -print0 | xargs -0 -n1 node --check
   node --check firmware/scripts/trim-merged-bin.mjs
   node --test cli/test/omniarm.test.js cli/test/protocol.test.js cli/test/auth.test.js cli/test/ws-frames.test.js cli/test/mcp.test.js cli/test/omniscript-and-features.test.js
   ```
