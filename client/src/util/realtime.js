import { io } from "socket.io-client";

export function createSocket({ baseUrl, token, onIncoming }) {
  const opts = {
    path: "/socket.io",
    // Allow Socket.IO to fall back to HTTP long-polling if websocket proxying
    // is blocked/misconfigured in dev environments.
    transports: ["websocket", "polling"],
    auth: { token },
    timeout: 10_000,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5_000
  };
  const socket = baseUrl ? io(baseUrl, opts) : io(opts);

  socket.on("incoming_ciphertext", (payload) => {
    onIncoming?.(payload);
  });

  return socket;
}

