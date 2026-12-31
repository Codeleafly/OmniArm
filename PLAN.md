# PLAN.md — OmniArm Architecture, BOM & Implementation Blueprint

> **Goal:** Build **OmniArm** from a zero-dependency Node.js AI-agent bridge architecture into a low-cost (**under ₹2,000**), zero-solder, **4-DOF desktop robotic arm** controlled by AI coding agents (e.g., JARVIS, Antigravity, Claude Code, Codex) and a specialized Android companion app.
>
> **Core Concept:** Give AI agents **eyes and hands in the physical world**:
> - **Eyes (External Camera — Stage D):** An **Android phone mounted outside/above** (NOT on the robot arm) captures the entire robot arm + workspace + objects/paper so the AI model can visually see the arm's full silhouette, target objects, and results. *(In `v0.0.1-alpha`, the app provides Direct ESP32 HTTP control + `CAMERA` permission + `TorchController` flashlight + Auto-Find CLI; live CameraX snapshot capture is Stage D.)*
> - **Brain (AI Agent / CLI / MCP):** Zero-dependency `cli/` daemon (`omniarm serve`) + stdio MCP server (`omniarm-mcp`) + OmniScript DSL + geometry `draw` engine + **ESP32 HTTP Bridge (`cli/src/bridge/esp32-http.js`)**.
> - **Hands (Microcontroller + Servos):** `ESP32-WROOM-32` (38-Pin) running the single consolidated **`04_omniarm_controller`** firmware driving `4× TowerPro SG92R (180°)` servos with smooth non-blocking `millis()` motion and software angle clamping.

---

## 1. Collaboration & Project Status

- **Status:** Hardware parts are **NOT purchased yet** (Stage E). Firmware, virtual simulator, HTTP bridge, Android companion app, and GitHub Actions CI are built and tested ahead of time.
- **Primary Context:** Software + affordable robotics showcase for **National Science Day (28 Feb 2027)**.
- **Dev Environment Constraints (CRITICAL):**
  - **Device:** Android phone + **Termux ONLY** (no PC/laptop).
  - **Data quota:** Limited (~1 GB/day).
  - **Forbidden on Termux:** Do NOT install JDK, Gradle, Android SDK, NDK, Arduino IDE, or `arduino-cli` locally.
  - **Required Build & Flash Pipeline:**
    1. Edit lightweight `.ino` / `.h` / `.js` / `.kt` files in Termux.
    2. Compile in the cloud via **GitHub Actions CI**:
       - Node.js CLI tests (`cli-test`)
       - ESP32 firmware via `arduino-cli` (`esp32:esp32:esp32:PartitionScheme=default` + `ESP32Servo`) → trimmed single merged binary **`04_omniarm_controller.ino.merged.bin`** (well under 2 MB!)
       - Android APK via Gradle (`android-check`)
    3. Download `.merged.bin` to phone → flash to ESP32 Micro-USB port via **Android OTG adapter + data-capable USB cable** (e.g., `ESPFlash`) at offset **`0x0`**.
    4. *OTA Trade-off:* `ArduinoOTA` is intentionally skipped in `v0.0.1-alpha` to keep the merged binary compact and avoid exposing an unauthenticated wireless flashing surface on exhibition Wi-Fi. Optional OTA may be added behind a build flag after hardware bring-up.

---

## 2. System Topology (ESP32 HTTP Bridge + External Phone Camera)

