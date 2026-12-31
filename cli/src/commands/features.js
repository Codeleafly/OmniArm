/**
 * OmniArm Verified Feature Catalog (v0.0.1-alpha)
 * Pure Robotics + External Camera2/Torch + Central AI-Agent Platform.
 * OmniArmScript is strictly focused on robotics + camera/torch (no UI-draw bloat).
 */

export const OMNIARM_FEATURE_CATEGORIES = Object.freeze([
  {
    category: 'Core Server, Security & Discovery',
    features: [
      { id: 'ws-server', name: 'RFC 6455 Central WebSocket Server (omniarm serve)' },
      { id: 'hmac-auth', name: 'HMAC-SHA256 Single-Use Pairing & Session Auth' },
      { id: 'ipc-bridge', name: 'Token-Authenticated Local IPC Daemon Control (~/.omniarm)' },
      { id: 'udp-beacon', name: 'Hardened UDP 8766 Auto-Discovery Beacon (15s TTL + HMAC Tag)' },
      { id: 'multi-device', name: 'Multi-Target Routing (android | esp32 | sim)' },
      { id: 'binary-framing', name: 'Chunked Binary Protocol Framing + SHA-256 Verification' },
      { id: 'idempotency', name: 'Action ID Deduplication & Timeout Status Recovery' },
      { id: 'heartbeat', name: 'WS Ping/Pong Heartbeat & Live RTT Latency Telemetry' },
      { id: 'zero-deps', name: 'Zero Runtime npm Dependencies (Pure Node.js ESM)' },
      { id: 'no-python', name: 'Zero Python Source Files Across Repository' },
    ],
  },
  {
    category: 'Robot Arm Control (4-DOF SG92R 180°)',
    features: [
      { id: 'arm-status', name: 'Real-Time Joint Telemetry (arm.status)' },
      { id: 'arm-pinmap', name: 'Locked Hardware Pinmap Verification (arm.pinmap)' },
      { id: 'arm-move', name: '4-Joint Smooth Target Positioning (arm.move)' },
      { id: 'arm-home', name: 'HOME 90° Safe Centering (arm.home)' },
      { id: 'arm-center-seq', name: 'Sequential 1-by-1 90° Auto-Calibration (arm.center_seq)' },
      { id: 'arm-sweep-test', name: 'Per-Joint Wiring Verification Sweep Test (arm.sweep_test)' },
      { id: 'arm-wave', name: 'Wave Greeting Demo Sequence (arm.wave)' },
      { id: 'arm-demo', name: 'Pick & Drop Automated Demo Sequence (arm.demo)' },
      { id: 'arm-grip', name: 'Claw Open/Close & Angle Grip Control (arm.grip)' },
      { id: 'arm-pose', name: 'Named Pose Save/Play Library (max 32, prototype-safe)' },
      { id: 'arm-sequence', name: 'Multi-Step Queued Motion Sequences (up to 64 steps)' },
      { id: 'arm-speed', name: '3-Tier Motion Speed Presets (slow | normal | fast)' },
      { id: 'arm-led', name: 'ESP32 Onboard Status LED D2 Control (arm.led)' },
      { id: 'arm-calibrate', name: 'Per-Joint Offset & Soft Min/Max Calibration' },
    ],
  },
  {
    category: 'Motion Engine, Safety & Simulation',
    features: [
      { id: 'preemptive-interrupt', name: 'Preemptive Mid-Motion Interrupt + Atomic Next Command' },
      { id: 'estop-failsafe', name: 'Fail-Safe E-STOP Engage (Never Blocked) & Clear/Resume' },
      { id: 'soft-clamping', name: 'Hardware-Safe Soft Angle Clamping (SG92R 180°)' },
      { id: 'staggered-boot', name: 'Staggered 1-by-1 Boot Centering (Brownout Protection)' },
      { id: 'nonblocking-stepping', name: 'Non-Blocking millis()-Style Smooth Stepping Engine' },
      { id: 'pause-killswitch', name: 'Android Pause Kill-Switch (ERR_PAUSED_BY_USER)' },
      { id: 'virtual-arm-sim', name: 'Zero-Hardware VirtualArm Simulator & Live WS Client (omniarm sim)' },
      { id: 'esp32-http-bridge', name: 'ESP32 HTTP Bridge (POST Mutations + X-OmniArm-Token)' },
      { id: 'security-validation', name: 'Strict Schema Validation & Prototype Pollution Guards' },
    ],
  },
  {
    category: 'External Phone Camera2 & AI Flashlight',
    features: [
      { id: 'camera-torch', name: 'Remote AI Flashlight Toggle (camera.torch / omniarm torch)' },
      { id: 'camera-torch-status', name: 'Live Flashlight & Permission Status (camera.status)' },
      { id: 'camera-snapshot', name: 'Zero-Dep Camera2 One-Shot JPEG Capture (omniarm snap)' },
      { id: 'camera-lens-select', name: 'Back / Front Camera Selection' },
      { id: 'camera-downscale', name: 'Configurable maxWidth Downscale & JPEG Quality Compression' },
      { id: 'camera-torch-snap', name: 'Auto-Torch Illumination During Snapshot + State Restore' },
      { id: 'camera-cleanup', name: 'Strict finally-Block Closure of CameraDevice/Session/ImageReader' },
      { id: 'observe-arm', name: 'Combined AI Perception (omniarm observe-arm: Photo + Joint Angles)' },
    ],
  },
  {
    category: 'OmniArmScript DSL (Pure Robotics + Camera)',
    features: [
      { id: 'script-zero-ast', name: 'Flat Zero-AST Line-Oriented Tokenizer & Jump Engine (<5ms parse)' },
      { id: 'script-expr', name: 'Safe Arithmetic & Math Evaluator (expr.js, Zero eval())' },
      { id: 'script-vars', name: 'Variables (let/var) & Template Substitution ({{var=default}})' },
      { id: 'script-flow', name: 'Control Flow: if_angle/if_estop/if_moving/if_torch/else/end' },
      { id: 'script-loops', name: 'Bounded Loops: repeat, while_moving, until_idle, break' },
      { id: 'script-try-catch', name: 'Structured Error Handling: try / catch / end' },
      { id: 'script-robotics-ops', name: 'Native Ops: arm_move/home/center_seq/sweep_test/wave/grip/pose/sequence' },
      { id: 'script-safety-ops', name: 'Safety Ops: arm_interrupt/estop/resume/stop/led/speed/calibrate/status' },
      { id: 'script-camera-ops', name: 'Camera Ops: torch/snap/observe_arm/wait_idle/checkpoint' },
      { id: 'script-asserts', name: 'Assertions: assert_angle / assert_estop' },
      { id: 'script-lint-profile', name: 'Static Linter, Cost Estimator & Per-Step Timing Profiler' },
      { id: 'script-library', name: 'Script Library CRUD + Export/Import (~/.omniarm/scripts/)' },
      { id: 'history-export', name: 'Action History Inspection & Replay Export to OmniArmScript' },
    ],
  },
  {
    category: 'MCP AI-Agent Server (omniarm-mcp)',
    features: [
      { id: 'mcp-jsonrpc', name: 'Zero-Dep JSON-RPC 2.0 Stdio MCP Server (omniarm-mcp)' },
      { id: 'mcp-arm-tools', name: '13 Robot Arm Tools (arm_status/move/home/center_seq/sweep_test/wave/grip/pose/interrupt/estop/led/speed/observe)' },
      { id: 'mcp-camera-tools', name: '3 Phone Camera Tools (camera_torch/camera_snapshot/camera_status)' },
      { id: 'mcp-script-tools', name: 'OmniArmScript & Server Tools (omni_script/omni_status/omni_devices)' },
    ],
  },
  {
    category: 'Android Companion App (dev.omniarm.app)',
    features: [
      { id: 'android-ws-client', name: 'Real Foreground Service PilotWsClient + Auto-Reconnect' },
      { id: 'android-cli-card', name: 'CLI Server Connection Card (Auto-Find UDP, Connect, RTT, LAN Opt-In)' },
      { id: 'android-torch-sync', name: 'Live TorchCallback & Remote Flashlight UI Sync' },
      { id: 'android-test-photo', name: 'On-Device Camera2 Test Photo Capture & Byte Count Display' },
      { id: 'android-esp32-relay', name: 'Optional ESP32 AP HTTP Relay From Android Companion' },
      { id: 'android-slider-debounce', name: '50ms Debounced & Coalesced Joint Sliders' },
      { id: 'android-netsec', name: 'Strict network_security_config (Global Cleartext Denied)' },
      { id: 'android-pinmap-ui', name: 'Embedded Circuit Wiring Reference Matching circuit_images/' },
    ],
  },
  {
    category: 'ESP32 Firmware & CI/CD Pipeline',
    features: [
      { id: 'esp32-consolidated', name: 'All-in-One 04_omniarm_controller Firmware (< 2 MB)' },
      { id: 'esp32-post-only', name: 'POST-Only Mutating Endpoints + Constant-Time X-OmniArm-Token' },
      { id: 'esp32-wifi-ap', name: 'Wi-Fi Auto-Reconnect + Fallback AP Mode + Offline Dashboard CSS' },
      { id: 'esp32-trim-bin', name: 'Trailing 0xFF Padding Trimmer (trim-merged-bin.mjs) for OTG 0x0 Flash' },
      { id: 'gh-actions-ci', name: 'Automated GitHub Actions (Node Tests, Signed APK, ESP32 Merged Bin)' },
    ],
  },
]);

export function getAllFeatures() {
  const flat = [];
  for (const group of OMNIARM_FEATURE_CATEGORIES) {
    for (const f of group.features) {
      flat.push({ category: group.category, ...f });
    }
  }
  return {
    version: '0.0.1-alpha',
    note: 'OmniArmScript is pure robotics + external camera/torch (UI draw.js removed).',
    totalFeatures: flat.length,
    categoryCount: OMNIARM_FEATURE_CATEGORIES.length,
    categories: OMNIARM_FEATURE_CATEGORIES,
    features: flat,
  };
}
