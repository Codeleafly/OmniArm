import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEVICE_COMMANDS,
  SUPPORTED_PLATFORMS,
  validateCommandParams,
} from '../src/protocol/schema.js';
import { ESP32_CAPABILITIES, Esp32HttpBridge } from '../src/bridge/esp32-http.js';
import { sanitizeBaseName } from '../src/commands/helpers.js';
import http from 'node:http';
import { computeDiscoveryTag } from '../src/discovery/udp-beacon.js';
import { getAllFeatures } from '../src/commands/features.js';
import { executeOmniScript, lintOmniScript } from '../src/engine/omniscript.js';
import { connectVirtualArmClient } from '../src/commands/robotics.js';
import { startDaemonInstance } from '../src/commands/serve.js';
import { MCP_TOOLS, createMcpMessageHandler } from '../src/mcp/server.js';
import { VirtualArm } from '../src/sim/virtual-arm.js';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';

test('schema supports esp32/sim platforms and arm.*/camera.* commands', () => {
  assert.ok(SUPPORTED_PLATFORMS.has('esp32'));
  assert.ok(SUPPORTED_PLATFORMS.has('sim'));

  for (const cmd of [
    'arm.status',
    'arm.move',
    'arm.home',
    'arm.grip',
    'arm.pose',
    'arm.sequence',
    'arm.interrupt',
    'arm.estop',
    'arm.calibrate',
    'arm.stop',
    'arm.led',
    'camera.snapshot',
  ]) {
    assert.ok(DEVICE_COMMANDS.has(cmd), `missing command ${cmd}`);
  }

  assert.doesNotThrow(() => validateCommandParams('arm.move', { base: 120, shoulder: 60, interrupt: true }));
  assert.throws(() => validateCommandParams('arm.move', { base: 200 }));
  assert.throws(() => validateCommandParams('arm.move', {}));
  assert.doesNotThrow(() => validateCommandParams('arm.interrupt', {
    reason: 'user said stop',
    nextCommand: { command: 'arm.home', params: {} },
  }));
  assert.throws(() => validateCommandParams('arm.interrupt', {
    nextCommand: { command: 'arm.interrupt', params: {} },
  }));
});

test('VirtualArm clamps angles to soft limits and moves smoothly', () => {
  const arm = new VirtualArm();
  const res = arm.execute('arm.move', { base: 180, shoulder: 0 });
  assert.equal(res.target.base, 170);
  assert.equal(res.target.shoulder, 20);
  assert.equal(res.moving, true);

  // One step should move smoothly instead of jumping instantaneously
  arm.tick(15);
  assert.ok(arm.getAngles().base > 90 && arm.getAngles().base < 170);
  assert.ok(arm.getAngles().shoulder < 90 && arm.getAngles().shoulder > 20);

  // Finish motion
  arm.tick(2000);
  assert.equal(arm.getAngles().base, 170);
  assert.equal(arm.getAngles().shoulder, 20);
  assert.equal(arm.isMoving(), false);
});

test('VirtualArm preemptive interrupt aborts running sequence and runs nextCommand immediately', () => {
  const arm = new VirtualArm();
  arm.execute('arm.sequence', {
    steps: [
      { base: 160, shoulder: 40, holdMs: 200 },
      { base: 30, shoulder: 140, holdMs: 200 },
      { base: 150, shoulder: 150, holdMs: 200 },
    ],
  });

  // Move partway through step 1
  arm.tick(150);
  const midAngles = arm.getAngles();
  assert.ok(midAngles.base > 90);
  assert.equal(arm.getStatus().sequencePending, 2);

  // User says "ruk jao, home jao!" -> preemptive interrupt with replacement command
  const intRes = arm.execute('arm.interrupt', {
    reason: 'user_said_stop',
    nextCommand: { command: 'arm.grip', params: { state: 'open' } },
  });

  assert.equal(intRes.interrupted, true);
  assert.equal(intRes.replacedWith, 'arm.grip');
  assert.equal(intRes.interruptedTask.remainingSequenceSteps, 2);
  assert.equal(intRes.sequencePending, 0);
  assert.equal(intRes.target.base, midAngles.base);
  assert.equal(intRes.target.claw, 40);

  arm.tick(2000);
  assert.equal(arm.getAngles().base, midAngles.base);
  assert.equal(arm.getAngles().claw, 40);
});

