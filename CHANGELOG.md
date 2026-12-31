# Changelog

All notable changes to **OmniArm** are documented in this file.

## [0.0.1-alpha] - 2026-12-31

### Added
- **Consolidated All-in-One ESP32-WROOM-32 Firmware (`firmware/04_omniarm_controller`):**
  - `OmniArmCore` Arduino library (`omniarm_config.h` + `motion_engine.h`) with locked pins (`BASE=D18`, `SHOULDER=D19`, `ELBOW=D23`, `CLAW=D25`, `LED=D2`), soft angle limits, **staggered 1-by-1 `180ms` boot centering** (prevents brownout spikes), ring-buffer overflow guard (`MAX_QUEUE = 16`), non-blocking `millis()` stepping, **preemptive interrupt**, consistent `setLed()` tracking, and E-STOP.
  - Single all-in-one daily-driver sketch consolidating calibration, sweep, wave, and pick/drop demos plus Serial shortcuts (`9|t|w|p|h|s|e|c`), `HTTP_POST`-only mutating routes (`HTTP 409 ERR_ESTOP_ACTIVE` when locked), `/api/calibrate`, constant-time `X-OmniArm-Token` auth (`size_t` diff), Wi-Fi reconnect + fallback AP, hardened UDP `8766` discovery (`15s` TTL + optional HMAC-SHA256 tag), selective NVS key removal (`ssid`/`pass`), and **100% offline self-contained dashboard CSS** (no CDN dependency, `sessionStorage` token, slider sync & drag lock, silent background polling).
- **ESP32 HTTP Bridge (`cli/src/bridge/esp32-http.js` + `omniarm esp32` + `--esp32-url`):**
  - Connects `omniarm serve`, `omniarm-mcp`, and CLI commands directly to physical ESP32 hardware over its hardened `POST` HTTP API while keeping firmware compact (< 2 MB).
  - Optional HMAC-SHA256 discovery beacon tag in `cli/src/discovery/udp-beacon.js`.
- **Specialized Android App (`dev.omniarm.app`, `v0.0.1-alpha`):**
  - Direct ESP32 HTTP (`POST` mutations, `HttpUrl.Builder`, `HTTP 409` error surfacing), **`50ms` coroutine slider debounce** + request coalescing, **response-driven UI state**, lifecycle-safe OkHttp callbacks, edge-to-edge `systemBarsPadding().imePadding()`, persisted `esp32Url` + opt-in **Allow Local LAN HTTP** toggle (with OS `network_security_config` notice), narrow-screen `360dp`-safe buttons.
  - External **`CAMERA`** permission, **real `PilotForegroundService` + `PilotWsClient` WebSocket client** (auto-reconnect, Android 14/15 FGS compliant, R8 ProGuard hardened), **zero-dep `Camera2` JPEG snapshot capture (`CameraSnapshotController` / `camera.snapshot`)**, and live **`TorchController.torchState`** flashlight sync via `TorchCallback` (`camera.torch`).
- **CLI, Protocol, MCP & Virtual Arm Simulator (`cli/` — `omniarm`, `omnia`, `omniarm-mcp`):**
  - Pure Node.js ESM (`0` runtime deps), **71 verified features** (`omniarm features`), `arm.*` + `camera.*` (`camera.torch`, `camera.snapshot`, `camera.status`) protocol schemas with prototype-pollution guards, robotics/ESP32 package keywords.
  - **`2026-07-28` MCP Spec Server (`cli/src/mcp/server.js`):** Zero-dep pure Node.js ESM with `server/discover`, `-32022` version validation, **`39` tools**, **`4` resources**, **`3` prompts**, `logging/setLevel`, and strict `rejectUnknownKeys` validation.
  - Pure robotics & camera **OmniArmScript DSL** (`cli/src/engine/omniscript.js`), `omniarm sim`/`torch`/`snap`/`arm`/`observe-arm`/`features`, and `cli/src/sim/virtual-arm.js` for zero-hardware testing on Termux.
- **Cloud CI & Release Pipelines (`.github/workflows/`):**
  - `ci.yml` (`cli-test` + `android-check`), `build_esp32.yml` (compiles `04_omniarm_controller` with `PartitionScheme=default` + `trim-merged-bin.mjs`), and `release.yml`.

### Removed
- Legacy UI-automation `cli/src/engine/draw.js` / `omni_draw` engine (OmniArmScript is strictly robotics + camera/torch).
- Redundant standalone `01_center90`, `02_smooth_motion`, and `03_demo_sequences` sketches (consolidated into `04_omniarm_controller`).
- Legacy OS DTOs, unused error codes, `includeNonInteractiveNodes`, and `Pilot*` theme symbol names.
- Browser extension, Go desktop agent, Android Accessibility/IME/MediaProjection/file-manager modules, and legacy OS-automation docs/skills.
