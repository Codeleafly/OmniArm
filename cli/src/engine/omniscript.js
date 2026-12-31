/**
 * OmniArmScript: pure robotics + external camera/torch flat micro-DSL.
 *
 * Design guarantees:
 *  - Zero AST, zero recursion, zero eval()/Function(), zero external dependencies.
 *  - No phone-screen UI-automation or touch-drawing bloat (draw.js removed).
 *  - Parses via split('\n') + flat quote-aware tokenizer + pre-linked jump array (<5ms).
 *  - Exact 1-indexed line numbers on every parse/runtime error.
 *  - Checks abort/pause signal between every instruction.
 *  - Hard loop & step safety caps to prevent runaway robotic motion.
 */

import { ERROR_CODES, ProtocolError } from '../protocol/schema.js';
import { evaluateExpr } from './expr.js';
import { resolveScriptVars } from '../commands/scripts.js';

export const MAX_SCRIPT_LINES = 500;
export const MAX_EXECUTED_STEPS = 2000;
export const MAX_REPEAT_COUNT = 500;
export const MAX_WHILE_ITERS = 100;

const JOINT_NAMES = ['base', 'shoulder', 'elbow', 'claw'];

export const SCRIPT_COMMANDS = new Set([
  // Robot Arm motion & presets
  'arm_move',
  'arm_home',
  'arm_center_seq',
  'arm_sweep_test',
  'arm_wave',
  'arm_demo',
  'arm_grip',
  'arm_pose',
  'arm_sequence',
  'arm_interrupt',
  'arm_estop',
  'arm_resume',
  'arm_stop',
  'arm_led',
  'arm_speed',
  'arm_calibrate',
  'arm_status',
  // External Camera & Flashlight
  'torch',
  'snap',
  'observe_arm',
  // Synchronization & State
  'sleep',
  'wait_idle',
  'checkpoint',
  'assert_angle',
  'assert_estop',
  // Core scripting primitives
  'let',
  'var',
  'log',
  'if_angle',
  'if_estop',
  'if_moving',
  'if_torch',
  'else',
  'repeat',
  'while_moving',
  'until_idle',
  'try',
  'catch',
  'break',
  'end',
]);

/**
 * Quote-aware line tokenizer that preserves JSON objects/arrays and quoted strings.
 */
export function tokenizeLine(line) {
  const tokens = [];
  let i = 0;
  const len = line.length;

  while (i < len) {
    while (i < len && (line[i] === ' ' || line[i] === '\t' || line[i] === '\r')) i += 1;
    if (i >= len) break;
    if (line[i] === '#' || (line[i] === '/' && line[i + 1] === '/')) break;

    const ch = line[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let buf = '';
      while (i < len) {
        const c = line[i++];
        if (c === '\\' && i < len) {
          const next = line[i++];
          if (next === 'n') buf += '\n';
          else if (next === 't') buf += '\t';
          else if (next === 'r') buf += '\r';
          else buf += next;
          continue;
        }
        if (c === quote) break;
        buf += c;
      }
      tokens.push(buf);
      continue;
    }

    if (ch === '{' || ch === '[') {
      const start = i;
      const openCh = ch;
      const closeCh = ch === '{' ? '}' : ']';
      let depth = 0;
      let inStr = null;
      while (i < len) {
        const c = line[i++];
        if (inStr) {
          if (c === '\\' && i < len) { i += 1; continue; }
          if (c === inStr) inStr = null;
          continue;
        }
        if (c === '"' || c === "'") { inStr = c; continue; }
        if (c === openCh) depth += 1;
        else if (c === closeCh) {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      tokens.push(line.slice(start, i));
      continue;
    }

    const start = i;
    while (i < len && line[i] !== ' ' && line[i] !== '\t' && line[i] !== '\r') i += 1;
    tokens.push(line.slice(start, i));
  }
  return tokens;
}

function interpolateVars(str, vars) {
  if (typeof str !== 'string') return str;
  return str.replace(/\$([a-zA-Z_][a-zA-Z0-9_]*)/g, (m, key) => (
    Object.hasOwn(vars, key) ? String(vars[key]) : m
  ));
}

const RESERVED_VAR_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function parseKeyValTail(tokens) {
  const flags = Object.create(null);
  const positional = [];
  for (const tok of tokens) {
    const eq = tok.indexOf('=');
    if (eq > 0 && /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(tok.slice(0, eq)) && !tok.startsWith('http://') && !tok.startsWith('https://')) {
      const key = tok.slice(0, eq);
      if (!RESERVED_VAR_NAMES.has(key)) {
        flags[key] = tok.slice(eq + 1);
      }
    } else {
      positional.push(tok);
    }
  }
  return { positional, flags };
}

function parseJsonSafe(raw, lineNo, label) {
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `OmniArmScript line ${lineNo}: invalid JSON for ${label}: ${err.message}`);
  }
}

