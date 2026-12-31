import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {
  DEFAULT_SCREENSHOT_DIR,
  resolveOutDir,
} from '../config.js';
import { computeAuthHmac, deriveSessionSecret } from '../auth/hmac.js';
import { readDaemonState } from '../ipc/client.js';
import { ERROR_CODES, ProtocolError } from '../protocol/schema.js';
import { VirtualArm } from '../sim/virtual-arm.js';
import { FrameParser } from '../ws/frames.js';
import { getAllFeatures } from './features.js';
import {
  dispatchDeviceCommand,
  formatTimestampSlug,
  parseCommandArgs,
  parseIntOpt,
  parseJsonOpt,
  parseTimeoutMs,
  printResult,
  sanitizeBaseName,
} from './helpers.js';

export const TORCH_HELP = `Usage: omniarm torch <on|off|toggle|status> [--target android] [--json]

Remotely control or query the connected Android companion flashlight/torch.
`;

export const SNAP_HELP = `Usage: omniarm snap [options]

Capture a real Camera2 JPEG photo from the connected Android companion phone.

Options:
  --camera <back|front>   Lens selection (default: back)
  --max-width <160..1920> Max JPEG width (default: 1280)
  --quality <10..100>     JPEG quality (default: 80)
  --torch                 Turn flashlight ON during snapshot (restores state after)
  --out-dir <path>        Output directory (default: ./screenshots_omniArm)
  --name <prefix>         Base filename without extension
  --target <dev>          Target device (default: auto/android)
  --timeout <ms>          Command timeout (default: 15000)
  --json                  Structured JSON output
`;

export const ARM_HELP = `Usage: omniarm arm <subcommand> [options]

Unified robot-arm control routed through the central OmniArm server (ESP32 bridge or sim).

Subcommands:
  status                    Query live joint angles, moving state, E-STOP, LED
  pinmap                    Show locked ESP32-WROOM-32 pin mapping
  move                      Move joints (--base --shoulder --elbow --claw [--speed 1..100] [--interrupt])
  home                      Move all joints smoothly to 90 deg
  center-seq                Safe 1-by-1 sequential 90 deg auto-calibration
  sweep-test                Per-joint wiring verification sweep test
  wave                      Run wave greeting demo
  demo                      Run pick & drop demo
  grip <open|close|0..180>  Control claw gripper
  pose <name>               Play or save pose (--action play|save [--angles '{...}'])
  sequence --steps '<json>' Run multi-step queued sequence
  interrupt                 Preemptive stop (--base/--shoulder/--elbow/--claw to replace)
  estop [engage|clear]      Emergency stop (engage always fails safe)
  resume                    Clear E-STOP (alias for estop clear)
  stop                      Stop active motion
  led <on|off>              Toggle ESP32 onboard LED D2
  speed <slow|normal|fast>  Set motion speed preset
  calibrate                 Set joint offset/limits (--joint <name> [--offset N] [--min N] [--max N])
`;

export const SIM_HELP = `Usage: omniarm sim [options]

Start a zero-hardware VirtualArm WebSocket client connected to 'omniarm serve'.

Options:
  --url <ws://...>     Daemon pairing URL (auto-reads from running daemon state if omitted)
  --name <name>        Device display name (default: OmniArm Virtual 4-DOF)
  --device-id <id>     Device ID (default: virtual-arm)
  --tick-ms <ms>       Simulation motion step interval (default: 15)
  --json               Print connection info as JSON
`;

export const OBSERVE_ARM_HELP = `Usage: omniarm observe-arm [options]

Single-call AI perception: fetch live arm joint angles + optional external camera photo.

Options:
  --snap                  Also capture a Camera2 JPEG photo from Android phone
  --camera <back|front>   Lens selection when --snap is set (default: back)
  --max-width <160..1920> Max JPEG width when --snap is set (default: 1280)
  --quality <10..100>     JPEG quality when --snap is set (default: 80)
  --torch                 Enable flashlight during snapshot
  --out-dir <path>        Output directory for snapshot
  --target-arm <dev>      Target arm device (e.g. esp32 or sim)
  --target-cam <dev>      Target camera device (e.g. android)
  --json                  Structured JSON output
`;

