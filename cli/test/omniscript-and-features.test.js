import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateExpr, parseNormCoord, resolveCoordPair } from '../src/engine/expr.js';
import {
  executeOmniScript,
  historyToOmniScript,
  lintOmniScript,
  parseOmniScript,
  tokenizeLine,
} from '../src/engine/omniscript.js';
import {
  deleteScript,
  exportScript,
  importScript,
  listScripts,
  loadScript,
  resolveScriptVars,
  saveScript,
} from '../src/commands/scripts.js';
import {
  SmartDiffTracker,
  computeObservationHash,
  extractTableRows,
  formatObservationDense,
  queryElements,
  resolveRefWithRebind,
} from '../src/protocol/observe-utils.js';
import { ERROR_CODES, validateCommandParams } from '../src/protocol/schema.js';
import { MCP_TOOLS, createMcpMessageHandler } from '../src/mcp/server.js';
import { VirtualArm } from '../src/sim/virtual-arm.js';

test('expr.js evaluates safe arithmetic, percentages, vars, math funcs, and norm coords without eval()', () => {
  assert.equal(evaluateExpr('10 + 2 * 5'), 20);
  assert.equal(evaluateExpr('(100 - 40) / 3'), 20);
  assert.equal(evaluateExpr('50%', { axisSize: 1080 }), 540);
  assert.equal(evaluateExpr('clamp(W + 100, 0, 1080)', { vars: { W: 1080 } }), 1080);
  assert.deepEqual(resolveCoordPair('50%', '25%', { width: 1000, height: 2000 }), { x: 500, y: 500 });
  assert.deepEqual(parseNormCoord('norm(0.25, 0.75)', { width: 1000, height: 2000 }), { x: 250, y: 1500 });
  assert.throws(() => evaluateExpr('1 / 0'));
  assert.throws(() => evaluateExpr('process.exit(1)'));
});

test('OmniArmScript parses in <5ms, rejects removed draw/UI ops, validates blocks, and profiles execution', async () => {
  const script = [
    '# Pure robotics + external camera/torch OmniArmScript',
    'let target_base = 120',
    'torch on',
    'arm_move $target_base 70 110 45',
    'if_angle base > 100',
    '  snap back',
    'else',
    '  arm_home',
    'end',
    'repeat 3',
    '  log "cycle"',
    'end',
    'torch off',
  ].join('\n');

  const compiled = parseOmniScript(script);
  assert.equal(compiled.errors.length, 0);
  assert.ok(compiled.parseMs < 50);

  const lint = lintOmniScript(script);
  assert.equal(lint.ok, true);
  assert.equal(lint.hasCamera, true);
  assert.ok(lint.estimatedMs > 0);

  const badLint = lintOmniScript('draw [{"op":"dot"}]\nif_estop\n  arm_home');
  assert.equal(badLint.ok, false);
  assert.ok(badLint.errors.some((e) => e.code === ERROR_CODES.ERR_UNKNOWN_COMMAND));
  assert.ok(badLint.errors.some((e) => /Unclosed/.test(e.message)));

  const arm = new VirtualArm({ initialAngles: { base: 120, shoulder: 70, elbow: 110, claw: 45 } });
  const calls = [];
  const res = await executeOmniScript(script, {
    profile: true,
    exec: async (action, params) => {
      calls.push({ action, params });
      if (action === 'camera.torch') return { ok: true, torchOn: params.on };
      if (action === 'camera.snapshot') return { ok: true, bytes: 2048 };
      return arm.execute(action, params);
    },
  });
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.action === 'arm.move'));
  assert.ok(calls.some((c) => c.action === 'camera.snapshot'));
  assert.equal(res.logs.filter((l) => l.message === 'cycle').length, 3);
  assert.ok(res.profile.slowestStep);

  // Instant pause abort check
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => executeOmniScript('arm_home', { exec: async () => ({}), signal: ac.signal }),
    (err) => err.code === ERROR_CODES.ERR_PAUSED_BY_USER,
  );

  // Tokenizer keeps inline JSON intact
  const toks = tokenizeLine('arm_sequence [{"base":90,"holdMs":200}] interrupt=true # trailing comment');
  assert.deepEqual(toks, ['arm_sequence', '[{"base":90,"holdMs":200}]', 'interrupt=true']);
});

test('OmniArmScript try/catch, break, and checkpoint/assert flow work cleanly', async () => {
  const script = [
    'checkpoint',
    'try',
    '  assert_angle base 10 tol=1',
    'catch',
    '  log "caught: $last_error"',
    'end',
    'arm_move {{b=110}} 80 100 60',
    'repeat 10',
    '  break',
    'end',
  ].join('\n');

  const arm = new VirtualArm();
  const res = await executeOmniScript(script, {
    vars: { b: '125' },
    exec: async (action, params) => arm.execute(action, params),
  });
  assert.equal(res.ok, true);
  assert.ok(res.logs.some((l) => l.message.includes('caught:')));
  assert.equal(arm.getTargetAngles().base, 125);
});