function parseBoolArg(raw, label, lineNo) {
  const v = String(raw ?? '').toLowerCase();
  if (v === 'on' || v === 'true' || v === '1') return true;
  if (v === 'off' || v === 'false' || v === '0') return false;
  throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `OmniArmScript line ${lineNo}: ${label} expects on|off (got "${raw}").`);
}

function estimateOpMs(op) {
  const { positional, flags } = parseKeyValTail(op.args);
  switch (op.cmd) {
    case 'sleep': return Math.max(0, Math.min(60_000, Number(positional[0] ?? 100) || 100));
    case 'wait_idle': return Math.min(Number(positional[0] ?? flags.timeout ?? 1500) || 1500, 3000);
    case 'arm_move': return 450;
    case 'arm_home': return 500;
    case 'arm_center_seq': return 2200;
    case 'arm_sweep_test': return 3200;
    case 'arm_wave': return 1400;
    case 'arm_demo': return 2400;
    case 'arm_grip': return 250;
    case 'arm_pose': return 450;
    case 'arm_sequence': return 1500;
    case 'arm_interrupt':
    case 'arm_estop':
    case 'arm_resume':
    case 'arm_stop':
    case 'arm_led':
    case 'arm_speed':
    case 'arm_calibrate':
    case 'arm_status':
    case 'torch': return 60;
    case 'snap': return 650;
    case 'observe_arm': return 700;
    default: return 10;
  }
}

function parseArmMoveArgs(positional, flags, vars, lineNo) {
  const params = {};
  if (positional.length > 0 && !JOINT_NAMES.some((j) => flags[j] !== undefined)) {
    if (positional.length > 4) {
      throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `OmniArmScript line ${lineNo}: arm_move accepts at most 4 positional angles (base shoulder elbow claw).`);
    }
    positional.forEach((raw, idx) => {
      const joint = JOINT_NAMES[idx];
      const interp = interpolateVars(raw, vars);
      const val = Math.round(evaluateExpr(interp, { vars }));
      if (!Number.isInteger(val) || val < 0 || val > 180) {
        throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `OmniArmScript line ${lineNo}: ${joint} angle must be 0..180 (got ${val}).`);
      }
      params[joint] = val;
    });
  } else {
    for (const j of JOINT_NAMES) {
      if (flags[j] !== undefined) {
        const val = Math.round(evaluateExpr(interpolateVars(flags[j], vars), { vars }));
        if (!Number.isInteger(val) || val < 0 || val > 180) {
          throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `OmniArmScript line ${lineNo}: ${j} angle must be 0..180 (got ${val}).`);
        }
        params[j] = val;
      }
    }
  }
  if (flags.speed !== undefined) params.speed = Math.round(Number(flags.speed));
  if (flags.interrupt === 'true' || flags.interrupt === '1') params.interrupt = true;
  if (!JOINT_NAMES.some((j) => params[j] !== undefined)) {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `OmniArmScript line ${lineNo}: arm_move requires at least one joint angle.`);
  }
  return params;
}

/**
 * Compiles flat OmniArmScript source into an executable opcode list + jump links.
 */
