import type { Socket } from 'socket.io-client';
import { openAuthedSocket } from '../services/authed-socket';

export const openAlerts: string[] = [];
let socket: Socket | null = null;

function onRaised(event: { id: string }): void {
  openAlerts.push(event.id);
}

/** Opens the alerts namespace once and keeps the open alerts current. */
export function watchAlerts(): void {
  if (socket) return;
  socket = openAuthedSocket('/alerts', { reconnection: true });
  socket.on('alert:raised', onRaised);
}

export function acknowledgeAlert(id: string): void {
  socket?.emit('alert:ack', { id });
}