```text
+---------------------------+     MCP / CLI flags     +--------------------------------------+
| AI Agent (JARVIS /        | ----------------------> | omniarm CLI & omniarm-mcp (`cli/`)   |
| Antigravity / Claude)     | <-- angles JSON +       | (Pure Node.js ESM, 0 runtime deps)   |
|                           |     camera frame (Stg D)+------------------+-------------------+
+---------------------------+                                            |
                                                             Local IPC Unix Socket
                                                         (~/.omniarm/ipc.sock, 0600)
                                                                         |
                                                      +------------------v-------------------+
                                                      | `omniarm serve` Daemon               |
                                                      | - Custom RFC 6455 WS Server          |
                                                      | - HMAC-SHA256 Auth + Token Rotation  |
                                                      | - ESP32 HTTP Bridge (`--esp32-url`)  |
                                                      | - UDP 8766 Beacon (+ optional tag)   |
                                                      +------+-----------------------+-------+
                                                             |                       |
                                        (HTTP POST + X-OmniArm-Token)     (Stage D: ws:// / wss://)
                                                             |                       |
                  +------------------------------------------v---+           +-------v----------------------------+
                  | ESP32-WROOM-32 (`04_omniarm_controller`)     |           | Specialized Android App (`android/`)|
                  | - 4× TowerPro SG92R 180° (D18,D19,D23,D25)   |           | - v0.0.1-alpha: Direct ESP32 HTTP  |
                  | - Staggered boot centering (1-by-1, 180ms)   |           |   (`POST`, 50ms debounce) + CAMERA |
                  | - Smooth non-blocking millis() interpolation |           |   permission + TorchController     |
                  | - Per-joint soft min/max angle clamping      |           | - Auto-Find CLI (UDP 8766)         |
                  | - Offline CSS AP Dashboard (192.168.4.1)     |           | - Opt-in Local LAN HTTP toggle*    |
                  | - Wi-Fi reconnect + fallback AP              |           | - Stage D: CameraX + WS streaming  |
                  +----------------------------------------------+           +------------------------------------+
                  +----------------------------------------------+
                  | Virtual Arm Simulator (`cli/src/sim/`)       |
                  | - Pure Node.js mock ESP32 for zero-hardware  |
                  |   testing on Termux before parts arrive!     |
                  +----------------------------------------------+
```

*\*Android OS `network_security_config.xml` still enforces cleartext HTTP restrictions to `192.168.4.1`, `127.0.0.1`, and `localhost` unless using HTTPS or `omniarm serve`.*

### Typical Control Loop
1. **Direct CLI (no daemon needed):** `omniarm esp32 status --url http://192.168.4.1` or `omniarm esp32 move --base 120 --interrupt`.
2. **Daemon + MCP Bridge:** `omniarm serve --host 0.0.0.0 --esp32-url http://192.168.4.1 [--esp32-token <secret>]`.
3. **Zero-Hardware Testing:** Run `cli/src/sim/virtual-arm.js` tests offline on Termux.
4. **External Camera (Stage D):** Mount Android phone outside/above workspace for live CameraX `camera.snapshot` + `TorchController` illumination.

---

## 3. Final Verified Material List (BOM) — Budget: ₹2,000

*No Purple Expansion Board (`SKU 1738342` skipped) and No Acrylic Kit.*

### [1] Online Electronics (Exact Verified Links — Prices Incl. 18% GST)

1. **ESP32-WROOM-32 38-Pin Dev Board** (Qty: `1`)
   - Cheapest: **QuartzComponents — ₹378**
     <https://quartzcomponents.com/products/esp32-development-board-wifi-bluetooth>
   - Alt: **ElectronicsComp (~₹388.22 incl. GST / ₹329 ex GST)**
     <https://www.electronicscomp.com/esp32-38pin-development-board-wifibluetooth-ultra-low-power-consumption-dual-core>
   - Alt: **Robu.in (₹462.00)**
     <https://robu.in/product/esp32-38pin-development-board-wifibluetooth-ultra-low-power-consumption-dual-core/>

2. **TowerPro SG92R Mini Servo 180°** (Qty: `4`) — **[SIRF 180°, 360° NAHI!]**
   - Cheapest: **ElectronicsComp (~₹158.12/pc = ~₹632.48 for 4 incl. GST / ₹134 ex GST)**
     <https://www.electronicscomp.com/towerpro-sg92r-mini-servo-2.5kg-9gm>
   - Alt: **Robu.in (₹159.00/pc = ₹636.00 for 4)**
     <https://robu.in/product/towerpro-sg90-9g-mini-servo-9-gram-2/>

3. **M-F Jumper Wires, 40-Pin** (Qty: `1 pack`)
   - Cheapest: **QuartzComponents — ₹51** *(length unstated)*
     <https://quartzcomponents.com/products/male-to-female-connecting-wires-jumper-wires-set-of-40>
   - Alt (30cm): **ElectronicsComp (~₹75.52 incl. GST)**
     <https://www.electronicscomp.com/male-to-female-jumper-wires-40-pin-30cm>
   - Alt (30cm): **Robu.in (₹79.00)**
     <https://robu.in/product/male-to-female-jumper-wires-40-pin-30cm/>

4. **M-M Jumper Wires, 40-Pin** (Qty: `1 pack`)
   - Cheapest: **QuartzComponents — ₹45** *(length unstated)*
     <https://quartzcomponents.com/products/male-to-male-connecting-wires-jumper-wires-set-of-40>
   - Alt (30cm): **Robu.in (₹63.00)**
     <https://robu.in/product/male-to-male-jumper-wires-40-pin-30cm/>
   - Alt (30cm): **ElectronicsComp (~₹87.32 incl. GST)**
     <https://www.electronicscomp.com/male-to-male-jumper-wires-40-pin-30cm>