export function parseOmniScript(source, { vars = {} } = {}) {
  const t0 = performance.now();
  if (typeof source !== 'string') {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'OmniArmScript source must be a string.');
  }
  const substituted = resolveScriptVars(source, vars);
  const rawLines = substituted.replace(/\r\n/g, '\n').split('\n');
  if (rawLines.length > MAX_SCRIPT_LINES) {
    throw new ProtocolError(
      ERROR_CODES.ERR_INVALID_PAYLOAD,
      `OmniArmScript exceeds max ${MAX_SCRIPT_LINES} lines (got ${rawLines.length}).`,
    );
  }

  const ops = [];
  const blockStack = [];
  const warnings = [];
  const errors = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineNo = idx + 1;
    const trimmed = rawLines[idx].trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;

    const tokens = tokenizeLine(trimmed);
    if (tokens.length === 0) continue;

    const cmd = tokens[0].toLowerCase();
    const args = tokens.slice(1);
    if (!SCRIPT_COMMANDS.has(cmd)) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_UNKNOWN_COMMAND, message: `Unknown OmniArmScript command "${cmd}".` });
      continue;
    }

    const op = { index: ops.length, line: lineNo, cmd, args, raw: trimmed };

    if (cmd === 'if_angle' || cmd === 'if_estop' || cmd === 'if_moving' || cmd === 'if_torch') {
      if (cmd === 'if_angle' && args.length < 3) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'if_angle requires "<joint> <op> <value>".' });
      }
      blockStack.push({ type: cmd, startIndex: op.index, elseIndex: -1, line: lineNo });
    } else if (cmd === 'else') {
      const top = blockStack[blockStack.length - 1];
      if (!top || !top.type.startsWith('if_')) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: '"else" without matching if_* block.' });
      } else if (top.elseIndex !== -1) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'Duplicate "else" in the same if block.' });
      } else {
        top.elseIndex = op.index;
        ops[top.startIndex].elseIndex = op.index;
      }
    } else if (cmd === 'repeat') {
      const count = Number(args[0]);
      if (!Number.isInteger(count) || count < 1 || count > MAX_REPEAT_COUNT) {
        errors.push({
          line: lineNo,
          code: ERROR_CODES.ERR_INVALID_PAYLOAD,
          message: `repeat count must be integer 1..${MAX_REPEAT_COUNT} (got "${args[0]}").`,
        });
      }
      op.repeatCount = Math.max(1, Math.min(MAX_REPEAT_COUNT, Math.floor(count) || 1));
      blockStack.push({ type: 'repeat', startIndex: op.index, line: lineNo });
    } else if (cmd === 'while_moving' || cmd === 'until_idle') {
      const { flags } = parseKeyValTail(args);
      const maxIters = flags.max !== undefined ? Number(flags.max) : 40;
      if (!Number.isInteger(maxIters) || maxIters < 1 || maxIters > MAX_WHILE_ITERS) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: `${cmd} max= must be 1..${MAX_WHILE_ITERS}.` });
      }
      op.maxIters = Math.max(1, Math.min(MAX_WHILE_ITERS, Math.floor(maxIters) || 40));
      blockStack.push({ type: cmd, startIndex: op.index, line: lineNo });
    } else if (cmd === 'try') {
      blockStack.push({ type: 'try', startIndex: op.index, catchIndex: -1, line: lineNo });
    } else if (cmd === 'catch') {
      const top = blockStack[blockStack.length - 1];
      if (!top || top.type !== 'try') {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: '"catch" without matching "try".' });
      } else if (top.catchIndex !== -1) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'Duplicate "catch" in the same try block.' });
      } else {
        top.catchIndex = op.index;
        ops[top.startIndex].catchIndex = op.index;
      }
    } else if (cmd === 'break') {
      const hasLoop = blockStack.some((b) => b.type === 'repeat' || b.type === 'while_moving' || b.type === 'until_idle');
      if (!hasLoop) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: '"break" used outside repeat/while_moving/until_idle.' });
      }
    } else if (cmd === 'end') {
      const top = blockStack.pop();
      if (!top) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'Unexpected "end" without open block.' });
      } else {
        ops[top.startIndex].endIndex = op.index;
        if (top.elseIndex !== -1 && top.elseIndex !== undefined) ops[top.elseIndex].endIndex = op.index;
        if (top.catchIndex !== -1 && top.catchIndex !== undefined) ops[top.catchIndex].endIndex = op.index;
        op.blockType = top.type;
        op.startIndex = top.startIndex;
      }
    }

    // Static lint checks for robotics + camera commands
    if (cmd === 'arm_move' && args.length === 0) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'arm_move requires angles (e.g. arm_move 90 60 120 40 or base=90).' });
    }
    if (cmd === 'arm_grip' && args.length === 0) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'arm_grip requires open, close, or angle (0..180).' });
    }
    if (cmd === 'arm_pose' && args.length === 0) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'arm_pose requires a pose name (e.g. home, pick, drop, wave).' });
    }
    if (cmd === 'arm_speed' && (!args[0] || (!args[0].includes('$') && !['slow', 'normal', 'fast'].includes(args[0].toLowerCase())))) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'arm_speed requires slow, normal, or fast.' });
    }
    if ((cmd === 'torch' || cmd === 'arm_led') && (!args[0] || (!args[0].includes('$') && !['on', 'off', 'true', 'false', '1', '0'].includes(args[0].toLowerCase())))) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: `${cmd} requires on|off.` });
    }
    if (cmd === 'snap' && args[0] && !args[0].includes('=') && !args[0].includes('$') && !['back', 'front'].includes(args[0].toLowerCase())) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'snap camera must be "back" or "front".' });
    }
    if (cmd === 'arm_sequence' && args.length === 0) {
      errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'arm_sequence requires a JSON array of steps.' });
    }
    if (cmd === 'sleep') {
      const ms = Number(args[0]);
      if (Number.isFinite(ms) && ms > 5000) {
        warnings.push({ line: lineNo, message: `Long sleep (${ms}ms); prefer wait_idle for faster robotics scripts.` });
      }
    }
    if (cmd === 'let' || cmd === 'var') {
      if (args.length < 2) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: `${cmd} requires "<name> [=] <value>".` });
      } else if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(args[0]) || RESERVED_VAR_NAMES.has(args[0])) {
        errors.push({ line: lineNo, code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: `Invalid or reserved variable name "${args[0]}".` });
      }
    }

    ops.push(op);
  }

  for (const unclosed of blockStack) {
    errors.push({
      line: unclosed.line,
      code: ERROR_CODES.ERR_INVALID_PAYLOAD,
      message: `Unclosed "${unclosed.type}" block (missing "end").`,
    });
  }

  const unresolvedVars = [...substituted.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)].map((m) => m[1]);
  if (unresolvedVars.length > 0) {
    warnings.push({ line: 0, message: `Unresolved template var(s): ${[...new Set(unresolvedVars)].join(', ')}` });
  }

  const parseMs = Number((performance.now() - t0).toFixed(3));
  return { ops, lineCount: rawLines.length, opCount: ops.length, parseMs, warnings, errors };
}

