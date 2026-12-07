import { Project, SyntaxKind, type CallExpression } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { redisPubSub } from './adapters/index.js';
import { completionOf } from './brokers-pass.js';

/**
 * What a function handed to a Redis subscription is told (R207): on the
 * client whose `subscribe` takes a completion callback, how the subscription
 * went; on the other, each message. Where the client is not read, the
 * function's first parameter says it, or nothing is guessed.
 */
const completion = redisPubSub.subscriberPatterns?.[0]?.completion as NonNullable<NonNullable<typeof redisPubSub.subscriberPatterns>[number]['completion']>;

const told = (text: string): string => {
  const file = new Project({ useInMemoryFileSystem: true }).createSourceFile('worker.ts', text);
  const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText().endsWith('.subscribe')) as CallExpression;
  const callee = call.getExpression();
  const receiver = callee.getChildAtIndex(0);
  return completionOf(call.getArguments().at(-1) as never, receiver, completion);
};

describe('the function a Redis subscribe call is handed', () => {
  it('is a completion callback on a client the source says is ioredis, whatever its parameters are named', () => {
    expect(told(`import Redis from 'ioredis';\nconst redis = new Redis();\nvoid redis.subscribe('a', (problem, count) => {});`)).toBe('completion');
  });

  it("is the message listener on the other client's connection", () => {
    expect(told(`import { Client } from 'redis';\nconst client = new Client();\nvoid client.subscribe('a', (message, channel) => {});`)).toBe('listener');
  });

  it('is told apart by its first parameter where the client is not read, and is otherwise not guessed', () => {
    expect(told(`declare const bus: any;\nvoid bus.subscribe('a', (err, count) => {});`)).toBe('completion');
    expect(told(`declare const bus: any;\nvoid bus.subscribe('a', (message, channel) => {});`)).toBe('unknown');
  });
});