5. **Solderless 400-Point Breadboard** (Qty: `1` zaroori, ya `2` LEGO-snap ke liye)
   - Cheapest: **Robu.in — ₹33/pc**
     <https://robu.in/product/solderless-400-pin-breadboard-normal-quality-without-packing/>
   - Cheapest: **QuartzComponents — ₹33/pc**
     <https://quartzcomponents.com/products/small-breadboard-mini-solderless-board>
   - Alt: **ElectronicsComp (~₹49.56/pc incl. GST)**
     <https://www.electronicscomp.com/400-points-half-size-solderless-breadboard>

6. **1000µF Capacitor** (Qty: `1`)
   - Cheapest: **Robu.in — ₹4.51 (10V)**
     <https://robu.in/product/e2102m010d120hy-hyncdz-plugind8xl12mm-polymer-aluminum-capacitors-rohs/>
   - Alt: **QuartzComponents — ₹6 (16V)**
     <https://quartzcomponents.com/products/enfalion-1000uf-16v-radial-electrolytic-capacitor-through-hole-package>
   - Alt: **ElectronicsComp — ~₹22.42 incl. GST (16V, 2-pc pack)**
     <https://www.electronicscomp.com/1000uf-16v-electrolytic-capacitor>

### [2] Total Cost Comparison (Incl. GST, Pincode Shipping Alag)

| Cart Option | 1× Breadboard | 2× Breadboard | Notes |
| :--- | :--- | :--- | :--- |
| **Split-Cart** | **~₹1,145.48 – ₹1,149.00** | **~₹1,178.48 – ₹1,182.00** | QuartzComponents ₹513 = Free Shipping > ₹500 + 4× SG92R from ElectronicsComp/Robu |
| **Single-Store ElectronicsComp** | **~₹1,255.52** | **~₹1,305.08** | Homepage coupon banner `GET10` on prepaid (verify at checkout) |
| **Single-Store Robu.in** | **₹1,277.51** | **₹1,310.51** | All-in-one cart |

### [3] Local Stationery / Ghar Se (~₹60 – ₹140)
- `2×` A4 (`297 × 210 mm`) **3mm Sunboard** OR **3mm Sunpack** (1 main + 1 spare)
- Paper Cutter + Metal Scale (for Sunboard) OR Scissors/Kainchi (for Sunpack)
- Double-sided Foam Tape (1 roll)
- `6×` Chhote Rubber Bands (claw tip grip — separate band per jaw)
- Fevicol / Hot Glue (optional reinforcement)
- Phone OTG Adapter + **USB Data Cable** (charge-only cable will NOT flash!)
- **5V / 2A+ External Power Adapter** (dedicated power for the 4 servos)
- Heavy Flat Base / Old Box (counterweight balance)
- Existing **Android Phone** (mounted outside/above as external camera + controller)

**Grand Total Estimate:** **~₹1,205 – ₹1,451** (+ pincode shipping) — comfortably inside the **₹2,000 budget**!

---

## 4. Locked Hardware Pin Mapping & Wiring Rules (`ESP32-WROOM-32`, 38-Pin)

*(No Purple Expansion Board. ESP32 sits **beside** the 400-pt breadboard because its `27.9 mm` width covers breadboard holes; connect via `M-F` jumpers.)*

| Joint # | Name | Role | ESP32 Pin | Physical Side (38-Pin) | Servo Signal Wire |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | `BASE` | Left / Right rotation | **`GPIO 18` (`D18`)** | Right | Orange / Yellow |
| 2 | `SHOULDER` | Lift up / down | **`GPIO 19` (`D19`)** | Right | Orange / Yellow |
| 3 | `ELBOW` | Fold / extend | **`GPIO 23` (`D23`)** | Right | Orange / Yellow |
| 4 | `CLAW` | Open / close gripper | **`GPIO 25` (`D25`)** | Left | Orange / Yellow |

