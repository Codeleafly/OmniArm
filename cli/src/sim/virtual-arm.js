/**
 * OmniArm Virtual 4-DOF Robotic Arm Simulator (Pure Node.js, Zero Dependencies)
 *
 * Mirrors the exact ESP32-WROOM-32 firmware behavior (firmware/libraries/OmniArmCore/src/motion_engine.h)
 * so AI agents, MCP tools, and CLI commands can be tested on Termux before
 * physical hardware parts arrive.
 *
 * Locked Pin Mapping (for parity with ESP32):
 *   BASE:     GPIO 18 (D18)
 *   SHOULDER: GPIO 19 (D19)
 *   ELBOW:    GPIO 23 (D23)
 *   CLAW:     GPIO 25 (D25)
 */

export const JOINT_NAMES = Object.freeze(['base', 'shoulder', 'elbow', 'claw']);

export const DEFAULT_JOINT_PINS = Object.freeze({
  base: 18,
  shoulder: 19,
  elbow: 23,
  claw: 25,
});

export const DEFAULT_SOFT_LIMITS = Object.freeze({
  base: { min: 10, max: 170 },
  shoulder: { min: 20, max: 160 },
  elbow: { min: 20, max: 160 },
  claw: { min: 35, max: 135 },
});

export const MAX_SAVED_POSES = 32;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const DEFAULT_POSES = Object.freeze({
  home: Object.freeze({ base: 90, shoulder: 90, elbow: 90, claw: 90 }),
  pick: Object.freeze({ base: 45, shoulder: 130, elbow: 115, claw: 40 }),
  drop: Object.freeze({ base: 135, shoulder: 120, elbow: 105, claw: 120 }),
  wave: Object.freeze({ base: 90, shoulder: 60, elbow: 120, claw: 100 }),
});

export const CLAW_OPEN_ANGLE = 40;
export const CLAW_CLOSE_ANGLE = 120;

export function clampAngle(angle, min = 0, max = 180) {
  const n = Math.round(Number(angle));
  if (!Number.isFinite(n)) return 90;
  return Math.max(min, Math.min(max, n));
}

export class VirtualArm {
  constructor({
    limits = DEFAULT_SOFT_LIMITS,
    poses = DEFAULT_POSES,
    initialAngles = { base: 90, shoulder: 90, elbow: 90, claw: 90 },
  } = {}) {
    this.pins = { ...DEFAULT_JOINT_PINS };
    this.limits = {
      base: { ...limits.base },
      shoulder: { ...limits.shoulder },
      elbow: { ...limits.elbow },
      claw: { ...limits.claw },
    };
    this.offsets = { base: 0, shoulder: 0, elbow: 0, claw: 0 };
    this.poses = Object.fromEntries(
      Object.entries(poses).map(([k, v]) => [k, { ...v }]),
    );

    this.current = { ...initialAngles };
    this.target = { ...initialAngles };
    this.speedLevel = 'normal';
    this.stepDeg = 2;
    this.stepDelayMs = 15;
    this.ledOn = false;
    this.paused = false;
    this.estop = false;

    this.taskEpoch = 0;
    this.activeTask = null;
    this.sequenceQueue = [];
    this.holdRemainingMs = 0;
    this.lastInterruptedTask = null;
    this.interruptCount = 0;
    this.uptimeMs = 0;
  }

  getAngles() {
    return { ...this.current };
  }

  getTargetAngles() {
    return { ...this.target };
  }

  isMoving() {
    return JOINT_NAMES.some((j) => this.current[j] !== this.target[j]);
  }

  getStatus() {
    return {
      ok: true,
      platform: 'sim',
      pins: { ...this.pins },
      angles: this.getAngles(),
      target: this.getTargetAngles(),
      limits: Object.fromEntries(
        JOINT_NAMES.map((j) => [j, { ...this.limits[j] }]),
      ),
      offsets: { ...this.offsets },
      moving: this.isMoving(),
      sequencePending: this.sequenceQueue.length,
      activeTask: this.activeTask ? { ...this.activeTask } : null,
      paused: this.paused,
      estop: this.estop,
      ledOn: this.ledOn,
      speedLevel: this.speedLevel,
      taskEpoch: this.taskEpoch,
      interruptCount: this.interruptCount,
      lastInterruptedTask: this.lastInterruptedTask
        ? { ...this.lastInterruptedTask }
        : null,
      uptimeMs: this.uptimeMs,
    };
  }

