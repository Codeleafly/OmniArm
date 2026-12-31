import { Esp32HttpBridge } from '../bridge/esp32-http.js';
import { ERROR_CODES, ProtocolError } from '../protocol/schema.js';
import { parseCommandArgs, parseIntOpt, parseTimeoutMs, printResult } from './helpers.js';

export const ESP32_HELP = `Usage: omniarm esp32 <subcommand> [options]

Send commands directly to a physical ESP32-WROOM-32 over HTTP (POST mutations + X-OmniArm-Token).

Subcommands:
  status                 GET  /api/status
  pinmap                 GET  /api/pinmap
  move                   POST /api/move (--base --shoulder --elbow --claw [--interrupt])
  home                   POST /api/home
  center-seq             POST /api/center-seq (safe 1-by-1 90 deg calibration)
  sweep-test             POST /api/sweep-test (per-joint wiring verification)
  wave                   POST /api/wave
  demo                   POST /api/demo (pick & drop)
  grip <open|close>      POST /api/grip
  led <on|off>           POST /api/led
  speed <slow|normal|fast> POST /api/speed
  interrupt              POST /api/interrupt (optional --base/--shoulder/--elbow/--claw)
  estop [engage|clear]   POST /api/estop
  calibrate              POST /api/calibrate --joint <name> [--offset N] [--min N] [--max N]

Options:
  --url <http://...>     ESP32 base URL (default: http://192.168.4.1)
  --token <secret>       Optional X-OmniArm-Token (or env OMNIARM_API_TOKEN)
  --timeout <ms>         Request timeout (default: 5000)
  --json                 Structured JSON output
  -h, --help             Show this help message
`;

export async function runEsp32Command(args) {
  const { values, positionals } = parseCommandArgs(args, {
    url: { type: 'string', default: process.env.OMNIARM_ESP32_URL || 'http://192.168.4.1' },
    token: { type: 'string', default: process.env.OMNIARM_API_TOKEN || '' },
    base: { type: 'string' },
    shoulder: { type: 'string' },
    elbow: { type: 'string' },
    claw: { type: 'string' },
    interrupt: { type: 'boolean', default: false },
    joint: { type: 'string' },
    offset: { type: 'string' },
    min: { type: 'string' },
    max: { type: 'string' },
  }, true);

  if (values.help || positionals.length === 0) {
    process.stdout.write(ESP32_HELP);
    return;
  }

  const sub = positionals[0];
  const arg1 = positionals[1];
  const timeoutMs = parseTimeoutMs(values.timeout, 5000);
  const bridge = new Esp32HttpBridge({
    baseUrl: values.url,
    token: values.token,
    timeoutMs,
  });

  const collectAngles = () => {
    const out = {};
    for (const j of ['base', 'shoulder', 'elbow', 'claw']) {
      if (values[j] !== undefined) {
        out[j] = parseIntOpt(values[j], j, { min: 0, max: 180, required: true });
      }
    }
    return out;
  };

  let res;
  switch (sub) {
    case 'status':
      res = await bridge.execute('arm.status');
      break;
    case 'pinmap':
      res = await bridge.execute('arm.pinmap');
      break;
    case 'move': {
      const angles = collectAngles();
      res = await bridge.execute('arm.move', { ...angles, ...(values.interrupt ? { interrupt: true } : {}) });
      break;
    }
    case 'home':
      res = await bridge.execute('arm.home');
      break;
    case 'center-seq':
      res = await bridge.execute('arm.center_seq');
      break;
    case 'sweep-test':
      res = await bridge.execute('arm.sweep_test');
      break;
    case 'wave':
      res = await bridge.execute('arm.wave');
      break;
    case 'demo':
      res = await bridge.execute('arm.demo');
      break;
    case 'grip':
      res = await bridge.execute('arm.grip', { state: arg1 || 'open' });
      break;
    case 'led':
      if (arg1 !== 'on' && arg1 !== 'off' && arg1 !== '1' && arg1 !== '0') {
        throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm esp32 led <on|off>');
      }
      res = await bridge.execute('arm.led', { on: arg1 === 'on' || arg1 === '1' });
      break;
    case 'speed':
      res = await bridge.execute('arm.speed', { level: arg1 || 'normal' });
      break;
    case 'interrupt': {
      const angles = collectAngles();
      if (Object.keys(angles).length > 0) {
        res = await bridge.execute('arm.interrupt', { nextCommand: { command: 'arm.move', params: angles } });
      } else {
        res = await bridge.execute('arm.interrupt', {});
      }
      break;
    }
    case 'estop':
      res = await bridge.execute('arm.estop', { action: arg1 || 'engage' });
      break;
    case 'calibrate':
      if (!values.joint) {
        throw new ProtocolError(ERROR_CODES.ERR_INVALID_PAYLOAD, 'Usage: omniarm esp32 calibrate --joint <base|shoulder|elbow|claw> [--offset N] [--min N] [--max N]');
      }
      res = await bridge.execute('arm.calibrate', {
        joint: values.joint,
        ...(values.offset !== undefined ? { offset: parseIntOpt(values.offset, 'offset', { min: -45, max: 45, required: true }) } : {}),
        ...(values.min !== undefined ? { min: parseIntOpt(values.min, 'min', { min: 0, max: 180, required: true }) } : {}),
        ...(values.max !== undefined ? { max: parseIntOpt(values.max, 'max', { min: 0, max: 180, required: true }) } : {}),
      });
      break;
    default:
      throw new ProtocolError(ERROR_CODES.ERR_UNKNOWN_COMMAND, `Unknown esp32 subcommand "${sub}".`);
  }

  if (!res.ok) {
    throw new ProtocolError(res.error?.code || ERROR_CODES.ERR_INTERNAL, res.error?.message || 'ESP32 request failed.');
  }

  const d = res.data || {};
  const lines = d.angles
    ? [
        `ESP32 ${d.mode || ''} @ ${d.ip || values.url} | B${d.angles.base}° S${d.angles.shoulder}° E${d.angles.elbow}° C${d.angles.claw}° | moving=${d.moving} estop=${d.estop} led=${d.ledOn} q=${d.queuePending} int=${d.interruptCount}`,
      ]
    : [JSON.stringify(d)];

  printResult({ json: values.json, data: d, lines });
}
