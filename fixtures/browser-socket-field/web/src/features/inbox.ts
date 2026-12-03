import { openAuthedSocket } from '../services/authed-socket';

const INBOX_NAMESPACE = '/inbox';

/** Counts the messages delivered while the inbox is open. */
export function watchInbox(onMessage: (messageId: string) => void): () => void {
  const inbox = openAuthedSocket(INBOX_NAMESPACE);
  inbox.on('message:received', (event: { messageId: string }) => onMessage(event.messageId));
  return () => inbox.disconnect();
}