  _clampJoint(joint, angle) {
    const { min, max } = this.limits[joint];
    return clampAngle(angle + this.offsets[joint], min, max);
  }

  _cancelActiveTask(reason = 'interrupted') {
    const hadWork = Boolean(this.activeTask) || this.isMoving() || this.sequenceQueue.length > 0;
    if (hadWork) {
      this.lastInterruptedTask = {
        ...(this.activeTask || { command: 'move' }),
        interruptedAtAngles: this.getAngles(),
        remainingSequenceSteps: this.sequenceQueue.length,
        reason,
        epoch: this.taskEpoch,
      };
      this.interruptCount += 1;
    }
    this.taskEpoch += 1;
    this.target = this.getAngles();
    this.sequenceQueue = [];
    this.holdRemainingMs = 0;
    this.activeTask = null;
    return hadWork;
  }

  /**
   * Advance the non-blocking motion engine by elapsed milliseconds (mirrors ESP32 millis() loop).
   */
  tick(dtMs = this.stepDelayMs) {
    const elapsed = Math.max(0, Number(dtMs) || 0);
    this.uptimeMs += elapsed;

    if (this.estop || this.paused) return this.getStatus();

    const steps = Math.max(1, Math.floor(elapsed / Math.max(1, this.stepDelayMs)));
    for (let s = 0; s < steps; s += 1) {
      if (this.isMoving()) {
        for (const j of JOINT_NAMES) {
          const diff = this.target[j] - this.current[j];
          if (diff === 0) continue;
          const delta = Math.sign(diff) * Math.min(Math.abs(diff), this.stepDeg);
          this.current[j] += delta;
        }
        continue;
      }

      if (this.holdRemainingMs > 0) {
        this.holdRemainingMs = Math.max(0, this.holdRemainingMs - this.stepDelayMs);
        continue;
      }

      if (this.sequenceQueue.length > 0) {
        const next = this.sequenceQueue.shift();
        this._applyMoveTarget(next);
        this.holdRemainingMs = next.holdMs ?? 0;
        if (this.activeTask) {
          this.activeTask.stepIndex = (this.activeTask.stepIndex ?? 0) + 1;
        }
      } else {
        this.activeTask = null;
        break;
      }
    }

    return this.getStatus();
  }

  _applyMoveTarget(params) {
    for (const j of JOINT_NAMES) {
      if (params[j] !== undefined) {
        this.target[j] = this._clampJoint(j, params[j]);
      }
    }
    if (params.speed !== undefined) {
      this.stepDeg = Math.max(1, Math.min(6, Math.round((params.speed / 100) * 5) + 1));
    }
    if (params.stepDelayMs !== undefined) {
      this.stepDelayMs = Math.max(5, Math.min(100, params.stepDelayMs));
    }
  }

