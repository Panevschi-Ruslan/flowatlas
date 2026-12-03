import { io, type Socket } from 'socket.io-client';
import { API_URL } from './settings';

function token(): string {
  return localStorage.getItem('token') ?? '';
}

/** Opens a signed-in socket: the caller names the namespace, this module adds the origin and the token. */
export function openAuthedSocket(namespace: string, options: Record<string, unknown> = {}): Socket {
  const socket = io(`${API_URL.replace(/\/api\/?$/, '')}${namespace}`, {
    transports: ['websocket'],
    ...options,
    auth: { token: token() },
  });
  socket.on('unauthorized', () => socket.disconnect());
  return socket;
}
