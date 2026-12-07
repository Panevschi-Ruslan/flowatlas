import type { Msg } from 'nats';
import { listen } from './listen.js';

const RETURNED = 'stock.returned';

function onRegional(msg: Msg): void {
  void msg.subject;
}

/** A second caller of the same helper, with its own subject (a const) and its own handler (R199). */
export function watchReturns(): void {
  listen(RETURNED, (msg) => {
    if (msg.data.length === 0) return;
    void msg.subject;
  });

  // A subject parsed out of text at run time: not read, so a row names this call.
  const planned: string[] = JSON.parse('["stock.regional"]');
  listen(planned[0], onRegional);
}

/** The helper handed on as a value: a call through the record is not followed, so a row says so. */
export const listeners = { returned: listen };
