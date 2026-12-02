import { io, Socket } from 'socket.io-client';
import { API_URL } from './settings';
import { LIVE_EVENTS } from './live-events';

type Listener<T = unknown> = (event: T) => void;

export interface LikeChanged {
  postId: string;
}

export interface CommentPosted {
  postId: string;
  text: string;
}

/**
 * The browser's one socket on the `live` namespace, kept in a field and
 * opened when a screen asks for it.
 */
class LiveSocket {
  private socket: Socket | null = null;
  private listeners = new Map<string, Set<Listener>>();

  connect(): void {
    if (this.socket?.connected) return;
    const base = API_URL.replace(/\/api\/?$/, '');
    this.socket = io(`${base}/live`, { transports: ['websocket'] });
    this.socket.on('connect', () => this.attachListeners());
  }

  disconnect(): void {
    if (!this.socket) return;
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = null;
  }

  private attachListeners(): void {
    if (!this.socket) return;
    for (const [event, listeners] of this.listeners) {
      for (const listener of listeners) this.socket.on(event, listener);
    }
  }

  on<T>(event: string, callback: Listener<T>): void {
    const listener = callback as Listener;
    const listeners = this.listeners.get(event) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(event, listeners);
    if (this.socket) {
      this.socket.off(event, listener);
      this.socket.on(event, listener);
    }
  }

  off<T>(event: string, callback: Listener<T>): void {
    this.listeners.get(event)?.delete(callback as Listener);
    this.socket?.off(event, callback as Listener);
  }

  addLike(data: LikeChanged): void {
    if (!this.socket) return;
    this.socket.emit(LIVE_EVENTS.LIKE.ADD, data);
  }

  removeLike(data: LikeChanged): void {
    this.socket?.emit(LIVE_EVENTS.LIKE.REMOVE, data);
  }

  startTyping(postId: string): void {
    this.socket?.emit(LIVE_EVENTS.COMMENT.TYPING, { postId });
  }

  watchPost(postId: string): void {
    this.socket?.emit(LIVE_EVENTS.POST.WATCH, { postId });
  }

  onLikeAdded(callback: (event: LikeChanged) => void): void {
    this.on<LikeChanged>(LIVE_EVENTS.LIKE.ADDED, callback);
  }

  onLikeRemoved(callback: (event: LikeChanged) => void): void {
    this.on<LikeChanged>(LIVE_EVENTS.LIKE.REMOVED, callback);
  }

  offLikeAdded(callback: (event: LikeChanged) => void): void {
    this.off<LikeChanged>(LIVE_EVENTS.LIKE.ADDED, callback);
  }

  onCommentPosted(callback: (event: CommentPosted) => void): void {
    this.on<CommentPosted>(LIVE_EVENTS.COMMENT.POSTED, callback);
  }
}

export const liveSocket = new LiveSocket();