export async function runTorchCommand(args) {
  const { values, positionals } = parseCommandArgs(args, {}, true);
  if (values.help || positionals.length === 0) {
    process.stdout.write(TORCH_HELP);
    return;
  }
  const sub = positionals[0].toLowerCase();
  const timeoutMs = parseTimeoutMs(values.timeout, 10_000);
  const target = values.target;

  if (sub === 'status') {
    const res = await dispatchDeviceCommand({ action: 'camera.status', target, params: {}, timeoutMs });
    const d = res.data || {};
    printResult({
      json: values.json,
      data: d,
      lines: [`Torch: ${d.torchOn ? 'ON' : 'OFF'} | HasFlash: ${d.hasFlashlight} | CameraGranted: ${d.cameraGranted}`],
    });
    return;
  }

  let on;
  if (sub === 'on' || sub === '1' || sub === 'true') {
    on = true;
  } else if (sub === 'off' || sub === '0' || sub === 'false') {
    on = false;
  } else if (sub === 'toggle') {
    const st = await dispatchDeviceCommand({ action: 'camera.status', target, params: {}, timeoutMs });
    on = !Boolean(st.data?.torchOn);
  } else {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `Unknown torch action "${sub}". Use on, off, toggle, or status.`);
  }

  const res = await dispatchDeviceCommand({ action: 'camera.torch', target, params: { on }, timeoutMs });
  const d = res.data || { torchOn: on };
  printResult({
    json: values.json,
    data: d,
    lines: [`Torch -> ${d.torchOn ? 'ON' : 'OFF'}`],
  });
}

export async function captureAndSaveSnapshot({
  camera = 'back',
  maxWidth = 1280,
  quality = 80,
  torch = undefined,
  outDir = DEFAULT_SCREENSHOT_DIR,
  name = undefined,
  target = undefined,
  timeoutMs = 15_000,
} = {}) {
  const params = { camera, maxWidth, quality, ...(torch !== undefined ? { torch } : {}) };
  const res = await dispatchDeviceCommand({
    action: 'camera.snapshot',
    target,
    params,
    timeoutMs,
  });
  if (!res.binary || res.binary.length === 0) {
    throw new ProtocolError(ERROR_CODES.ERR_INTERNAL, 'Device returned empty camera snapshot payload.');
  }
  const resolvedOut = resolveOutDir(outDir, DEFAULT_SCREENSHOT_DIR);
  await fs.mkdir(resolvedOut, { recursive: true });
  const baseName = name !== undefined ? sanitizeBaseName(name) : `cam_${formatTimestampSlug()}`;
  const imgPath = path.join(resolvedOut, `${baseName}.jpg`);
  await fs.writeFile(imgPath, res.binary);
  return {
    path: imgPath,
    bytes: res.binary.length,
    width: res.data?.width ?? null,
    height: res.data?.height ?? null,
    camera: res.data?.camera ?? camera,
    torchOn: res.data?.torchOn ?? null,
    mime: 'image/jpeg',
  };
}

export async function runSnapCommand(args) {
  const { values } = parseCommandArgs(args, {
    camera: { type: 'string', default: 'back' },
    'max-width': { type: 'string', default: '1280' },
    quality: { type: 'string', default: '80' },
    torch: { type: 'boolean', default: false },
    'out-dir': { type: 'string', default: DEFAULT_SCREENSHOT_DIR },
    name: { type: 'string' },
  });
  if (values.help) {
    process.stdout.write(SNAP_HELP);
    return;
  }
  const camera = values.camera.toLowerCase();
  if (camera !== 'back' && camera !== 'front') {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Flag --camera must be "back" or "front".');
  }
  const maxWidth = parseIntOpt(values['max-width'], 'max-width', { min: 160, max: 1920, required: true });
  const quality = parseIntOpt(values.quality, 'quality', { min: 10, max: 100, required: true });
  const snap = await captureAndSaveSnapshot({
    camera,
    maxWidth,
    quality,
    torch: values.torch ? true : undefined,
    outDir: values['out-dir'],
    name: values.name,
    target: values.target,
    timeoutMs: parseTimeoutMs(values.timeout, 15_000),
  });
  printResult({
    json: values.json,
    data: snap,
    lines: [`Snapshot saved: ${snap.path} (${snap.width ?? '?'}x${snap.height ?? '?'}, ${snap.bytes} bytes, ${snap.camera})`],
  });
}

