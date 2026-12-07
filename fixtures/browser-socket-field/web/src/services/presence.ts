import { io } from 'socket.io-client';
import { API_URL } from './settings';
import { LIVE_EVENTS } from './live-events';

/** The posts someone is typing a comment under, kept by a socket the module opens when it is loaded. */
export const typing = new Set<string>();

function showTyping(event: { postId: string }): void {
  typing.add(event.postId);
}

export const presence = io(`${API_URL.replace(/\/api\/?$/, '')}/live`, { transports: ['websocket'] });
presence.on(LIVE_EVENTS.COMMENT.USER_TYPING, showTyping);
presence.on('connect', () => presence.emit(LIVE_EVENTS.POST.WATCH, { postId: 'feed' }));