  execute(command, params = {}) {
    if (command === 'arm.status') {
      return this.getStatus();
    }

    if (command === 'arm.pinmap') {
      return {
        ok: true,
        platform: 'sim',
        board: 'ESP32-WROOM-32 (38-Pin Virtual)',
        servos: 'TowerPro SG92R 180 deg',
        pins: { ...this.pins, led: 2 },
        sides: {
          base: 'Right (D18)',
          shoulder: 'Right (D19)',
          elbow: 'Right (D23)',
          claw: 'Left (D25)',
          led: 'Onboard (D2)',
        },
      };
    }

    if (command === 'arm.estop') {
      const action = params.action || 'engage';
      if (action === 'engage') {
        this._cancelActiveTask('estop');
        this.estop = true;
        return { ...this.getStatus(), action: 'engage' };
      }
      this.estop = false;
      return { ...this.getStatus(), action: 'clear' };
    }

    if (command === 'arm.stop') {
      const interrupted = this._cancelActiveTask('stop');
      return { ...this.getStatus(), interrupted };
    }

    if (command === 'arm.interrupt') {
      const reason = params.reason || 'user_interrupt';
      const interrupted = this._cancelActiveTask(reason);
      if (params.nextCommand) {
        if (this.estop) {
          return {
            ok: false,
            error: 'ERR_PAUSED_BY_USER',
            message: 'E-STOP is engaged; clear E-STOP before running nextCommand.',
            interrupted,
            status: this.getStatus(),
          };
        }
        const nextResult = this.execute(params.nextCommand.command, params.nextCommand.params || {});
        return {
          ...nextResult,
          interrupted,
          interruptedTask: this.lastInterruptedTask,
          replacedWith: params.nextCommand.command,
        };
      }
      return {
        ...this.getStatus(),
        interrupted,
        interruptedTask: this.lastInterruptedTask,
      };
    }

    if (this.estop) {
      return {
        ok: false,
        error: 'ERR_PAUSED_BY_USER',
        message: 'Arm is locked by E-STOP. Clear E-STOP first.',
        status: this.getStatus(),
      };
    }

    if (params.interrupt) {
      this._cancelActiveTask(`preempted_by_${command}`);
    }

    switch (command) {
      case 'arm.home': {
        this.sequenceQueue = [];
        this.holdRemainingMs = 0;
        this._applyMoveTarget({ base: 90, shoulder: 90, elbow: 90, claw: 90 });
        this.activeTask = { command, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.center_seq': {
        // Sequential 1-by-1 90 deg calibration: avoids simultaneous 4-servo peak current dip
        const seq = [
          { base: 90, holdMs: 500 },
          { shoulder: 90, holdMs: 500 },
          { elbow: 90, holdMs: 500 },
          { claw: 90, holdMs: 500 },
        ];
        this.sequenceQueue = seq.slice(1);
        this.holdRemainingMs = seq[0].holdMs;
        this._applyMoveTarget(seq[0]);
        this.activeTask = { command, totalSteps: seq.length, stepIndex: 0, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.sweep_test': {
        // Safe per-joint nudge test to verify D18/D19/D23/D25 wiring matches physical motors
        const seq = [
          { base: 110, holdMs: 250 }, { base: 70, holdMs: 250 }, { base: 90, holdMs: 250 },
          { shoulder: 105, holdMs: 250 }, { shoulder: 75, holdMs: 250 }, { shoulder: 90, holdMs: 250 },
          { elbow: 110, holdMs: 250 }, { elbow: 70, holdMs: 250 }, { elbow: 90, holdMs: 250 },
          { claw: 50, holdMs: 250 }, { claw: 115, holdMs: 250 }, { claw: 90, holdMs: 250 },
        ];
        this.sequenceQueue = seq.slice(1);
        this.holdRemainingMs = seq[0].holdMs;
        this._applyMoveTarget(seq[0]);
        this.activeTask = { command, totalSteps: seq.length, stepIndex: 0, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.wave': {
        const seq = [
          { base: 90, shoulder: 60, elbow: 120, claw: 45, holdMs: 200 },
          { base: 115, shoulder: 60, elbow: 105, claw: 110, holdMs: 200 },
          { base: 65, shoulder: 60, elbow: 125, claw: 45, holdMs: 200 },
          { base: 115, shoulder: 60, elbow: 105, claw: 110, holdMs: 200 },
          { base: 90, shoulder: 90, elbow: 90, claw: 90, holdMs: 200 },
        ];
        this.sequenceQueue = seq.slice(1);
        this.holdRemainingMs = seq[0].holdMs;
        this._applyMoveTarget(seq[0]);
        this.activeTask = { command, totalSteps: seq.length, stepIndex: 0, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.demo': {
        const seq = [
          { base: 90, shoulder: 90, elbow: 90, claw: 40, holdMs: 250 },
          { base: 45, shoulder: 130, elbow: 115, claw: 40, holdMs: 300 },
          { claw: 120, holdMs: 300 },
          { shoulder: 75, elbow: 90, holdMs: 250 },
          { base: 135, shoulder: 120, elbow: 105, holdMs: 300 },
          { claw: 40, holdMs: 300 },
          { base: 90, shoulder: 90, elbow: 90, claw: 90, holdMs: 250 },
        ];
        this.sequenceQueue = seq.slice(1);
        this.holdRemainingMs = seq[0].holdMs;
        this._applyMoveTarget(seq[0]);
        this.activeTask = { command, totalSteps: seq.length, stepIndex: 0, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.speed': {
        const level = params.level || 'normal';
        if (level === 'slow') {
          this.speedLevel = 'slow';
          this.stepDeg = 1;
          this.stepDelayMs = 25;
        } else if (level === 'fast') {
          this.speedLevel = 'fast';
          this.stepDeg = 4;
          this.stepDelayMs = 10;
        } else if (level === 'normal') {
          this.speedLevel = 'normal';
          this.stepDeg = 2;
          this.stepDelayMs = 15;
        } else {
          return { ok: false, error: 'ERR_INVALID_PAYLOAD', message: 'Speed level must be slow, normal, or fast.' };
        }
        return this.getStatus();
      }
      case 'arm.move': {
        this.sequenceQueue = [];
        this.holdRemainingMs = 0;
        this._applyMoveTarget(params);
        this.activeTask = { command, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.grip': {
        const angle =
          params.state === 'open'
            ? CLAW_OPEN_ANGLE
            : params.state === 'close'
              ? CLAW_CLOSE_ANGLE
              : params.angle;
        this._applyMoveTarget({ claw: angle });
        this.activeTask = { command, state: params.state || 'angle', epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.pose': {
        if (typeof params.name !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(params.name) || RESERVED_KEYS.has(params.name)) {
          return { ok: false, error: 'ERR_INVALID_PAYLOAD', message: 'Invalid or reserved pose name.' };
        }
        if (params.action === 'save') {
          if (!Object.hasOwn(this.poses, params.name) && Object.keys(this.poses).length >= MAX_SAVED_POSES) {
            return { ok: false, error: 'ERR_INVALID_PAYLOAD', message: `Max saved poses (${MAX_SAVED_POSES}) reached.` };
          }
          this.poses[params.name] = params.angles ? { ...this.current, ...params.angles } : this.getAngles();
          return { ...this.getStatus(), savedPose: params.name, pose: { ...this.poses[params.name] } };
        }
        if (!Object.hasOwn(this.poses, params.name)) {
          return { ok: false, error: 'ERR_TARGET_NOT_FOUND', message: `Unknown pose "${params.name}".` };
        }
        const pose = this.poses[params.name];
        this.sequenceQueue = [];
        this.holdRemainingMs = 0;
        this._applyMoveTarget(pose);
        this.activeTask = { command, poseName: params.name, epoch: this.taskEpoch };
        return this.getStatus();
      }
      case 'arm.sequence': {
        this.sequenceQueue = params.steps.map((s) => ({ ...s }));
        this.holdRemainingMs = 0;
        const first = this.sequenceQueue.shift();
        this._applyMoveTarget(first);
        this.holdRemainingMs = first.holdMs ?? 0;
        this.activeTask = {
          command,
          totalSteps: params.steps.length,
          stepIndex: 0,
          epoch: this.taskEpoch,
        };
        return this.getStatus();
      }
      case 'arm.calibrate': {
        const { joint, offset, min, max } = params;
        if (joint) {
          if (offset !== undefined) this.offsets[joint] = offset;
          if (min !== undefined) this.limits[joint].min = min;
          if (max !== undefined) this.limits[joint].max = max;
        }
        return this.getStatus();
      }
      case 'arm.led': {
        this.ledOn = Boolean(params.on);
        return this.getStatus();
      }
      default:
        return { ok: false, error: 'ERR_UNKNOWN_COMMAND', message: `Unsupported arm command "${command}".` };
    }
  }
}