export async function runArmCommand(args) {
  const { values, positionals } = parseCommandArgs(args, {
    base: { type: 'string' },
    shoulder: { type: 'string' },
    elbow: { type: 'string' },
    claw: { type: 'string' },
    speed: { type: 'string' },
    interrupt: { type: 'boolean', default: false },
    action: { type: 'string' },
    angles: { type: 'string' },
    steps: { type: 'string' },
    joint: { type: 'string' },
    offset: { type: 'string' },
    min: { type: 'string' },
    max: { type: 'string' },
  }, true);

  if (values.help || positionals.length === 0) {
    process.stdout.write(ARM_HELP);
    return;
  }

  const sub = positionals[0].toLowerCase();
  const arg1 = positionals[1];
  const target = values.target;
  const timeoutMs = parseTimeoutMs(values.timeout, 15_000);

  const collectAngles = () => {
    const out = {};
    for (const j of ['base', 'shoulder', 'elbow', 'claw']) {
      if (values[j] !== undefined) {
        out[j] = parseIntOpt(values[j], j, { min: 0, max: 180, required: true });
      }
    }
    return out;
  };

  let action;
  let params = {};
  switch (sub) {
    case 'status': action = 'arm.status'; break;
    case 'pinmap': action = 'arm.pinmap'; break;
    case 'home': action = 'arm.home'; params = values.interrupt ? { interrupt: true } : {}; break;
    case 'center-seq': action = 'arm.center_seq'; params = values.interrupt ? { interrupt: true } : {}; break;
    case 'sweep-test': action = 'arm.sweep_test'; params = values.interrupt ? { interrupt: true } : {}; break;
    case 'wave': action = 'arm.wave'; params = values.interrupt ? { interrupt: true } : {}; break;
    case 'demo': action = 'arm.demo'; params = values.interrupt ? { interrupt: true } : {}; break;
    case 'stop': action = 'arm.stop'; break;
    case 'resume': action = 'arm.estop'; params = { action: 'clear' }; break;
    case 'estop': action = 'arm.estop'; params = { action: arg1 || 'engage' }; break;
    case 'move':
      action = 'arm.move';
      params = {
        ...collectAngles(),
        ...(values.speed !== undefined ? { speed: parseIntOpt(values.speed, 'speed', { min: 1, max: 100, required: true }) } : {}),
        ...(values.interrupt ? { interrupt: true } : {}),
      };
      break;
    case 'grip':
      action = 'arm.grip';
      if (arg1 === 'open' || arg1 === 'close') {
        params = { state: arg1 };
      } else if (arg1 !== undefined) {
        params = { angle: parseIntOpt(arg1, 'angle', { min: 0, max: 180, required: true }) };
      } else {
        throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm arm grip <open|close|0..180>');
      }
      if (values.interrupt) params.interrupt = true;
      break;
    case 'pose':
      if (!arg1) throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm arm pose <name> [--action play|save] [--angles JSON]');
      action = 'arm.pose';
      params = {
        name: arg1,
        ...(values.action ? { action: values.action } : {}),
        ...(values.angles ? { angles: parseJsonOpt(values.angles, 'angles') } : {}),
        ...(values.interrupt ? { interrupt: true } : {}),
      };
      break;
    case 'sequence':
      if (!values.steps) throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm arm sequence --steps \'[{"base":90,...}]\'');
      action = 'arm.sequence';
      params = { steps: parseJsonOpt(values.steps, 'steps'), ...(values.interrupt ? { interrupt: true } : {}) };
      break;
    case 'interrupt': {
      action = 'arm.interrupt';
      const angles = collectAngles();
      params = Object.keys(angles).length > 0 ? { nextCommand: { command: 'arm.move', params: angles } } : {};
      break;
    }
    case 'led':
      if (arg1 !== 'on' && arg1 !== 'off' && arg1 !== '1' && arg1 !== '0') {
        throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm arm led <on|off>');
      }
      action = 'arm.led';
      params = { on: arg1 === 'on' || arg1 === '1' };
      break;
    case 'speed':
      action = 'arm.speed';
      params = { level: arg1 || 'normal' };
      break;
    case 'calibrate':
      action = 'arm.calibrate';
      if (!values.joint) {
        throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm arm calibrate --joint <base|shoulder|elbow|claw> [--offset N] [--min N] [--max N]');
      }
      params = {
        joint: values.joint,
        ...(values.offset !== undefined ? { offset: parseIntOpt(values.offset, 'offset', { min: -45, max: 45, required: true }) } : {}),
        ...(values.min !== undefined ? { min: parseIntOpt(values.min, 'min', { min: 0, max: 180, required: true }) } : {}),
        ...(values.max !== undefined ? { max: parseIntOpt(values.max, 'max', { min: 0, max: 180, required: true }) } : {}),
      };
      break;
    default:
      throw new ProtocolError(ERROR_CODES.ERR_UNKNOWN_COMMAND, `Unknown arm subcommand "${sub}".`);
  }

  const res = await dispatchDeviceCommand({ action, target, params, timeoutMs });
  const d = res.data || {};
  const lines = d.angles
    ? [`Arm [${d.platform || 'device'}] B${d.angles.base}° S${d.angles.shoulder}° E${d.angles.elbow}° C${d.angles.claw}° | moving=${Boolean(d.moving)} estop=${Boolean(d.estop)} led=${Boolean(d.ledOn)} q=${d.sequencePending ?? d.queuePending ?? 0}`]
    : [JSON.stringify(d)];
  printResult({ json: values.json, data: d, lines });
}

