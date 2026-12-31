import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEVICE_COMMANDS,
  SUPPORTED_PLATFORMS,
  validateCommandParams,
} from '../src/protocol/schema.js';
import { VirtualArm } from '../src/sim/virtual-arm.js';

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