/**
 * Dry-run / lint / cost estimator for OmniArmScript (never touches hardware).
 */
export function lintOmniScript(source, { vars = {} } = {}) {
  const compiled = parseOmniScript(source, { vars });
  let estimatedMs = 0;
  let multiplier = 1;
  const multStack = [];
  for (const op of compiled.ops) {
    if (op.cmd === 'repeat') {
      multStack.push(op.repeatCount || 1);
      multiplier *= op.repeatCount || 1;
      continue;
    }
    if (op.cmd === 'end' && op.blockType === 'repeat') {
      const m = multStack.pop() || 1;
      multiplier = Math.max(1, Math.round(multiplier / m));
      continue;
    }
    estimatedMs += estimateOpMs(op) * multiplier;
  }
  const hasCamera = compiled.ops.some((o) => o.cmd === 'torch' || o.cmd === 'snap' || o.cmd === 'observe_arm');
  return {
    ok: compiled.errors.length === 0,
    lineCount: compiled.lineCount,
    opCount: compiled.opCount,
    parseMs: compiled.parseMs,
    estimatedMs,
    estimatedSec: Number((estimatedMs / 1000).toFixed(2)),
    hasCamera,
    warnings: compiled.warnings,
    errors: compiled.errors,
    ops: compiled.ops.map((o) => ({ line: o.line, cmd: o.cmd, args: o.args })),
  };
}