export async function runObserveArmCommand(args) {
  const { values } = parseCommandArgs(args, {
    snap: { type: 'boolean', default: false },
    camera: { type: 'string', default: 'back' },
    'max-width': { type: 'string', default: '1280' },
    quality: { type: 'string', default: '80' },
    torch: { type: 'boolean', default: false },
    'out-dir': { type: 'string', default: DEFAULT_SCREENSHOT_DIR },
    'target-arm': { type: 'string' },
    'target-cam': { type: 'string' },
  });
  if (values.help) {
    process.stdout.write(OBSERVE_ARM_HELP);
    return;
  }
  const timeoutMs = parseTimeoutMs(values.timeout, 15_000);
  const armRes = await dispatchDeviceCommand({
    action: 'arm.status',
    target: values['target-arm'] || values.target,
    params: {},
    timeoutMs,
  });
  let snapshot = null;
  if (values.snap) {
    snapshot = await captureAndSaveSnapshot({
      camera: values.camera.toLowerCase(),
      maxWidth: parseIntOpt(values['max-width'], 'max-width', { min: 160, max: 1920, required: true }),
      quality: parseIntOpt(values.quality, 'quality', { min: 10, max: 100, required: true }),
      torch: values.torch ? true : undefined,
      outDir: values['out-dir'],
      target: values['target-cam'] || values.target,
      timeoutMs,
    });
  }
  const arm = armRes.data || {};
  const payload = { arm, ...(snapshot ? { snapshot } : {}) };
  const lines = [
    arm.angles
      ? `Arm: B${arm.angles.base}° S${arm.angles.shoulder}° E${arm.angles.elbow}° C${arm.angles.claw}° | moving=${Boolean(arm.moving)} estop=${Boolean(arm.estop)}`
      : `Arm: ${JSON.stringify(arm)}`,
    ...(snapshot ? [`Photo: ${snapshot.path} (${snapshot.width ?? '?'}x${snapshot.height ?? '?'}, ${snapshot.bytes} bytes)`] : []),
  ];
  printResult({ json: values.json, data: payload, lines });
}

