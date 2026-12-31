#!/usr/bin/env node

import { parseArgs } from 'node:util';
import { DEFAULT_SCREENSHOT_DIR, VERSION } from '../src/config.js';
import { startMcpStdioServer } from '../src/mcp/server.js';

const HELP = `OmniArm MCP Server v${VERSION} (omniarm-mcp)
Zero-dependency stdio JSON-RPC 2.0 Model Context Protocol server (2026-07-28 + backward compat).

Usage: omniarm-mcp [options]

Options:
  --target <dev>     Default target device ID, platform (android|esp32|sim), or name
  --out-dir <path>   Default snapshot output directory (default: ${DEFAULT_SCREENSHOT_DIR})
  -v, --version      Print server version
  -h, --help         Show this help message

Environment:
  OMNIARM_HOME     Override daemon state & scripts directory (default: ~/.omniarm)
  OmniArm_TARGET   Default target device override
  OmniArm_OUT_DIR  Default snapshot output directory override

Protocol:
  Communicates via newline-delimited JSON-RPC 2.0 over stdin/stdout (diagnostics strictly on stderr).
  Supports 2026-07-28 stateless server/discover + per-request _meta AND legacy initialize handshake.
  Capabilities: tools (39), resources (4), prompts (3), logging (setLevel compat).
  Start the daemon first: omniarm serve --daemon --idle-timeout 3600
`;

function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      target: { type: 'string' },
      'out-dir': { type: 'string' },
      version: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  const server = startMcpStdioServer({
    defaultTarget: values.target || process.env.OmniArm_TARGET || undefined,
    defaultOutDir: values['out-dir'] || process.env.OmniArm_OUT_DIR || DEFAULT_SCREENSHOT_DIR,
  });

  const shutdown = () => {
    server.stop();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

try {
  main();
} catch (err) {
  process.stderr.write(`[omniarm-mcp] ${err?.message || err}\n`);
  process.exitCode = 2;
}
