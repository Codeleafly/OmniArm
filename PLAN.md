# PLAN.md — OmniArm Architecture, BOM & Implementation Blueprint

> **Goal:** Convert **OmniPilot**'s proven, zero-dependency AI-agent control bridge into **OmniArm** — a low-cost (**under ₹2,000**), zero-solder, **4-DOF desktop robotic arm** controlled by AI coding agents (e.g., JARVIS, Antigravity, Claude Code, Codex) and a specialized Android companion app.
>
> **Core Concept:** Just like OmniPilot gives AI agents *eyes and hands* to operate Android/Desktop/Browser UIs, **OmniArm** gives AI agents **eyes and hands in the physical world**:
> - **Eyes (External Camera):** An **Android phone mounted outside/above** (NOT on the robot arm) captures the entire robot arm + workspace + objects/paper so the AI model can visually see the arm's full silhouette, target objects, and results.
> - **Brain (AI Agent / CLI / MCP):** Reused `cli/` daemon (`omniarm serve`) + stdio MCP server (`omniarm-mcp`) + OmniArmScript DSL + geometry `draw` engine.
> - **Hands (Microcontroller + Servos):** `ESP32-WROOM-32` (38-Pin) driving `4× TowerPro SG92R (180°)` servos with smooth non-blocking `millis()` motion and software angle clamping.

---

## 1. Collaboration & Project Status

- **Status:** Hardware parts are **NOT purchased yet** (Phase 2). We are designing and preparing firmware, simulator, Android companion app, and GitHub Actions CI ahead of time.
- **Primary Phase 1 Context:** Software-only JARVIS / OmniPilot project for **National Science Day (28 Feb 2027)**.
- **Dev Environment Constraints (CRITICAL):**
  - **Device:** Android phone + **Termux ONLY** (no PC/laptop).
  - **Data quota:** Limited (~1 GB/day).
  - **Forbidden on Termux:** Do NOT install JDK, Gradle, Android SDK, NDK, Arduino IDE, or `arduino-cli` locally.
  - **Required Build & Flash Pipeline:**
    1. Edit lightweight `.ino` / `.cpp` / `.js` / `.kt` files in Termux.
    2. Compile in the cloud via **GitHub Actions CI**:
       - Node.js CLI tests (`cli-test`)
       - ESP32 firmware via `arduino-cli` (`esp32:esp32:esp32` + `ESP32Servo`) → single merged binary **`*.ino.merged.bin`**
       - Android APK via Gradle (`android-check`)
    3. Download `.merged.bin` (~0.3–1.5 MB) to phone → flash to ESP32 Micro-USB port via **Android OTG adapter + data-capable USB cable** (e.g., `ESPFlash`) at offset **`0x0`**.
    4. *Partition Note:* If Wi-Fi + Bluetooth/BLE together exceed the default app partition, use `PartitionScheme=huge_app` (`3 MB` app space on `4 MB` Flash).

---

## 2. System Topology (External Phone Camera + AI Agent Loop)

```text
+---------------------------+     MCP / CLI flags     +--------------------------------------+
| AI Agent (JARVIS /        | ----------------------> | omniarm CLI & omniarm-mcp (`cli/`)   |
| Antigravity / Claude)     | <-- camera frame PNG +  | (Pure Node.js ESM, 0 runtime deps)   |
|                           |     joint angles JSON   +------------------+-------------------+
+---------------------------+                                            |
                                                             Local IPC Unix Socket
                                                         (~/.omniarm/ipc.sock, 0600)
                                                                         |
                                                      +------------------v-------------------+
                                                      | `omniarm serve` Daemon               |
                                                      | - Custom RFC 6455 WS Server          |
                                                      | - HMAC-SHA256 Auth + Token Rotation  |
                                                      | - Multi-target Router (esp32/android)|
                                                      | - Action History + Idempotency Cache |
                                                      +------+-----------------------+-------+
                                                             |                       |
                                             (ws:// or wss://)                       (ws:// or wss://)
                                                             |                       |
                  +------------------------------------------v---+           +-------v----------------------------+
                  | ESP32-WROOM-32 (`firmware/`, 38-Pin)         |           | Specialized Android App (`android/`)|
                  | - 4× TowerPro SG92R 180° (D18,D19,D23,D25)   |           | - External Overhead/Side Camera     |
                  | - Smooth non-blocking millis() interpolation |           |   (captures FULL arm + workspace!)  |
                  | - Per-joint soft min/max angle clamping      |           | - Live 4-Joint Sliders (0°–180°)    |
                  | - Standalone Wi-Fi AP mode (192.168.4.1)     |           | - Emergency STOP (E-STOP) + Pause   |
                  |   OR WS Client connected to `omniarm serve`  |           | - Preset Poses (Home/Pick/Drop/Wave)|
                  +----------------------------------------------+           | - Dual Mode: Direct AP or Daemon WS |
                                                                             +------------------------------------+
                  +----------------------------------------------+
                  | Virtual Arm Simulator (`cli/src/sim/`)       |
                  | - Pure Node.js mock ESP32 for zero-hardware  |
                  |   testing on Termux before parts arrive!     |
                  +----------------------------------------------+
```