function compareValues(lhs, op, rhs) {
  switch (op) {
    case '==': case '=': return lhs === rhs;
    case '!=': return lhs !== rhs;
    case '<': return lhs < rhs;
    case '<=': return lhs <= rhs;
    case '>': return lhs > rhs;
    case '>=': return lhs >= rhs;
    default:
      throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `Unsupported comparison operator "${op}".`);
  }
}

/**
 * Executes compiled OmniArmScript using an injected runtime adapter (`exec`).
 */
export async function executeOmniScript(source, {
  vars: initialVars = {},
  exec,
  profile = false,
  maxSteps = MAX_EXECUTED_STEPS,
  signal = null,
} = {}) {
  const compiled = parseOmniScript(source, { vars: initialVars });
  if (compiled.errors.length > 0) {
    const first = compiled.errors[0];
    throw new ProtocolError(
      first.code || ERROR_CODES.ERR_INVALID_PAYLOAD,
      `OmniArmScript line ${first.line}: ${first.message}`,
      { errors: compiled.errors },
    );
  }

  const totalStart = performance.now();
  const vars = { ...initialVars };
  let lastArmStatus = null;
  let lastCameraStatus = null;
  let checkpoint = null;
  const logs = [];
  const stepProfiles = [];
  const loopStack = [];
  const tryStack = [];
  let executedSteps = 0;
  let totalIpcMs = 0;

  const ensureNotAborted = () => {
    if (signal?.aborted) {
      throw new ProtocolError(ERROR_CODES.ERR_PAUSED_BY_USER, 'OmniArmScript aborted by pause/cancel signal.');
    }
  };

  const callExec = async (action, params = {}) => {
    const t0 = performance.now();
    const res = await exec(action, params);
    totalIpcMs += performance.now() - t0;
    if (res && typeof res === 'object') {
      if (res.angles) {
        lastArmStatus = res;
        for (const j of JOINT_NAMES) {
          if (Number.isFinite(res.angles[j])) vars[j] = res.angles[j];
        }
        vars.moving = Boolean(res.moving);
        vars.estop = Boolean(res.estop);
        if (res.ledOn !== undefined) vars.led = Boolean(res.ledOn);
      }
      if (res.torchOn !== undefined) {
        lastCameraStatus = { ...(lastCameraStatus || {}), torchOn: Boolean(res.torchOn) };
        vars.torch = Boolean(res.torchOn);
      }
    }
    return res;
  };

  const refreshArmStatus = async () => {
    const st = await callExec('arm.status', {});
    lastArmStatus = st || lastArmStatus;
    return lastArmStatus || {};
  };

  const evalCondition = async (op, positional) => {
    if (op.cmd === 'if_estop') {
      const st = await refreshArmStatus();
      return Boolean(st.estop);
    }
    if (op.cmd === 'if_moving') {
      const st = await refreshArmStatus();
      return Boolean(st.moving);
    }
    if (op.cmd === 'if_torch') {
      const st = await callExec('camera.status', {});
      return Boolean(st?.torchOn);
    }
    if (op.cmd === 'if_angle') {
      const st = await refreshArmStatus();
      const joint = String(positional[0] || '').toLowerCase();
      const cmp = positional[1];
      const rhs = evaluateExpr(interpolateVars(positional[2], vars), { vars });
      const lhs = Number(st?.angles?.[joint] ?? vars[joint] ?? 90);
      return compareValues(lhs, cmp, rhs);
    }
    return false;
  };

  let pc = 0;
  while (pc < compiled.ops.length) {
    ensureNotAborted();
    if (executedSteps >= maxSteps) {
      throw new ProtocolError(ERROR_CODES.ERR_TIMEOUT, `OmniArmScript exceeded safety cap of ${maxSteps} executed steps.`);
    }

    const op = compiled.ops[pc];
    const stepT0 = performance.now();
    const { positional, flags } = parseKeyValTail(op.args);
    executedSteps += 1;
    let jumped = false;

    try {
      switch (op.cmd) {
        case 'let':
        case 'var': {
          const name = positional[0];
          if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || RESERVED_VAR_NAMES.has(name)) {
            throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `Invalid or reserved variable name "${name}".`);
          }
          const valRaw = positional[1] === '=' ? positional.slice(2).join(' ') : positional.slice(1).join(' ');
          const interp = interpolateVars(valRaw, vars);
          let val = interp;
          if (/^[\d.+\-*/%()\sa-zA-Z_]+$/.test(interp) && /\d/.test(interp)) {
            try { val = evaluateExpr(interp, { vars }); } catch { val = interp; }
          }
          vars[name] = val;
          break;
        }
        case 'log': {
          logs.push({ line: op.line, message: interpolateVars(op.args.join(' '), vars) });
          break;
        }
        case 'sleep': {
          const ms = Math.max(0, Math.min(60_000, Math.round(evaluateExpr(interpolateVars(positional[0] ?? '100', vars), { vars }))));
          await callExec('sleep', { durationMs: ms });
          break;
        }
        case 'arm_status':
          await refreshArmStatus();
          break;
        case 'arm_move': {
          const params = parseArmMoveArgs(positional, flags, vars, op.line);
          await callExec('arm.move', params);
          break;
        }
        case 'arm_home':
          await callExec('arm.home', { ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        case 'arm_center_seq':
          await callExec('arm.center_seq', { ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        case 'arm_sweep_test':
          await callExec('arm.sweep_test', { ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        case 'arm_wave':
          await callExec('arm.wave', { ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        case 'arm_demo':
          await callExec('arm.demo', { ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        case 'arm_grip': {
          const raw = interpolateVars(positional[0] || flags.state || flags.angle || '', vars).toLowerCase();
          if (raw === 'open' || raw === 'close') {
            await callExec('arm.grip', { state: raw, ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          } else {
            const angle = Math.round(evaluateExpr(raw, { vars }));
            await callExec('arm.grip', { angle, ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          }
          break;
        }
        case 'arm_pose': {
          const name = interpolateVars(positional[0] || flags.name || '', vars);
          const action = flags.action || 'play';
          await callExec('arm.pose', { name, action, ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        }
        case 'arm_sequence': {
          const steps = parseJsonSafe(interpolateVars(positional[0] || '[]', vars), op.line, 'arm_sequence');
          await callExec('arm.sequence', { steps, ...(flags.interrupt === 'true' ? { interrupt: true } : {}) });
          break;
        }
        case 'arm_interrupt':
          await callExec('arm.interrupt', { ...(flags.reason ? { reason: interpolateVars(flags.reason, vars) } : {}) });
          break;
        case 'arm_stop':
          await callExec('arm.stop', {});
          break;
        case 'arm_estop':
          await callExec('arm.estop', { action: 'engage' });
          break;
        case 'arm_resume':
          await callExec('arm.estop', { action: 'clear' });
          break;
        case 'arm_led': {
          const on = parseBoolArg(interpolateVars(positional[0] || flags.on, vars), 'arm_led', op.line);
          await callExec('arm.led', { on });
          break;
        }
        case 'arm_speed': {
          const level = interpolateVars(positional[0] || flags.level || '', vars).toLowerCase();
          if (!['slow', 'normal', 'fast'].includes(level)) {
            throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `arm_speed expects slow|normal|fast (got "${level}").`);
          }
          await callExec('arm.speed', { level });
          break;
        }
        case 'arm_calibrate': {
          const joint = interpolateVars(positional[0] || flags.joint || '', vars).toLowerCase();
          await callExec('arm.calibrate', {
            joint,
            ...(flags.offset !== undefined ? { offset: Number(flags.offset) } : {}),
            ...(flags.min !== undefined ? { min: Number(flags.min) } : {}),
            ...(flags.max !== undefined ? { max: Number(flags.max) } : {}),
          });
          break;
        }
        case 'torch': {
          const on = parseBoolArg(interpolateVars(positional[0] || flags.on, vars), 'torch', op.line);
          await callExec('camera.torch', { on });
          break;
        }
        case 'snap': {
          const camera = positional[0] ? interpolateVars(positional[0], vars).toLowerCase() : (flags.camera || 'back');
          const snapRes = await callExec('camera.snapshot', {
            camera,
            ...(flags.maxWidth ? { maxWidth: Number(flags.maxWidth) } : {}),
            ...(flags.quality ? { quality: Number(flags.quality) } : {}),
            ...(flags.torch !== undefined ? { torch: flags.torch === 'true' || flags.torch === '1' || flags.torch === 'on' } : {}),
          });
          if (snapRes?.bytes !== undefined) vars.last_snap_bytes = snapRes.bytes;
          if (snapRes?.path) vars.last_snap_path = snapRes.path;
          break;
        }
        case 'observe_arm': {
          await refreshArmStatus();
          if (flags.snap === 'true' || flags.snap === '1' || positional[0]?.toLowerCase() === 'snap') {
            await callExec('camera.snapshot', { camera: flags.camera || 'back' });
          }
          break;
        }
        case 'wait_idle': {
          const maxMs = Math.max(50, Math.min(30_000, Number(positional[0] ?? flags.timeout ?? 5000) || 5000));
          const deadline = Date.now() + maxMs;
          while (Date.now() < deadline) {
            ensureNotAborted();
            const st = await refreshArmStatus();
            if (!st.moving && !(st.sequencePending > 0)) break;
            await callExec('sleep', { durationMs: 60 });
          }
          break;
        }
        case 'checkpoint': {
          const st = await refreshArmStatus();
          checkpoint = { angles: st.angles ? { ...st.angles } : null, estop: Boolean(st.estop), ts: Date.now() };
          vars.checkpoint_ts = checkpoint.ts;
          break;
        }
        case 'assert_angle': {
          const joint = String(positional[0] || flags.joint || '').toLowerCase();
          const expected = Math.round(evaluateExpr(interpolateVars(positional[1] ?? flags.expected, vars), { vars }));
          const tol = Math.max(0, Math.round(Number(flags.tol ?? flags.tolerance ?? 5)));
          const st = await refreshArmStatus();
          const actual = Number(st?.angles?.[joint]);
          if (!Number.isFinite(actual) || Math.abs(actual - expected) > tol) {
            throw new ProtocolError(
              ERROR_CODES.ERR_INVALID_PAYLOAD,
              `Assertion failed: ${joint} angle ${actual} != ${expected} (±${tol}).`,
            );
          }
          break;
        }
        case 'assert_estop': {
          const want = parseBoolArg(interpolateVars(positional[0] ?? 'true', vars), 'assert_estop', op.line);
          const st = await refreshArmStatus();
          if (Boolean(st.estop) !== want) {
            throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `Assertion failed: estop=${Boolean(st.estop)}, expected ${want}.`);
          }
          break;
        }
        case 'if_angle':
        case 'if_estop':
        case 'if_moving':
        case 'if_torch': {
          const cond = await evalCondition(op, positional);
          if (!cond) {
            pc = (op.elseIndex !== undefined && op.elseIndex !== -1) ? op.elseIndex + 1 : op.endIndex + 1;
            jumped = true;
          }
          break;
        }
        case 'else':
          pc = op.endIndex + 1;
          jumped = true;
          break;
        case 'repeat':
          loopStack.push({ type: 'repeat', startIndex: op.index, endIndex: op.endIndex, remaining: op.repeatCount - 1 });
          break;
        case 'while_moving':
        case 'until_idle': {
          const st = await refreshArmStatus();
          const shouldEnter = Boolean(st.moving || st.sequencePending > 0);
          if (!shouldEnter) {
            pc = op.endIndex + 1;
            jumped = true;
          } else {
            loopStack.push({ type: op.cmd, startIndex: op.index, endIndex: op.endIndex, remaining: op.maxIters - 1 });
          }
          break;
        }
        case 'try':
          tryStack.push({ catchIndex: op.catchIndex ?? -1, endIndex: op.endIndex });
          break;
        case 'catch':
          tryStack.pop();
          pc = op.endIndex + 1;
          jumped = true;
          break;
        case 'break': {
          const loop = loopStack.pop();
          if (loop) {
            pc = loop.endIndex + 1;
            jumped = true;
          }
          break;
        }
        case 'end': {
          if (op.blockType === 'repeat') {
            const top = loopStack[loopStack.length - 1];
            if (top && top.startIndex === op.startIndex && top.remaining > 0) {
              top.remaining -= 1;
              pc = top.startIndex + 1;
              jumped = true;
            } else {
              loopStack.pop();
            }
          } else if (op.blockType === 'while_moving' || op.blockType === 'until_idle') {
            const top = loopStack[loopStack.length - 1];
            if (top && top.startIndex === op.startIndex && top.remaining > 0) {
              const st = await refreshArmStatus();
              if (Boolean(st.moving || st.sequencePending > 0)) {
                top.remaining -= 1;
                pc = top.startIndex + 1;
                jumped = true;
              } else {
                loopStack.pop();
              }
            } else {
              loopStack.pop();
            }
          } else if (op.blockType === 'try') {
            tryStack.pop();
          }
          break;
        }
      }
    } catch (err) {
      if (err?.code === ERROR_CODES.ERR_PAUSED_BY_USER) throw err;
      const handler = tryStack.pop();
      if (handler && handler.catchIndex !== -1) {
        vars.last_error = err?.message || String(err);
        pc = handler.catchIndex + 1;
        jumped = true;
      } else {
        throw new ProtocolError(
          err?.code || ERROR_CODES.ERR_INTERNAL,
          `OmniArmScript line ${op.line} (${op.cmd}): ${err?.message || String(err)}`,
          { line: op.line, cmd: op.cmd, ...(err?.details ? { details: err.details } : {}) },
        );
      }
    }

    if (profile) {
      stepProfiles.push({
        line: op.line,
        cmd: op.cmd,
        ms: Number((performance.now() - stepT0).toFixed(2)),
      });
    }

    if (!jumped) pc += 1;
  }

  const totalMs = Number((performance.now() - totalStart).toFixed(2));
  const slowestStep = stepProfiles.length > 0
    ? stepProfiles.reduce((best, s) => (s.ms > best.ms ? s : best), stepProfiles[0])
    : null;

  return {
    ok: true,
    executedSteps,
    opCount: compiled.opCount,
    parseMs: compiled.parseMs,
    totalMs,
    ipcMs: Number(totalIpcMs.toFixed(2)),
    deviceMs: Number(totalIpcMs.toFixed(2)),
    overheadMs: Number(Math.max(0, totalMs - totalIpcMs).toFixed(2)),
    vars,
    logs,
    lastArmStatus,
    lastCameraStatus,
    checkpoint,
    ...(profile ? { profile: { steps: stepProfiles, slowestStep } } : {}),
  };
}

/**
 * Converts a recorded daemon action history list into clean OmniArmScript lines.
 */
export function historyToOmniScript(events = [], { title = 'Recorded OmniArmScript' } = {}) {
  const lines = [`# ${title}`];
  for (const ev of events) {
    const p = ev.params || {};
    switch (ev.action) {
      case 'arm.move': {
        const parts = JOINT_NAMES.filter((j) => p[j] !== undefined).map((j) => `${j}=${p[j]}`);
        if (parts.length > 0) lines.push(`arm_move ${parts.join(' ')}`);
        break;
      }
      case 'arm.home': lines.push('arm_home'); break;
      case 'arm.center_seq': lines.push('arm_center_seq'); break;
      case 'arm.sweep_test': lines.push('arm_sweep_test'); break;
      case 'arm.wave': lines.push('arm_wave'); break;
      case 'arm.demo': lines.push('arm_demo'); break;
      case 'arm.grip': lines.push(`arm_grip ${p.state || p.angle || 'open'}`); break;
      case 'arm.pose': lines.push(`arm_pose ${p.name || 'home'}`); break;
      case 'arm.interrupt': lines.push('arm_interrupt'); break;
      case 'arm.estop': lines.push(p.action === 'clear' ? 'arm_resume' : 'arm_estop'); break;
      case 'arm.led': lines.push(`arm_led ${p.on ? 'on' : 'off'}`); break;
      case 'arm.speed': lines.push(`arm_speed ${p.level || 'normal'}`); break;
      case 'camera.torch': lines.push(`torch ${p.on ? 'on' : 'off'}`); break;
      case 'camera.snapshot': lines.push(`snap ${p.camera || 'back'}`); break;
      default: break;
    }
  }
  return `${lines.join('\n')}\n`;
}