export async function runFeaturesCommand(args) {
  const { values } = parseCommandArgs(args, {});
  if (values.help) {
    process.stdout.write('Usage: omniarm features [--json]\n\nList all implemented OmniArm features across server, arm, camera, script DSL, MCP, Android & ESP32.\n');
    return;
  }
  const catalog = getAllFeatures();
  const lines = [
    `OmniArm v${catalog.version} — ${catalog.totalFeatures} Implemented Features across ${catalog.categoryCount} Categories`,
    catalog.note,
    '',
  ];
  let idx = 1;
  for (const cat of catalog.categories) {
    lines.push(`[${cat.category}] (${cat.features.length})`);
    for (const f of cat.features) {
      lines.push(`  ${String(idx).padStart(2, ' ')}. ${f.name} (${f.id})`);
      idx += 1;
    }
    lines.push('');
  }
  printResult({ json: values.json, data: catalog, lines });
}

/**
 * Minimal zero-dependency RFC 6455 masked client frame encoder (pure Node.js built-ins).
 */
function encodeClientFrame(opcode, payloadBuf) {
  const body = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf);
  const maskKey = crypto.randomBytes(4);
  const len = body.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | (opcode & 0x0f);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = body[i] ^ maskKey[i & 3];
  }
  return Buffer.concat([header, maskKey, masked]);
}

function encodeClientText(text) {
  return encodeClientFrame(0x1, Buffer.from(text, 'utf8'));
}

/**
 * Connects a pure Node.js VirtualArm client to a running `omniarm serve` WebSocket server.
 */
export async function connectVirtualArmClient({
  connectUrl,
  deviceId = 'virtual-arm',
  deviceName = 'OmniArm Virtual 4-DOF',
  tickMs = 15,
  arm = new VirtualArm(),
} = {}) {
  const parsed = new URL(connectUrl);
  if (parsed.protocol !== 'ws:') {
    throw new ProtocolError(
      ERROR_CODES.ERR_INVALID_PAYLOAD,
      `VirtualArm client supports ws:// URLs only (got "${parsed.protocol}").`,
    );
  }
  const pairingCode = parsed.searchParams.get('code') || '';
  if (!pairingCode) {
    throw new ProtocolError(ERROR_CODES.ERR_AUTH_FAILED, 'VirtualArm connect URL requires ?code=<pairingCode>.');
  }
  const key = crypto.randomBytes(16).toString('base64');
  const port = Number(parsed.port || 80);

  const socket = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: parsed.hostname,
      port,
      path: parsed.pathname || '/',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('upgrade', (_res, sock, head) => {
      if (head && head.length > 0) sock.unshift(head);
      resolve(sock);
    });
    req.on('response', (res) => {
      res.resume();
      reject(new ProtocolError(ERROR_CODES.ERR_DEVICE_OFFLINE, `WebSocket upgrade rejected (HTTP ${res.statusCode}).`));
    });
    req.on('error', reject);
    req.end();
  });

  const parser = new FrameParser({ requireMasked: false });
  let sessionSecret = null;
  let closed = false;
  let authSettled = false;

  const tickTimer = setInterval(() => {
    arm.tick(tickMs);
  }, Math.max(5, tickMs));
  tickTimer.unref?.();

  let resolveAuth;
  let rejectAuth;
  const authPromise = new Promise((resolve, reject) => {
    resolveAuth = (val) => {
      if (authSettled) return;
      authSettled = true;
      resolve(val);
    };
    rejectAuth = (err) => {
      if (authSettled) return;
      authSettled = true;
      reject(err);
    };
  });

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(tickTimer);
    try {
      const closeBody = Buffer.alloc(2);
      closeBody.writeUInt16BE(1000, 0);
      socket.end(encodeClientFrame(0x8, closeBody));
      const destroyTimer = setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 50);
      destroyTimer.unref?.();
    } catch {
      if (!socket.destroyed) socket.destroy();
    }
  };

  socket.on('data', (chunk) => {
    let frames;
    try {
      frames = parser.push(chunk);
    } catch {
      cleanup();
      return;
    }
    for (const frame of frames) {
      if (frame.type === 'ping') {
        socket.write(encodeClientFrame(0xA, frame.data));
        continue;
      }
      if (frame.type === 'close') {
        cleanup();
        return;
      }
      if (frame.type !== 'text') continue;
      let msg;
      try { msg = JSON.parse(frame.data); } catch { continue; }
      if (msg.type === 'auth_challenge') {
        const secret = sessionSecret || pairingCode;
        const hmac = computeAuthHmac(secret, msg.nonce, deviceId, msg.serverTs);
        socket.write(encodeClientText(JSON.stringify({
          type: 'auth_response',
          deviceId,
          deviceName,
          platform: 'sim',
          appVersion: '0.0.1-alpha',
          capabilities: [
            'arm.status', 'arm.pinmap', 'arm.move', 'arm.home',
            'arm.center_seq', 'arm.sweep_test', 'arm.wave', 'arm.demo',
            'arm.grip', 'arm.pose', 'arm.sequence', 'arm.interrupt',
            'arm.estop', 'arm.stop', 'arm.led', 'arm.speed', 'arm.calibrate',
            'device_info',
          ],
          hmac,
        })));
      } else if (msg.type === 'auth_ok') {
        if (msg.sessionToken) sessionSecret = deriveSessionSecret(msg.sessionToken);
        resolveAuth({ deviceId, deviceName, platform: 'sim' });
      } else if (msg.type === 'auth_error') {
        rejectAuth(new ProtocolError(msg.code || ERROR_CODES.ERR_AUTH_FAILED, msg.message || 'Auth failed'));
        cleanup();
      } else if (msg.type === 'ping') {
        socket.write(encodeClientText(JSON.stringify({ type: 'pong' })));
      } else if (msg.type === 'cmd_request') {
        let res;
        if (msg.command === 'device_info') {
          res = {
            ok: true,
            platform: 'sim',
            deviceName,
            deviceId,
            appVersion: '0.0.1-alpha',
            ...arm.getStatus(),
          };
        } else {
          res = arm.execute(msg.command, msg.params || {});
        }
        const ok = res?.ok !== false;
        socket.write(encodeClientText(JSON.stringify({
          type: 'cmd_response',
          id: msg.id,
          ok,
          ...(ok ? { data: res } : { error: { code: res.error || ERROR_CODES.ERR_INTERNAL, message: res.message || 'Command failed' } }),
        })));
      }
    }
  });

  socket.on('close', () => cleanup());
  socket.on('error', (err) => {
    rejectAuth?.(err);
    cleanup();
  });

  const info = await authPromise;
  return {
    ...info,
    arm,
    close: cleanup,
    waitUntilClosed: () => new Promise((resolve) => {
      if (closed) resolve();
      else socket.once('close', resolve);
    }),
  };
}

