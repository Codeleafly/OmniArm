# OmniArm

**Low-cost (under ₹2,000), zero-solder, 4-DOF desktop robotic arm built for AI coding agents and standalone mobile control.**

Converted from **OmniPilot** (preserved in the `archive/omnipilot` branch).

- **Eyes (External Phone Camera):** An Android phone mounted **outside/above** the workspace (not on the arm) shows the AI model the entire robot arm, objects, and drawing surface.
- **Brain (AI Agent / CLI / MCP):** Zero-dependency Node.js daemon (`cli/`), HMAC-SHA256 auth, stdio MCP server, OmniScript DSL, 2D geometry `draw` engine, and a **Virtual Arm Simulator** (`cli/src/sim/virtual-arm.js`) for zero-hardware testing on Termux.
- **Hands (`firmware/` — ESP32-WROOM-32, 38-Pin):** Drives `4× TowerPro SG92R (180°)` servos with smooth non-blocking `millis()` stepping, soft angle clamping, **preemptive interrupt (`arm.interrupt`)**, E-STOP, and standalone Wi-Fi AP web control (`http://192.168.4.1`).
- **Companion App (`android/`):** Material You Jetpack Compose app skeleton kept for external **CameraX** observation, manual 4-joint sliders, E-STOP, and WebSocket/AP bridge (OS Accessibility, IME, MediaProjection, and file-manager modules removed).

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
- **Code Flash:** ESP32 Micro-USB port via Android OTG + data-capable USB cable at offset **`0x0`**

See [PLAN.md](PLAN.md) for the **complete verified BOM (₹1,145–₹1,451 vs ₹2,000 budget)**, vendor links, Sunboard cutout dimensions, and roadmap.

---

## Preemptive Interrupt Feature (`arm.interrupt`)

If the user tells the AI *"ruk jao"* (stop/change task) while the arm is moving or executing a multi-step sequence:
- `arm.interrupt` immediately halts motion at the current angle, clears the queued sequence, increments `epoch`, and records `lastInterruptedTask`.
- Optional `nextCommand` atomically executes the replacement action (e.g., `arm.home`, `arm.grip`, `arm.move`, `arm.pose`, `arm.sequence`) in the same round-trip.
- Serial test (`03_demo_sequences`): send `s` (interrupt & stop), `h` (interrupt & home), `e` (E-STOP), `c` (clear E-STOP).
- Web AP (`04_omniarm_controller`): dedicated **INTERRUPT**, **E-STOP**, and **RESUME** buttons + `/api/interrupt` endpoint.

---

## Quick Verification (Termux / Offline)

```bash
find cli -name "*.js" -print0 | xargs -0 -n1 node --check
node --test cli/test/*.test.js
```

## Cloud Firmware Build (GitHub Actions)

Heavy toolchains are never installed on Termux. Pushing to `firmware/**` triggers [build_esp32.yml](.github/workflows/build_esp32.yml), which compiles all 4 sketches with `arduino-cli` (`esp32:esp32:esp32:PartitionScheme=huge_app` + `ESP32Servo`) and uploads **`*.ino.merged.bin`** artifacts ready for `ESPFlash` (`0x0`).
