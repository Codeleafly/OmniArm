# OmniArm

**Low-cost (under ₹2,000), zero-solder, 4-DOF desktop robotic arm built for AI coding agents and standalone mobile control.**

Built on a zero-dependency Node.js AI-agent bridge architecture tailored specifically for physical 4-DOF robotics.

- **Eyes (External Phone Camera2 + AI Flashlight):** An Android phone mounted **outside/above** the workspace (not on the arm) shows the AI model the entire robot arm, objects, and workspace. In **`v0.0.1-alpha`**, the Android app provides a **real `PilotForegroundService` + `PilotWsClient` WebSocket client**, **Direct ESP32 HTTP control**, **`CAMERA` permission**, **live `TorchController.torchState` flashlight sync (`camera.torch`)**, **zero-dep `Camera2` JPEG snapshot capture (`CameraSnapshotController` / `camera.snapshot`)**, and **UDP `8766` Auto-Find CLI**.
- **Brain (AI Agent / CLI / MCP — 71 Features):** Zero-dependency Node.js daemon (`cli/`), HMAC-SHA256 auth, **`2026-07-28` MCP spec stdio server (`omniarm-mcp`: `39` tools, `4` resources, `3` prompts)**, pure robotics/camera **OmniArmScript DSL** (`draw.js` removed), **`omniarm sim` / `torch` / `snap` / `arm` / `observe-arm` / `features`**, an **ESP32 HTTP Bridge (`cli/src/bridge/esp32-http.js`)**, and a **Virtual Arm Simulator (`cli/src/sim/virtual-arm.js`)** for zero-hardware testing on Termux.
- **Hands (`firmware/04_omniarm_controller` — ESP32-WROOM-32, 38-Pin):** Single consolidated all-in-one firmware driving `4× TowerPro SG92R (180°)` servos with staggered 1-by-1 boot centering, smooth non-blocking `millis()` stepping, soft angle clamping, **preemptive interrupt (`POST /api/interrupt`)**, **Auto 1-by-1 Center 90°**, wiring sweep test, wave & pick/drop demos, Serial test shortcuts (`9|t|w|p|h|s|e|c`), E-STOP, Wi-Fi reconnect + fallback AP, hardened UDP `8766` discovery (`15s` TTL + optional HMAC tag), and a **100% offline** standalone Wi-Fi AP web dashboard (`http://192.168.4.1`).

---

## Locked Hardware Pins (`ESP32-WROOM-32`, 38-Pin)

*No Purple Expansion Board. ESP32 sits beside the 400-pt breadboard connected via M-F jumpers.*

| Joint | Name | ESP32 Pin | Side | Signal Wire |
| :---: | :--- | :--- | :--- | :--- |
| 1 | `BASE` | `GPIO 18` (`D18`) | Right | Orange / Yellow |
| 2 | `SHOULDER` | `GPIO 19` (`D19`) | Right | Orange / Yellow |
| 3 | `ELBOW` | `GPIO 23` (`D23`) | Right | Orange / Yellow |
| 4 | `CLAW` | `GPIO 25` (`D25`) | Left | Orange / Yellow |

- **Power:** External `5V / 2A+` → Breadboard `+` rail (`1000µF` cap: long leg `+`, short stripe `−`)
- **Common Ground:** All servo Brown wires + external `−` + ESP32 `GND` → Breadboard `−` rail
- **Code Flash:** ESP32 Micro-USB port via Android OTG + data-capable USB cable at offset **`0x0`** (keep external servo supply OFF during flashing)

See [PLAN.md](PLAN.md) for the **complete verified BOM (₹1,145–₹1,451 vs ₹2,000 budget)**, vendor links, Sunboard cutout dimensions, and roadmap.

---

## Connecting Real ESP32 to `omniarm serve` / `omniarm-mcp`

To keep the ESP32 binary compact (well under 2 MB, zero heavy WebSocket library bloat), the CLI includes a pure Node.js HTTP bridge adapter (`cli/src/bridge/esp32-http.js`):

```bash
# Direct CLI control (all mutations use HTTP POST + optional X-OmniArm-Token)
omniarm esp32 status --url http://192.168.4.1
omniarm esp32 center-seq --url http://192.168.4.1
omniarm esp32 move --base 120 --shoulder 75 --interrupt --url http://192.168.4.1
omniarm esp32 estop engage --url http://192.168.4.1

# Bridge the real ESP32 into the daemon & MCP server (alongside Android/sim targets)
omniarm serve --host 0.0.0.0 --esp32-url http://192.168.4.1 --esp32-token "<optional-token>"
```

When `--esp32-url` is provided, `omniarm devices`, `omniarm status`, and `omniarm-mcp` route `arm.*` commands over the ESP32's hardened `POST` API (returning `ERR_ESTOP_ACTIVE` on HTTP `409` and `ERR_AUTH_FAILED` on HTTP `401`/`403`).

---

## Preemptive Interrupt Feature (`arm.interrupt`)

If the user tells the AI *"ruk jao"* (stop/change task) while the arm is moving or executing a multi-step sequence:
- **Virtual Simulator (`cli/src/sim/virtual-arm.js`):** Immediately halts motion at the current angle, clears the queued sequence, increments `taskEpoch` and `interruptCount`, records rich `lastInterruptedTask` metadata (angles, remaining steps, reason, epoch), and atomically executes optional `nextCommand`.
- **ESP32 Firmware (`04_omniarm_controller.ino`):** Immediately halts motion, clears the queue, increments `epoch` and `interruptCount`, reports `interrupted: true` only when active motion or queued steps were actually preempted, and optionally moves to replacement joint angles passed to `POST /api/interrupt`. *(Full task-object history is kept in the simulator/CLI rather than ESP32 RAM to stay minimal.)*
- **Serial Test Shortcuts (`115200` baud):** `9` (1-by-1 90°), `t` (wiring sweep), `w` (wave), `p` (pick & drop), `h` (interrupt & home), `s` (interrupt & stop), `e` (E-STOP), `c` (clear E-STOP).
- **Web AP (`http://192.168.4.1`):** Dedicated **INTERRUPT**, **E-STOP**, and **RESUME** buttons backed by `POST /api/interrupt` and `POST /api/estop`.

---

## Quick Verification (Termux / Offline)

```bash
find cli -name "*.js" -print0 | xargs -0 -n1 node --check
node --check firmware/scripts/trim-merged-bin.mjs
node --test cli/test/omniarm.test.js cli/test/protocol.test.js cli/test/auth.test.js cli/test/ws-frames.test.js cli/test/mcp.test.js cli/test/omniscript-and-features.test.js
```

## Cloud Firmware Build (GitHub Actions)

Heavy toolchains are never installed on Termux. Pushing to `firmware/**` triggers [build_esp32.yml](.github/workflows/build_esp32.yml), which compiles the single all-in-one **`04_omniarm_controller`** sketch with `arduino-cli` (`esp32:esp32:esp32:PartitionScheme=default` + `ESP32Servo`), trims trailing `0xFF` flash padding with `firmware/scripts/trim-merged-bin.mjs`, and uploads a compact **`*.ino.merged.bin`** artifact ready for `ESPFlash` (`0x0`).
