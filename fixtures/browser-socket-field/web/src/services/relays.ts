import { io, type Socket } from 'socket.io-client';
import { API_URL } from './settings';
import { LIVE_EVENTS } from './live-events';

const base = API_URL.replace(/\/api\/?$/, '');

/**
 * Classes only the place they are held in names (R217), named as the broker
 * reader names them: a property of a const object, `relays.Liker`; an element
 * of a const array, `fallbacks[0]`; what a function returns, `makeWatcher()`.
 */
export const relays = {
  Liker: class {
    private readonly socket: Socket = io(`${base}/live`);

    unlike(postId: string): void {
      this.socket.emit(LIVE_EVENTS.LIKE.REMOVE, { postId });
    }
  },
};

export const fallbacks = [
  class {
    private readonly socket: Socket = io(`${base}/live`);

    constructor() {
      this.socket.on(LIVE_EVENTS.LIKE.REMOVED, this.onRemoved);
    }

    private onRemoved = (event: { postId: string }): void => {
      void event.postId;
    };
  },
];

export function makeWatcher() {
  return class {
    private readonly socket: Socket = io(`${base}/live`);

    watch(postId: string): void {
      this.socket.emit(LIVE_EVENTS.POST.WATCH, { postId });
    }
  };
}
