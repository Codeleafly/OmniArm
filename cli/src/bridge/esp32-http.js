import { ERROR_CODES, ProtocolError, validateCommandParams } from '../protocol/schema.js';

const BUILTIN_POSES = Object.freeze({
  home: { base: 90, shoulder: 90, elbow: 90, claw: 90 },
  pick: { base: 45, shoulder: 130, elbow: 115, claw: 40 },
  drop: { base: 135, shoulder: 120, elbow: 105, claw: 120 },
  wave: { base: 90, shoulder: 60, elbow: 120, claw: 100 },
});

const CLAW_ANGLES = Object.freeze({ open: 40, close: 120 });

export const ESP32_CAPABILITIES = Object.freeze([
  'arm.status',
  'arm.pinmap',
  'arm.move',
  'arm.home',
  'arm.center_seq',
  'arm.sweep_test',
  'arm.wave',
  'arm.demo',
  'arm.grip',
  'arm.pose',
  'arm.interrupt',
  'arm.estop',
  'arm.stop',
  'arm.led',
  'arm.speed',
  'arm.calibrate',
]);

function normalizeBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'ESP32 URL is required (e.g. http://192.168.4.1).');
  }
  if (/[\r\n\s]/.test(rawUrl.trim())) {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'ESP32 URL must not contain whitespace or control chars.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, `Invalid ESP32 URL: "${rawUrl}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'ESP32 URL must use http:// or https://.');
  }
  return parsed.origin;
}

function appendAngleParams(sp, params = {}) {
  for (const joint of ['base', 'shoulder', 'elbow', 'claw']) {
    if (params[joint] !== undefined) {
      sp.set(joint, String(params[joint]));
    }
  }
}

/**
 * Lightweight zero-dependency HTTP bridge adapter connecting `omniarm serve`,
 * `omniarm-mcp`, and CLI commands directly to a physical ESP32-WROOM-32
 * running `04_omniarm_controller.ino` (keeping ESP32 firmware under 2 MB with
 * no WebSocket library bloat).
 */
export class Esp32HttpBridge {
  constructor({
    baseUrl = 'http://192.168.4.1',
    token = '',
    deviceId = 'esp32-http-bridge',
    deviceName = 'OmniArm ESP32 (HTTP Bridge)',
    timeoutMs = 5000,
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = typeof token === 'string' ? token.trim() : '';
    this.deviceId = deviceId;
    this.deviceName = deviceName;
    this.timeoutMs = Math.max(250, Number(timeoutMs) || 5000);
    this.fetchImpl = fetchImpl;
    this.connectedAt = new Date().toISOString();
    this.lastStatus = null;
    this.lastLatencyMs = null;
  }

  formatDeviceInfo() {
    return {
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      platform: 'esp32',
      sdkInt: null,
      osVersion: 'esp32-http',
      appVersion: '0.0.1-alpha',
      transport: 'http-bridge',
      endpoint: this.baseUrl,
      capabilities: [...ESP32_CAPABILITIES],
      connectedAt: this.connectedAt,
      latencyMs: this.lastLatencyMs,
      status: this.lastStatus,
    };
  }

  async request(method, pathname, query = {}, { timeoutMs = this.timeoutMs } = {}) {
    const url = new URL(pathname, this.baseUrl);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }

    const headers = { 'X-OmniArm-Client': 'omniarm-cli-bridge' };
    if (this.token) {
      headers['X-OmniArm-Token'] = this.token;
    }

    const started = Date.now();
    let res;
    try {
      res = await this.fetchImpl(url.toString(), {
        method,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return {
        ok: false,
        error: {
          code: ERROR_CODES.ERR_DEVICE_OFFLINE,
          message: `ESP32 unreachable at ${this.baseUrl}: ${err?.message || String(err)}`,
        },
      };
    }

    this.lastLatencyMs = Math.max(1, Date.now() - started);

    let body = null;
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = { raw: text };
      }
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        error: {
          code: body?.error || ERROR_CODES.ERR_AUTH_FAILED,
          message: body?.message || `ESP32 authentication failed (HTTP ${res.status}). Check X-OmniArm-Token.`,
        },
      };
    }

    if (res.status === 409) {
      return {
        ok: false,
        status: res.status,
        error: {
          code: body?.error || 'ERR_ESTOP_ACTIVE',
          message: body?.message || 'E-STOP is active or motion queue is full.',
        },
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: {
          code: body?.error || ERROR_CODES.ERR_INTERNAL,
          message: body?.message || `ESP32 returned HTTP ${res.status}.`,
        },
      };
    }

    if (body && body.platform === 'esp32') {
      this.lastStatus = body;
    }

