import crypto from 'node:crypto';
import dgram from 'node:dgram';

export const DEFAULT_DISCOVERY_PORT = 8766;
export const DEFAULT_BEACON_INTERVAL_MS = 3000;

/**
 * Computes the 16-hex-char HMAC-SHA256 tag verified by ESP32 firmware when
 * OMNIARM_API_TOKEN is configured.
 */
export function computeDiscoveryTag(token, wsPort) {
  return crypto
    .createHmac('sha256', token)
    .update(`omniarm:${wsPort}`)
    .digest('hex')
    .slice(0, 16);
}

/**
 * Ultra-lightweight LAN UDP discovery beacon (zero dependencies).
 * Broadcasts the running `omniarm serve` WebSocket port every few seconds so
 * both the Android app and ESP32 automatically find the CLI server's current IP
 * even after Wi-Fi router DHCP IP changes.
 *
 * When `token` is provided, appends a truncated HMAC-SHA256 `tag` so ESP32
 * firmware with matching OMNIARM_API_TOKEN can reject spoofed LAN beacons.
 */
export function startDiscoveryBeacon({
  wsPort = 8765,
  discoveryPort = DEFAULT_DISCOVERY_PORT,
  intervalMs = DEFAULT_BEACON_INTERVAL_MS,
  serverName = 'omniarm-server',
  token = '',
} = {}) {
  const socket = dgram.createSocket('udp4');
  let timer = null;
  let closed = false;

  const message = {
    omniarm: 1,
    port: wsPort,
    name: serverName,
  };
  if (typeof token === 'string' && token.trim().length > 0) {
    message.tag = computeDiscoveryTag(token.trim(), wsPort);
  }
  const payload = Buffer.from(JSON.stringify(message));

  socket.on('error', () => {
    // Non-fatal on restricted networks/sandboxes without broadcast support
  });

  socket.bind(() => {
    if (closed) return;
    try {
      socket.setBroadcast(true);
    } catch {
      // Ignore if OS rejects broadcast option
    }
    const sendOnce = () => {
      if (closed) return;
      try {
        socket.send(payload, 0, payload.length, discoveryPort, '255.255.255.255');
      } catch {
        // Ignore transient send failures
      }
    };
    sendOnce();
    timer = setInterval(sendOnce, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  return {
    port: discoveryPort,
    close() {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      try {
        socket.close();
      } catch {
        // Ignore already-closed socket
      }
    },
  };
}