test('VirtualArm E-STOP halts motion and blocks commands until cleared', () => {
  const arm = new VirtualArm();
  arm.execute('arm.move', { base: 160 });
  arm.tick(60);
  const frozenBase = arm.getAngles().base;

  const stopRes = arm.execute('arm.estop', { action: 'engage' });
  assert.equal(stopRes.estop, true);

  const blocked = arm.execute('arm.move', { base: 30 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'ERR_PAUSED_BY_USER');

  arm.tick(500);
  assert.equal(arm.getAngles().base, frozenBase);

  const cleared = arm.execute('arm.estop', { action: 'clear' });
  assert.equal(cleared.estop, false);
  const resumed = arm.execute('arm.home');
  assert.equal(resumed.ok, true);
});

test('security hardening blocks prototype pollution, invalid pose names, and unbounded saves', () => {
  assert.throws(() => validateCommandParams('arm.pose', { name: '__proto__', action: 'play' }));
  assert.throws(() => validateCommandParams('arm.pose', { name: '../evil', action: 'save' }));
  assert.throws(() => validateCommandParams('arm.pose', { name: 'constructor', action: 'play' }));

  const arm = new VirtualArm();
  assert.equal(arm.execute('arm.pose', { name: 'toString', action: 'play' }).ok, false);
  assert.equal(arm.execute('arm.pose', { name: '__proto__', action: 'save' }).ok, false);

  for (let i = 0; i < 40; i += 1) {
    arm.execute('arm.pose', { name: `pose_${i}`, action: 'save' });
  }
  assert.ok(Object.keys(arm.poses).length <= 32);
});

test('sequential center 90, sweep test, wave, and camera.torch work as specified', () => {
  assert.doesNotThrow(() => validateCommandParams('camera.torch', { on: true }));
  assert.doesNotThrow(() => validateCommandParams('camera.torch', { on: false }));
  assert.throws(() => validateCommandParams('camera.torch', { on: 'yes' }));
  assert.doesNotThrow(() => validateCommandParams('arm.center_seq', { interrupt: true }));
  assert.doesNotThrow(() => validateCommandParams('arm.sweep_test', {}));
  assert.doesNotThrow(() => validateCommandParams('arm.wave', {}));

  const arm = new VirtualArm({ initialAngles: { base: 40, shoulder: 130, elbow: 50, claw: 120 } });
  const seqRes = arm.execute('arm.center_seq');
  assert.equal(seqRes.target.base, 90);
  // Only base changes first; shoulder/elbow/claw wait their turn to avoid brownout current spike
  assert.equal(seqRes.target.shoulder, 130);
  assert.equal(seqRes.target.elbow, 50);
  assert.equal(seqRes.target.claw, 120);
  assert.equal(seqRes.sequencePending, 3);

  // Advance enough time to complete all 4 joints sequentially
  arm.tick(10_000);
  assert.deepEqual(arm.getAngles(), { base: 90, shoulder: 90, elbow: 90, claw: 90 });
  assert.equal(arm.isMoving(), false);
  assert.equal(arm.getStatus().sequencePending, 0);

  const waveRes = arm.execute('arm.wave');
  assert.equal(waveRes.sequencePending, 4);
  const sweepRes = arm.execute('arm.sweep_test', { interrupt: true });
  assert.equal(sweepRes.activeTask.command, 'arm.sweep_test');
  assert.equal(sweepRes.sequencePending, 11);
});

test('Esp32HttpBridge uses POST for mutations, forwards X-OmniArm-Token, and handles HTTP 409/401', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, token: init.headers['X-OmniArm-Token'] });
    const parsed = new URL(url);
    if (parsed.pathname === '/api/move' && init.headers['X-OmniArm-Token'] !== 'secret-tok') {
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ ok: false, error: 'ERR_AUTH_FAILED', message: 'Invalid token' }),
      };
    }
    if (parsed.pathname === '/api/home') {
      return {
        ok: false,
        status: 409,
        text: async () => JSON.stringify({ ok: false, error: 'ERR_ESTOP_ACTIVE', message: 'E-STOP is active.' }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, platform: 'esp32', angles: { base: 120, shoulder: 90, elbow: 90, claw: 90 } }),
    };
  };

  const bridge = new Esp32HttpBridge({
    baseUrl: 'http://192.168.4.1',
    token: 'secret-tok',
    fetchImpl: fakeFetch,
  });

  const st = await bridge.execute('arm.status');
  assert.equal(st.ok, true);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].token, 'secret-tok');

  const mv = await bridge.execute('arm.move', { base: 120, interrupt: true });
  assert.equal(mv.ok, true);
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/api\/move\?base=120&interrupt=1/);

  const home = await bridge.execute('arm.home');
  assert.equal(home.ok, false);
  assert.equal(home.error.code, 'ERR_ESTOP_ACTIVE');

  const intHome = await bridge.execute('arm.interrupt', { nextCommand: { command: 'arm.home', params: {} } });
  assert.equal(intHome.ok, true);
  assert.equal(calls[3].method, 'POST');
  assert.match(calls[3].url, /\/api\/interrupt\?base=90&shoulder=90&elbow=90&claw=90/);

  const cal = await bridge.execute('arm.calibrate', { joint: 'base', offset: -5, min: 15, max: 165 });
  assert.equal(cal.ok, true);
  assert.equal(calls[4].method, 'POST');
  assert.match(calls[4].url, /\/api\/calibrate\?joint=base&offset=-5&min=15&max=165/);

  const estop = await bridge.execute('arm.estop', { action: 'engage' });
  assert.equal(estop.ok, true);
  assert.equal(calls[5].method, 'POST');

  const badTokBridge = new Esp32HttpBridge({
    baseUrl: 'http://192.168.4.1',
    token: 'wrong',
    fetchImpl: fakeFetch,
  });
  const denied = await badTokBridge.execute('arm.move', { base: 90 });
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'ERR_AUTH_FAILED');
});

