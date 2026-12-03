import { io, type Socket } from 'socket.io-client';
import { writable } from 'svelte/store';

export interface Order {
  id: string;
  status: string;
}

export interface Events {
  on_order_delete: (id: string) => void;
  on_order_update: (order: Order) => void;
}

export const orders = writable<Order[]>([]);
export const connected = writable(false);

const socket: Socket<Events> = io({
  path: '/api/socket.io',
  transports: ['websocket'],
  autoConnect: false,
});

function removeOrder(id: string): void {
  orders.update((all) => all.filter((order) => order.id !== id));
}

socket
  .on('connect', () => connected.set(true))
  .on('disconnect', () => connected.set(false))
  .on('on_order_delete', removeOrder)
  .on('on_order_update', (order) => orders.update((all) => all.map((each) => (each.id === order.id ? order : each))));

export const openSocket = (): void => {
  socket.connect();
};

export const watchOrder = (id: string): void => {
  socket.emit('order_watch', id);
};