- **Servo Power:** All 4 servo **Red** wires + External `5V/2A+` (`+`) → Breadboard **`+` (`+5V`)** rail.
- **Common Ground:** All 4 servo **Brown/Black** wires + External `5V` (`−`) + **ESP32 `GND`** → Breadboard **`−` (`GND`)** rail.
- **Stabilizer Capacitor (`1000µF`):** Long leg (`+`) → Breadboard **`+`** rail | Short stripe leg (`−`) → Breadboard **`−`** rail (prevents servo startup voltage dips & ESP32 brownout resets).
- **Important 38-Pin Note:** Do **NOT** connect `5V` to any `GPIO` or `3V3` pin. Avoid `GPIO 6–11` (internal Flash), `TX0/RX0` (USB flashing), and boot strapping pins (`D0`, `D2`, `D12`).
- **Actuator Safety:** Strictly **`SG92R 180°` positional servos** (never `360°` continuous). Always center all 4 servos to `90°` **before** tightening white plastic horns (the single `04_omniarm_controller` firmware does staggered 1-by-1 boot centering + has the **AUTO 1-BY-1 CENTER 90°** button).
- **Code Flash:** Strictly via ESP32 Micro-USB port (OTG + data cable), keeping external `5V` servo supply **OFF** during flashing.
- **Reference Images (`circuit_images/`):**
  - ESP32 38-pin anatomy: `1798644108750.png`
  - ESP32 6 pin groups cheat sheet: `1798644530735.png`
  - SG92R 180° & 90° centering: `1798645368681.png`
  - Breadboard X-ray basics: `1798642220776.png`
  - Mechanical motor pin map (reference overlay): `1798644424572.png`

### Mechanical Frame — A4 Cutout Dimensions (`3mm Sunboard / Sunpack`, 13 Parts)
- `A1` Base Plate: `120 × 120 mm` (`23 × 12.5 mm` center servo slot)
- `A2` Base Risers (`2×`): `50 × 32 mm`
- `B` Turntable: `80 × 80 mm`
- `C1/C2` Shoulder Brackets (`2×`): `56 × 44 mm` (`23 × 12.5 mm` slot)
- `D1/D2` Lower Arm Links (`2×`): `105 × 25 mm` (pivot-to-pivot **`85 mm`**)
- `E1/E2` Forearm Links (`2×`): `95 × 23 mm` (pivot-to-pivot **`75 mm`**)
- `F` Claw Base: `46 × 34 mm` (`23 × 12.5 mm` slot)
- `G1/G2` Claw Jaws (`2×`): `58 × 14 mm` (separate rubber band on each tip)
- *Backlash note:* `SG92R` gears have ~`1°–2°` backlash → best for **pick-and-place** and **bold sketch-pen shapes (`"HI"`, square, triangle, star)**.

---

## 5. Wire Protocol & Preemptive Interrupt Parity

### Platforms (`SUPPORTED_PLATFORMS`)
- `esp32` — Physical `ESP32-WROOM-32` robotic arm via HTTP bridge (`cli/src/bridge/esp32-http.js`)
- `android` — Specialized external phone camera + manual slider/E-STOP controller (`android/`)
- `sim` — Pure Node.js virtual arm simulator (`cli/src/sim/virtual-arm.js`)

### Core Commands (`DEVICE_COMMANDS`)
- `arm.status` (`GET /api/status`) — Current/target physical angles, `speedLevel`, `moving`, `estop`, `ledOn`, `queuePending`, `interruptCount`, `epoch`, `uptimeMs`
- `arm.move` (`POST /api/move`) — Smooth clamped move `{ base?, shoulder?, elbow?, claw?, interrupt? }` (returns HTTP `409 ERR_ESTOP_ACTIVE` if locked)
- `arm.home` (`POST /api/home`) — Safe `90°` center across all 4 joints
- `arm.center_seq` (`POST /api/center-seq`) — Safe 1-by-1 90° calibration (prevents brownout spike)
- `arm.sweep_test` (`POST /api/sweep-test`) — Per-joint wiring verification test
- `arm.wave` (`POST /api/wave`) — Science Day wave demo
- `arm.grip` (`POST /api/grip`) — `{ state: "open" | "close" }` or explicit `angle`
- `arm.pose` — Named poses (`home`, `pick`, `drop`, `wave`)
- `arm.sequence` — Multi-step pose array execution (virtual simulator; ESP32 uses built-in demos & bounded `MAX_QUEUE = 16`)
- `arm.calibrate` (`POST /api/calibrate`) — Per-joint zero offset (`-45..45`) & soft `min/max` limits (logical input + offset → clamped physical servo angle)
- `arm.stop` / `arm.interrupt` (`POST /api/interrupt`) — **Preemptive Interrupt**: immediately halts active motion/queue, bumps `epoch` and `interruptCount`, and optionally executes a replacement move/command. *(Note: rich `lastInterruptedTask` metadata is tracked in `virtual-arm.js`; ESP32 reports `epoch`, `interruptCount`, and `interrupted` boolean to stay minimal in RAM.)*
- `arm.estop` (`POST /api/estop`) — Emergency lock/halt (`action=engage` always fails safe and is never blocked by auth; holds current interpolated position — cut external `5V` power if a servo is mechanically jammed)
- `arm.led` (`POST /api/led`) — Built-in `D2` status LED feedback (synced with `ledOn`)
- `camera.torch` — Android Camera2 flashlight toggle (`TorchController`, synced via `TorchCallback`)
- `camera.snapshot` / `camera.stream_frame` — External phone camera capture *(Stage D)*