test('computeDiscoveryTag returns deterministic 16-hex HMAC-SHA256 tag', () => {
  const t1 = computeDiscoveryTag('my-token', 8765);
  const t2 = computeDiscoveryTag('my-token', 8765);
  const t3 = computeDiscoveryTag('other-token', 8765);
  assert.match(t1, /^[0-9a-f]{16}$/);
  assert.equal(t1, t2);
  assert.notEqual(t1, t3);
});

test('schema supports camera.status, camera.torch_status, arm.speed, arm.demo, arm.pinmap and rejects draw', () => {
  for (const cmd of ['camera.status', 'camera.torch_status', 'arm.speed', 'arm.demo', 'arm.pinmap']) {
    assert.ok(DEVICE_COMMANDS.has(cmd), `missing command ${cmd}`);
  }
  assert.equal(DEVICE_COMMANDS.has('draw'), false, 'draw command must be removed');
  assert.equal(DEVICE_COMMANDS.has('arm.draw'), false, 'arm.draw command must be removed');

  assert.doesNotThrow(() => validateCommandParams('camera.status', {}));
  assert.doesNotThrow(() => validateCommandParams('camera.snapshot', { camera: 'back', maxWidth: 1280, quality: 80, torch: true }));
  assert.doesNotThrow(() => validateCommandParams('arm.speed', { level: 'fast' }));
  assert.throws(() => validateCommandParams('arm.speed', { level: 'turbo' }));
  assert.throws(() => validateCommandParams('camera.snapshot', { torch: 'yes' }));

  const arm = new VirtualArm();
  const pinmap = arm.execute('arm.pinmap');
  assert.equal(pinmap.pins.base, 18);
  assert.equal(pinmap.pins.claw, 25);
  assert.equal(arm.execute('arm.speed', { level: 'fast' }).speedLevel, 'fast');
  assert.equal(arm.execute('arm.demo').sequencePending, 6);
});

test('OmniArmScript executes pure robotics + camera instructions cleanly', async () => {
  const script = [
    '# Pick & snap with lighting',
    'torch on',
    'arm_speed normal',
    'arm_home',
    'arm_move 120 70 110 45',
    'arm_grip open',
    'arm_pose home',
    'snap back',
    'arm_interrupt',
    'arm_estop',
    'assert_estop true',
    'arm_resume',
    'arm_led on',
    'torch off',
  ].join('\n');

  const lint = lintOmniScript(script);
  assert.equal(lint.ok, true);
  assert.equal(lint.hasCamera, true);

  const arm = new VirtualArm();
  const calls = [];
  let torchOn = false;
  const res = await executeOmniScript(script, {
    exec: async (action, params) => {
      calls.push({ action, params });
      if (action === 'camera.torch') { torchOn = Boolean(params.on); return { ok: true, torchOn }; }
      if (action === 'camera.status') return { ok: true, torchOn };
      if (action === 'camera.snapshot') return { ok: true, bytes: 12345, width: 640, height: 480, torchOn };
      if (action === 'sleep') return { ok: true };
      return arm.execute(action, params);
    },
  });

  assert.equal(res.ok, true);
  for (const expected of [
    'camera.torch', 'arm.speed', 'arm.home', 'arm.move', 'arm.grip',
    'arm.pose', 'camera.snapshot', 'arm.interrupt', 'arm.estop', 'arm.led',
  ]) {
    assert.ok(calls.some((c) => c.action === expected), `missing exec action ${expected}`);
  }
  assert.equal(torchOn, false);
  assert.equal(res.vars.last_snap_bytes, 12345);
});