### Typical AI Agent Control Loop (Like OmniPilot, for Physical Space)
1. Start daemon once: `omniarm serve` (prints smart pairing URL).
2. Connect targets:
   - **External Camera Phone** (running specialized OmniArm Android app, positioned outside/above the arm so the full robot body & workspace are visible).
   - **ESP32 Arm** (or `cli/src/sim/virtual-arm.js` simulator while hardware isn't purchased yet).
3. **Observe:** `omniarm observe --json` (or `arm_observe` MCP tool) returns:
   - Latest **external phone camera frame** (showing arm position + objects + paper)
   - Current **servo telemetry JSON** (`base`, `shoulder`, `elbow`, `claw` angles, `moving`, `paused`, `estop`, `uptimeMs`)
4. **Act:** AI agent issues safe physical commands (`arm_move`, `arm_grip`, `arm_pose`, `arm_home`, `arm_sequence`, `arm_draw`, `arm_stop`, `arm_estop`).
5. **Re-observe & Verify:** Capture updated phone camera frame + angles to confirm pick/place or drawing result!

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
- **Actuator Safety:** Strictly **`SG92R 180°` positional servos** (never `360°` continuous). Always center all 4 servos to `90°` **before** tightening white plastic horns.
- **Code Flash:** Strictly via ESP32 Micro-USB port (OTG + data cable), keeping external `5V` servo supply **OFF** during flashing.
- **Reference Images (`circuit_images/`):**
  - Primary wiring (no purple board): `1798649039550.png`
  - ESP32 38-pin anatomy: `1798644108750.png`
  - ESP32 6 pin groups cheat sheet: `1798644530735.png`
  - SG92R 180° & 90° centering: `1798645368681.png`
  - Breadboard X-ray basics: `1798642220776.png`
  - AI mockup motor map (reference only): `1798644424572.png`
  - Older 30-pin wiring diagram (reference only): `1798640902580.png`
  - *(Note: A4 Sunboard cutout blueprint image is not yet in `circuit_images/`.)*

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

## 5. OmniPilot → OmniArm Conversion Map (Keep/Rename vs Remove)

*(Reuse the proven zero-dependency AI-agent bridge; remove unrelated OS automation code.)*

### Keep & Rename/Adapt
| Current OmniPilot Module | OmniArm Role | Action |
| :--- | :--- | :--- |
| `cli/src/ws/frames.js` & `ws/server.js` | Multi-target RFC 6455 WS server (`esp32`, `android`, `sim`) | **Keep & Rename** |
| `cli/src/auth/hmac.js` | Pairing code + HMAC-SHA256 + session token rotation | **Keep & Reuse** |
| `cli/src/ipc/*` | Local daemon IPC (`serve`, `pair`, `devices`, `status`, `stop`) | **Keep & Rename** |
| `cli/src/mcp/server.js` | Stdio MCP server (`omniarm-mcp`, protocol `2025-11-25`) | **Adapt Tools** (`omni_*` → `arm_*`) |
| `cli/src/protocol/schema.js` | Command validation & `ERROR_CODES` | **Replace Commands** (OS → `arm.*`) |
| `cli/src/engine/draw.js` | 20 geometry primitives (`line`, `triangle`, `circle`, `star`, `svg_path`) | **Adapt** (2D sketch-pen shapes → joint paths) |
| `cli/src/engine/omniscript.js` + `expr.js` | Flat zero-AST DSL (`repeat`, `if`, `let`, `log`) | **Adapt** → OmniArmScript routines |
| `android/app/.../network/PilotWsClient.kt` | WS client to `omniarm serve` (or direct ESP32 AP) | **Keep & Rename** |
| `android/app/.../security/HmacAuth.kt` & `SafetyGate.kt` | Auth + Pause / E-STOP safety gate | **Keep & Rename** |
| `android/app/.../service/PilotForegroundService.kt` | Persistent foreground notification + E-STOP/Pause | **Keep & Rename** |
| `android/app/.../ui/Theme.kt` & `HomeScreen.kt` | Material You Compose UI → Sliders + Camera Preview + E-STOP | **Redesign** |
| `.github/workflows/ci.yml` | Cloud CI for Node.js CLI + Android APK | **Update + Add `esp32-check`** |

### Remove (Not Needed for OmniArm)
- `extension/` — Entire Chromium MV3 browser extension.
- `desktop/` — Entire Go Windows/Linux/macOS agent.
- `android/app/src/main/java/.../accessibility/` — `GestureEngine`, `UiTreeSerializer`, `UiNavigator`, `ComboEngine`, `PilotAccessibilityService`.
- `android/app/src/main/java/.../ime/` — `OmniPilotImeService`, `KeyCodeMapper`.
- `android/app/src/main/java/.../capture/` — `ScreenCaptureManager`, `InternalAudioRecorder` (replace with external **CameraX** capture for arm observation!).
- `android/app/src/main/java/.../files/` & `github`/`play` dual-flavor split (collapse to a single clean APK).
- `android/app/src/main/java/.../ui/RestrictedSettingsSheet.kt`.
- OS-specific CLI commands (`screenshot` UI map, `ui-tree`, `tap/click/swipe/pinch/joystick`, `type/key/hotkey`, `windows`, `browser`, `clipboard`, `files`, `audio`, `shell`, `fill_form`, `highlight`, `region_hash`).

---

## 6. OmniArm Wire Protocol & MCP Tool Surface

### Platforms (`SUPPORTED_PLATFORMS`)
- `esp32` — Physical `ESP32-WROOM-32` robotic arm (`firmware/`)
- `android` — Specialized external phone camera + manual slider/E-STOP controller (`android/`)
- `sim` — Pure Node.js virtual arm simulator (`cli/src/sim/virtual-arm.js`)

### Core Wire Commands (`DEVICE_COMMANDS`)
- **ESP32 / Simulator (`esp32`, `sim`):**
  - `arm.status` — Current/target joint angles, `moving`, `paused`, `estop`, `uptimeMs`
  - `arm.move` — Smooth clamped move `{ base?, shoulder?, elbow?, claw?, speed? }`
  - `arm.home` — Safe `90°` center across all 4 joints
  - `arm.grip` — `{ state: "open" | "close" }` or explicit `angle`
  - `arm.pose` — Named poses (`home`, `pick`, `drop`, `wave`, save/play custom)
  - `arm.sequence` — Multi-step pose array execution (with per-step `holdMs`)
  - `arm.draw` — Compiled 2D sketch-pen shapes (square, triangle, `"HI"`)
  - `arm.calibrate` — Per-joint zero offset & soft `min/max` limits
  - `arm.stop` — Graceful stop at current interpolated angle
  - `arm.interrupt` — **Preemptive Interrupt**: immediately cancels any running move/sequence/draw, records the interrupted `commandId` & joint angles, and optionally executes a replacement `nextCommand` (`arm.move`, `arm.home`, `arm.grip`, `arm.pose`, `arm.sequence`) in one atomic round-trip!
  - `arm.estop` — Immediate emergency lock/halt (requires explicit resume)
  - `arm.led` — Built-in `D2` status LED feedback
- **External Camera Phone (`android`):**
  - `camera.snapshot` — Capture high/medium-res frame of the **full robot arm + workspace** (saved to `./screenshots_omniArm/`)
  - `camera.stream_frame` — Lightweight preview frame for fast observe loops

### MCP Tools (`omniarm-mcp`)
Renamed from `omni_*` to clean robot-arm tools:
`arm_status`, `arm_devices`, `arm_observe` *(external phone camera frame + servo angles)*, `arm_move`, `arm_home`, `arm_grip`, `arm_pose`, `arm_sequence`, `arm_script`, `arm_draw`, `arm_calibrate`, `arm_stop`, `arm_estop`, `arm_camera_snapshot`.

---

## 7. Target Repository Layout

```text
OmniArm/
├── PLAN.md                           # This blueprint (BOM, pins, architecture & roadmap)
├── AGENTS.md                         # Repo engineering rules & Termux constraints
├── README.md                         # Setup, BOM summary, quickstart & safety checklist
├── circuit_images/                   # Reference wiring & ESP32 pinout sheets
├── cli/                              # Pure Node.js ESM (`omniarm`, `omniarm-mcp`)
│   ├── bin/                          # omniarm.js, omniarm-mcp.js
│   └── src/
│       ├── auth/                     # HMAC-SHA256 pairing & session tokens
│       ├── ws/                       # RFC 6455 WS server & multi-target router
│       ├── ipc/                      # Local Unix socket daemon IPC
│       ├── protocol/                 # arm.* & camera.* schemas + validators
│       ├── mcp/                      # stdio MCP server (arm_* tools)
│       ├── engine/                   # OmniArmScript DSL + 2D draw → joint compiler
│       ├── sim/                      # Virtual ESP32 arm simulator (zero-hardware testing!)
│       └── commands/                 # serve, pair, devices, observe, move, draw, script...
├── firmware/                         # ESP32-WROOM-32 Arduino sketches (CI-compiled)
│   ├── config/
│   │   └── omniarm_config.h          # Locked pins (D18,D19,D23,D25) & soft min/max limits
│   ├── lib/
│   │   └── motion_engine/            # Non-blocking millis() interpolation + clamping
│   ├── 01_center90/                  # Stage 1: 90° calibration before attaching horns
│   ├── 02_smooth_motion/             # Stage 2: Clamped smooth sweep test
│   ├── 03_demo_sequences/            # Stage 3: Pick-and-drop + bold sketch-pen demo
│   └── 04_omniarm_controller/        # Stage 4: Wi-Fi AP (192.168.4.1) + WS Agent client
├── android/                          # Specialized OmniArm Android App (Camera + Controller)
│   └── app/src/main/java/...         # CameraX external eye + Sliders + E-STOP + WS Client
└── .github/workflows/
    ├── ci.yml                        # cli-test + esp32-check + android-check
    └── release.yml                   # Publishes *.ino.merged.bin + APK + CLI tarball
```

---

## 8. Implementation Roadmap (Milestones)

1. **Stage A — Archive & Cleanup (Branch `feat/omniarm-pivot`):**
   - Tag/branch old OmniPilot state (`archive/omnipilot`) so nothing is ever lost.
   - Remove `extension/`, `desktop/`, and OS-automation code from `android/` and `cli/`.
2. **Stage B — CLI, MCP & Virtual Arm Simulator:**
   - Rename `omnipilot` → `omniarm` / `omniarm-mcp`.
   - Swap `schema.js` commands to `arm.*` + `camera.*`.
   - Build `cli/src/sim/virtual-arm.js` so AI agents can test the full observe-move-draw loop on Termux with **zero hardware**.
3. **Stage C — ESP32 Firmware + GitHub Actions CI (`build_esp32.yml`):**
   - Create `omniarm_config.h` + `motion_engine` + `01_center90.ino` through `04_omniarm_controller.ino`.
   - Add `esp32-check` workflow compiling with `arduino-cli` (`esp32:esp32:esp32` + `ESP32Servo`) into `*.ino.merged.bin`.
4. **Stage D — Specialized Android Companion App:**
   - Strip Accessibility/IME/MediaProjection/Files.
   - Add **CameraX** external overhead/side camera capture (`camera.snapshot`) + 4-joint sliders + E-STOP + Preset Poses + dual mode (direct AP `192.168.4.1` or `omniarm serve` WS).
5. **Stage E — Physical Build (When Parts Arrive):**
   - Cut 13 Sunboard/Sunpack parts, wire breadboard + `1000µF` cap + `Common GND`.
   - Flash `01_center90.ino.merged.bin` via OTG (`0x0`), center servos, attach white horns, assemble, then flash `04_omniarm_controller.ino.merged.bin`.
