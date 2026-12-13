import { describe, expect, it } from 'vitest';
import { namesABot } from './reach.js';

/**
 * A webhook a bot of one's own is posted its updates on (R224): impact's
 * `byKind` says it under `bots` where its address or the class handling it
 * names a bot, and under `webhooks` otherwise.
 */
describe('a webhook that names a bot', () => {
  it('is named by a segment of its address', () => {
    expect(namesABot('/hooks/support-bot/updates', 'UpdatesController.receive')).toBe(true);
    expect(namesABot('/bot/webhook', undefined)).toBe(true);
    expect(namesABot('/webhooks/bots_inbox', undefined)).toBe(true);
    expect(namesABot('/bot-updates/webhook', undefined)).toBe(true);
  });

  it('is named by the class handling it', () => {
    expect(namesABot('/hooks/updates', 'SupportBotService.handleUpdate')).toBe(true);
    expect(namesABot('/webhook', 'OpsBot.receive')).toBe(true);
    expect(namesABot('/webhook', 'BotController.post')).toBe(true);
  });

  it('is not named by a word that only holds the letters', () => {
    expect(namesABot('/hooks/chat', 'ChatHookController.receive')).toBe(false);
    expect(namesABot('/webhooks/robots', 'RobotsController.post')).toBe(false);
    expect(namesABot('/webhooks/payments', 'AbbotService.receive')).toBe(false);
    expect(namesABot('/webhooks/bottles', 'BottleService.receive')).toBe(false);
  });
});