---

## 6. Repository Layout

```text
OmniArm/
├── PLAN.md                           # This blueprint (BOM, pins, architecture & roadmap)
├── AGENTS.md                         # Repo engineering rules & Termux constraints
├── README.md                         # Setup, BOM summary, quickstart & safety checklist
├── CHANGELOG.md                      # Version history (v0.0.1-alpha)
├── circuit_images/                   # Reference wiring & ESP32 pinout sheets
├── cli/                              # Pure Node.js ESM (`omniarm`, `omniarm-mcp`)
│   ├── bin/                          # omniarm.js, omniarm-mcp.js
│   └── src/
│       ├── auth/                     # HMAC-SHA256 pairing & session tokens
│       ├── bridge/                   # esp32-http.js (HTTP POST bridge for real ESP32)
│       ├── discovery/                # udp-beacon.js (UDP 8766 + optional HMAC tag)
│       ├── ws/                       # RFC 6455 WS server & multi-target router
│       ├── ipc/                      # Local Unix socket daemon IPC
│       ├── protocol/                 # arm.* & camera.* schemas + validators
│       ├── mcp/                      # stdio MCP server
│       ├── engine/                   # OmniScript DSL + 2D draw compiler
│       ├── sim/                      # Virtual ESP32 arm simulator (zero-hardware testing!)
│       └── commands/                 # serve, esp32, pair, devices, observe, draw, script...
├── firmware/                         # Consolidated ESP32-WROOM-32 firmware (CI-compiled)
│   ├── libraries/OmniArmCore/src/    # omniarm_config.h + motion_engine.h
│   ├── 04_omniarm_controller/        # Single all-in-one daily-driver sketch
│   └── scripts/trim-merged-bin.mjs   # Strips trailing 0xFF padding (4 KB aligned)
├── android/                          # Companion Android App (v0.0.1-alpha: HTTP + Torch)
│   └── app/src/main/java/dev/omniarm/app/
└── .github/workflows/
    ├── ci.yml                        # cli-test + android-check
    ├── build_esp32.yml               # Compiles 04_omniarm_controller -> trimmed *.merged.bin
    └── release.yml                   # Publishes *.ino.merged.bin + APK + CLI tarball
```

---

## 7. Implementation Roadmap (Milestones)

1. **Stage A — Archive & Cleanup:** Done. Removed browser extension, Go desktop agent, and Android Accessibility/IME/MediaProjection/file-manager modules.
2. **Stage B — CLI, MCP, ESP32 HTTP Bridge & Virtual Arm Simulator:** Done. Zero-dep `omniarm`/`omniarm-mcp`, `cli/src/bridge/esp32-http.js`, `omniarm esp32`, and `cli/src/sim/virtual-arm.js`.
3. **Stage C — Consolidated ESP32 Firmware + Cloud CI:** Done. Single all-in-one `04_omniarm_controller.ino` with staggered boot centering, `POST`-only mutations, HTTP `409` E-STOP conflict checks, offline dashboard CSS, Wi-Fi reconnect + fallback AP, hardened UDP `8766` discovery, and trimmed `.merged.bin` CI build.
4. **Stage D — CameraX External Eye & WS Streaming:** Add live CameraX `camera.snapshot` capture and wire `PilotForegroundService` / `PilotWsClient` into the Android UI.
5. **Stage E — Physical Build (When Parts Arrive):** Cut 13 Sunboard/Sunpack parts, wire breadboard + `1000µF` cap + `Common GND`, flash `04_omniarm_controller.ino.merged.bin` via OTG (`0x0`), run **AUTO 1-BY-1 CENTER 90°**, attach white horns, and assemble!