    return { ok: true, status: res.status, data: body ?? { ok: true } };
  }

  async getPinmap(options) {
    return this.request('GET', '/api/pinmap', {}, options);
  }

  async setSpeed(level, options) {
    if (!['slow', 'normal', 'fast'].includes(level)) {
      return {
        ok: false,
        error: { code: ERROR_CODES.ERR_INVALID_PAYLOAD, message: 'Speed level must be slow, normal, or fast.' },
      };
    }
    return this.request('POST', '/api/speed', { level }, options);
  }

  async runDemo(options) {
    return this.request('POST', '/api/demo', {}, options);
  }

  async execute(command, params = {}, options = {}) {
    if (command === 'arm.speed') {
      return this.setSpeed(params.level, options);
    }
    if (command === 'arm.demo') {
      return this.runDemo(options);
    }
    if (command === 'arm.pinmap') {
      return this.getPinmap(options);
    }

    validateCommandParams(command, params);

    switch (command) {
      case 'arm.status':
        return this.request('GET', '/api/status', {}, options);

      case 'arm.move': {
        const sp = new URLSearchParams();
        appendAngleParams(sp, params);
        if (params.interrupt) sp.set('interrupt', '1');
        return this.request('POST', '/api/move', Object.fromEntries(sp.entries()), options);
      }

      case 'arm.home':
        return this.request('POST', '/api/home', {}, options);

      case 'arm.center_seq':
        return this.request('POST', '/api/center-seq', {}, options);

      case 'arm.sweep_test':
        return this.request('POST', '/api/sweep-test', {}, options);

      case 'arm.wave':
        return this.request('POST', '/api/wave', {}, options);

      case 'arm.grip':
        if (params.state === 'open' || params.state === 'close') {
          return this.request('POST', '/api/grip', { state: params.state }, options);
        }
        return this.request('POST', '/api/move', { claw: params.angle, interrupt: params.interrupt ? '1' : undefined }, options);

      case 'arm.led':
        return this.request('POST', '/api/led', { on: params.on ? '1' : '0' }, options);

      case 'arm.estop':
        return this.request('POST', '/api/estop', { action: params.action || 'engage' }, options);

      case 'arm.stop':
        return this.request('POST', '/api/interrupt', {}, options);

      case 'arm.interrupt': {
        const next = params.nextCommand;
        if (!next) {
          return this.request('POST', '/api/interrupt', {}, options);
        }
        const nCmd = next.command;
        const nParams = next.params || {};
        if (nCmd === 'arm.home') {
          return this.request('POST', '/api/interrupt', { base: 90, shoulder: 90, elbow: 90, claw: 90 }, options);
        }
        if (nCmd === 'arm.move') {
          const sp = new URLSearchParams();
          appendAngleParams(sp, nParams);
          return this.request('POST', '/api/interrupt', Object.fromEntries(sp.entries()), options);
        }
        if (nCmd === 'arm.grip') {
          const angle = nParams.state ? CLAW_ANGLES[nParams.state] : nParams.angle;
          return this.request('POST', '/api/interrupt', { claw: angle }, options);
        }
        // Fallback: interrupt first, then execute replacement command
        const stopRes = await this.request('POST', '/api/interrupt', {}, options);
        if (!stopRes.ok) return stopRes;
        return this.execute(nCmd, nParams, options);
      }

      case 'arm.calibrate':
        return this.request('POST', '/api/calibrate', {
          joint: params.joint,
          offset: params.offset,
          min: params.min,
          max: params.max,
        }, options);

      case 'arm.pose': {
        if (params.name === 'wave' && (!params.action || params.action === 'play')) {
          return this.request('POST', '/api/wave', {}, options);
        }
        if (params.angles && typeof params.angles === 'object') {
          const sp = new URLSearchParams();
          appendAngleParams(sp, params.angles);
          if (params.interrupt) sp.set('interrupt', '1');
          return this.request('POST', '/api/move', Object.fromEntries(sp.entries()), options);
        }
        const preset = BUILTIN_POSES[params.name];
        if (preset) {
          return this.request('POST', '/api/move', { ...preset, interrupt: params.interrupt ? '1' : undefined }, options);
        }
        return {
          ok: false,
          error: {
            code: ERROR_CODES.ERR_UNSUPPORTED,
            message: `ESP32 HTTP bridge does not store custom pose "${params.name}". Pass angles or use home|pick|drop|wave.`,
          },
        };
      }

      default:
        return {
          ok: false,
          error: {
            code: ERROR_CODES.ERR_UNSUPPORTED,
            message: `Command "${command}" is not supported directly by the ESP32 HTTP bridge.`,
          },
        };
    }
  }
}
