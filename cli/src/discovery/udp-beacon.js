import dgram from 'node:dgram';

export const DEFAULT_DISCOVERY_PORT = 8766;
export const DEFAULT_BEACON_INTERVAL_MS = 3000;

/**
 * Ultra-lightweight LAN UDP discovery beacon (zero dependencies).
 * Broadcasts the running `omniarm serve` WebSocket port every few seconds so
 * both the Android app and ESP32 automatically find the CLI server's current IP
 * even after Wi-Fi router DHCP IP changes.
 */
export function startDiscoveryBeacon({
  wsPort = 8765,
  discoveryPort = DEFAULT_DISCOVERY_PORT,
  intervalMs = DEFAULT_BEACON_INTERVAL_MS,
  serverName = 'omniarm-server',
} = {}) {
  const socket = dgram.createSocket('udp4');
  let timer = null;
  let closed = false;

  const payload = Buffer.from(
    JSON.stringify({
      omniarm: 1,
      port: wsPort,
      name: serverName,
    }),
  );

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