test('omniarm features catalog verifies 50+ real implemented features', () => {
  const catalog = getAllFeatures();
  assert.ok(catalog.totalFeatures >= 50, `expected >= 50 features, got ${catalog.totalFeatures}`);
  const ids = new Set(catalog.features.map((f) => f.id));
  assert.equal(ids.size, catalog.totalFeatures, 'feature IDs must be unique');
  assert.equal(ids.has('draw'), false);
  assert.match(catalog.note, /draw\.js removed/i);
});

test('MCP registers all 13 arm_* and 3 camera_* tools (zero omni_draw)', async () => {
  const names = new Set(MCP_TOOLS.map((t) => t.name));
  assert.equal(names.has('omni_draw'), false);
  for (const t of [
    'arm_status', 'arm_move', 'arm_home', 'arm_center_seq', 'arm_sweep_test',
    'arm_wave', 'arm_grip', 'arm_pose', 'arm_interrupt', 'arm_estop',
    'arm_led', 'arm_speed', 'arm_observe',
    'camera_torch', 'camera_snapshot', 'camera_status',
  ]) {
    assert.ok(names.has(t), `missing MCP tool ${t}`);
  }

  const handler = createMcpMessageHandler({
    ipcSend: async ({ action, params }) => ({ ok: true, data: { ok: true, action, ...params, angles: { base: 90, shoulder: 90, elbow: 90, claw: 90 } } }),
  });
  const torchRes = await handler.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'camera_torch', arguments: { on: true } },
  });
  assert.equal(torchRes.result.isError, false);
  assert.equal(torchRes.result.structuredContent.on, true);
});

test('VirtualArm WS client connects end-to-end to omniarm serve daemon', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-sim-e2e-'));
  const daemon = await startDaemonInstance({
    host: '127.0.0.1',
    port: 0,
    stateDir: tmpDir,
  });
  let simClient;
  try {
    simClient = await connectVirtualArmClient({
      connectUrl: daemon.smartUrl,
      deviceId: 'sim-e2e',
      deviceName: 'Test Virtual Arm',
      tickMs: 10,
    });
    assert.equal(daemon.wsServer.getConnectedDevices().length, 1);

    const mv = await daemon.wsServer.sendCommand('arm.move', { base: 130, interrupt: true }, { target: 'sim-e2e' });
    assert.equal(mv.ok, true);
    assert.equal(mv.data.target.base, 130);

    const st = await daemon.wsServer.sendCommand('arm.status', {}, { target: 'sim-e2e' });
    assert.equal(st.ok, true);
    assert.equal(st.data.platform, 'sim');
  } finally {
    simClient?.close();
    await daemon.stop('test_done');
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('ESP32_CAPABILITIES parity includes arm.speed, arm.demo, and arm.pinmap', () => {
  for (const cap of ['arm.speed', 'arm.demo', 'arm.pinmap', 'arm.status', 'arm.estop', 'arm.interrupt']) {
    assert.ok(ESP32_CAPABILITIES.includes(cap), `missing ESP32 capability ${cap}`);
  }
});

test('sanitizeBaseName strips .jpg/.jpeg extensions and blocks path traversal', () => {
  assert.equal(sanitizeBaseName('desk_photo.jpg'), 'desk_photo');
  assert.equal(sanitizeBaseName('desk_photo.JPEG'), 'desk_photo');
  assert.equal(sanitizeBaseName('../../etc/passwd'), '_.._etc_passwd');
});

test('OmniArmScript blocks reserved var names and supports positional observe_arm snap', async () => {
  const badLint = lintOmniScript('let __proto__ = 1\nvar constructor = 2');
  assert.equal(badLint.ok, false);
  assert.equal(badLint.errors.length, 2);

  const calls = [];
  const res = await executeOmniScript('observe_arm snap camera=front\narm_move base=90 __proto__=polluted', {
    exec: async (action, params) => {
      calls.push({ action, params });
      if (action === 'arm.status') return { ok: true, angles: { base: 90, shoulder: 90, elbow: 90, claw: 90 }, moving: false, estop: false };
      if (action === 'camera.snapshot') return { ok: true, bytes: 123, camera: params.camera };
      return { ok: true };
    },
  });
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.action === 'camera.snapshot' && c.params.camera === 'front'));
  assert.equal(({}).polluted, undefined);
});

test('connectVirtualArmClient rejects wss:// and non-101 HTTP responses cleanly', async () => {
  await assert.rejects(
    () => connectVirtualArmClient({ connectUrl: 'wss://example.com:8765?code=ABCD-EFGH' }),
    /ws:\/\/ URLs only/i,
  );

  const srv = http.createServer((_req, res) => {
    res.writeHead(426, { 'content-type': 'text/plain' });
    res.end('Upgrade required');
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    await assert.rejects(
      () => connectVirtualArmClient({ connectUrl: `ws://127.0.0.1:${port}?code=ABCD-EFGH` }),
      /426/,
    );
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});