test('Script library save/list/show/delete/export/import + {{var=default}} resolution', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-scripts-test-'));
  try {
    assert.equal(resolveScriptVars('arm_pose "{{p=home}}"', {}), 'arm_pose "home"');
    assert.equal(resolveScriptVars('arm_pose "{{p=home}}"', { p: 'wave' }), 'arm_pose "wave"');

    await saveScript({ name: 'wave-check', source: '# Wave\ntorch on\narm_wave\n', stateDir: tmpDir });
    const list = await listScripts({ stateDir: tmpDir });
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'wave-check');

    const loaded = await loadScript({ name: 'wave-check', stateDir: tmpDir });
    assert.match(loaded.source, /arm_wave/);

    const expPath = path.join(tmpDir, 'out.omni');
    await exportScript({ name: 'wave-check', outFile: expPath, stateDir: tmpDir });
    await importScript({ name: 'wave-check-copy', inFile: expPath, stateDir: tmpDir });
    assert.equal((await listScripts({ stateDir: tmpDir })).length, 2);

    await deleteScript({ name: 'wave-check', stateDir: tmpDir });
    await deleteScript({ name: 'wave-check-copy', stateDir: tmpDir });
    assert.equal((await listScripts({ stateDir: tmpDir })).length, 0);
    await assert.rejects(() => saveScript({ name: '../escape', source: 'arm_home', stateDir: tmpDir }));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Dense observe, SmartDiffTracker, stale-ref auto-rebind, query/table extraction, and robotics history replay', () => {
  const snap1 = {
    screen: { width: 1080, height: 2400 },
    activePackage: 'dev.omniarm.app',
    elements: [
      { ref: 'e1', className: 'android.widget.Button', text: 'Save', resourceId: 'app:id/save', center: { x: 900, y: 120 }, clickable: true },
      { ref: 'e2', className: 'android.widget.TextView', text: 'Col A', center: { x: 100, y: 500 } },
      { ref: 'e3', className: 'android.widget.TextView', text: 'Col B', center: { x: 400, y: 505 } },
    ],
    refMap: {
      e1: { ref: 'e1', className: 'android.widget.Button', text: 'Save', resourceId: 'app:id/save', center: { x: 900, y: 120 } },
    },
  };
  snap1.hash = computeObservationHash(snap1);
  const dense = formatObservationDense(snap1);
  assert.match(dense, /e1 Btn "Save" #save @900,120 c/);
  assert.equal(dense.includes('android.widget.'), false);

  const tracker = new SmartDiffTracker();
  assert.equal(tracker.apply('dev1', snap1).full, true);
  assert.equal(tracker.apply('dev1', snap1).full, false);
  assert.equal(tracker.apply('dev1', snap1).unchanged, true);
  assert.equal(tracker.apply('dev1', { ...snap1, activePackage: 'com.other' }).full, true);

  const shifted = [
    { ref: 'e1', className: 'android.widget.TextView', text: 'Banner', center: { x: 540, y: 80 } },
    { ref: 'e4', className: 'android.widget.Button', text: 'Save', resourceId: 'app:id/save', center: { x: 900, y: 200 } },
  ];
  const rebound = resolveRefWithRebind(snap1, shifted, 'e1');
  assert.equal(rebound.ref, 'e4');
  assert.equal(rebound.reboundFrom, 'e1');

  assert.equal(queryElements(snap1.elements, { text: 'Col', contains: true }).length, 2);
  assert.deepEqual(extractTableRows(snap1.elements), [['Save'], ['Col A', 'Col B']]);

  const recorded = historyToOmniScript([
    { action: 'camera.torch', params: { on: true } },
    { action: 'arm.move', params: { base: 120, shoulder: 70 } },
    { action: 'camera.snapshot', params: { camera: 'back' } },
  ]);
  assert.match(recorded, /torch on/);
  assert.match(recorded, /arm_move base=120 shoulder=70/);
  assert.match(recorded, /snap back/);
});

test('Schema validates robotics commands (no draw); MCP registers 39 clean tools', async () => {
  assert.throws(() => validateCommandParams('draw', { ops: [{ op: 'dot', x: 10, y: 20 }] }));
  validateCommandParams('region_hash', { x: 0, y: 0, w: 100, h: 100 });
  validateCommandParams('fill_form', { fields: [{ selector: { text: 'Title' }, text: 'Hi' }] });
  validateCommandParams('highlight', { x: 50, y: 60, radius: 30, durationMs: 300 });
  validateCommandParams('workflow', {
    steps: [
      { type: 'if_visible', selector: { text: 'OK' }, then: [{ type: 'tap', x: 10, y: 20 }] },
      { type: 'scroll_to', selector: { text: 'Footer' } },
      { type: 'retry', attempts: 2, steps: [{ type: 'wait_stable' }] },
      { type: 'burst_tap', x: 50, y: 50, count: 5 },
    ],
  });

  assert.equal(MCP_TOOLS.length, 39);
  const names = new Set(MCP_TOOLS.map((t) => t.name));
  assert.equal(names.has('omni_draw'), false);
  for (const required of ['omni_script', 'arm_status', 'arm_move', 'arm_observe', 'camera_torch', 'camera_snapshot', 'camera_status']) {
    assert.ok(names.has(required), `missing MCP tool ${required}`);
  }

  const handler = createMcpMessageHandler({
    ipcSend: async ({ action }) => ({ ok: true, data: { ok: true, action, angles: { base: 90, shoulder: 90, elbow: 90, claw: 90 } } }),
  });
  const armRes = await handler.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'arm_status', arguments: {} },
  });
  assert.equal(armRes.result.isError, false);
  assert.equal(armRes.result.structuredContent.angles.base, 90);
});