export async function runSimCommand(args) {
  const { values } = parseCommandArgs(args, {
    url: { type: 'string' },
    name: { type: 'string', default: 'OmniArm Virtual 4-DOF' },
    'device-id': { type: 'string', default: 'virtual-arm' },
    'tick-ms': { type: 'string', default: '15' },
  });
  if (values.help) {
    process.stdout.write(SIM_HELP);
    return;
  }
  let connectUrl = values.url;
  if (!connectUrl) {
    const state = await readDaemonState().catch(() => null);
    if (!state?.publicUrl) {
      throw new ProtocolError(ERROR_CODES.ERR_DAEMON_NOT_RUNNING, 'No running daemon found. Start "omniarm serve --daemon" or pass --url ws://...?code=...');
    }
    connectUrl = state.publicUrl;
  }
  const tickMs = parseIntOpt(values['tick-ms'], 'tick-ms', { min: 5, max: 200, required: true });
  const client = await connectVirtualArmClient({
    connectUrl,
    deviceId: values['device-id'],
    deviceName: values.name,
    tickMs,
  });

  if (values.json) {
    process.stdout.write(`${JSON.stringify({ ok: true, deviceId: client.deviceId, deviceName: client.deviceName, platform: 'sim' })}\n`);
  } else {
    process.stdout.write(`VirtualArm connected as "${client.deviceName}" (${client.deviceId}, sim)\n`);
    process.stdout.write('Press Ctrl+C to disconnect.\n');
  }

  const onSig = () => client.close();
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);
  await client.waitUntilClosed();
  process.off('SIGINT', onSig);
  process.off('SIGTERM', onSig);
}
