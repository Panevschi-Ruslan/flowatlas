import { matchSubscription } from '@flowatlas/core';
import { Project, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { kafka } from './adapters/index.js';
import { readRegex, readWrittenTopics } from './regex-subscription.js';
import { readSubscribed, regexSubscribed } from './subscribed.js';

/**
 * Subscriptions by a regular expression (P412), read from in-memory sources:
 * each form the code writes one in, and a subscription's elements told apart
 * into names and regular expressions.
 */
const source = (text: string, extra: Record<string, string> = {}): SourceFile => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true, lib: ['lib.es2022.d.ts'] } });
  for (const [name, body] of Object.entries(extra)) project.createSourceFile(name, body);
  return project.createSourceFile('main.ts', text);
};

/** The initializer of `const subject = ...` in a file. */
const subjectOf = (file: SourceFile) => file.getVariableDeclarationOrThrow('subject').getInitializerOrThrow();

describe('a regular expression the code writes', () => {
  it('is read as a literal, with its flags', () => {
    expect(readRegex(subjectOf(source('const subject = /^orders\\./i;')))).toEqual({ source: '^orders\\.', flags: 'i' });
  });

  it('is read through a const, and through an import of one', () => {
    expect(readRegex(subjectOf(source('const held = /^a$/;\nconst subject = held;')))).toEqual({ source: '^a$', flags: '' });
    const imported = source("import { PAYMENTS } from './topics';\nconst subject = PAYMENTS;", { 'topics.ts': 'export const PAYMENTS = /^payments\\.(paid|refunded)$/;' });
    expect(readRegex(subjectOf(imported))).toEqual({ source: '^payments\\.(paid|refunded)$', flags: '' });
  });

  it('is read from new RegExp and RegExp with arguments the code states', () => {
    expect(readRegex(subjectOf(source("const subject = new RegExp('^shipping\\\\.', 'i');")))).toEqual({ source: '^shipping\\.', flags: 'i' });
    expect(readRegex(subjectOf(source("const PREFIX = '^stock';\nconst subject = RegExp(PREFIX);")))).toEqual({ source: '^stock', flags: '' });
  });

  it('is one not read where it is built from a value worked out when the code runs', () => {
    expect(readRegex(subjectOf(source('declare const tenant: string;\nconst subject = new RegExp(`^${tenant}`);')))).toEqual({ unread: 'new RegExp(`^${tenant}`)' });
    expect(readRegex(subjectOf(source('declare const handed: RegExp;\nconst subject = handed;')))).toEqual({ unread: 'handed' });
    // A `let` is not the value written.
    expect(readRegex(subjectOf(source('let held = /^a$/;\nconst subject = held;')))).toEqual({ unread: 'held' });
  });

  it('is nothing at all where the expression is a string', () => {
    expect(readRegex(subjectOf(source("const subject = 'orders.created';")))).toBeUndefined();
    expect(readRegex(subjectOf(source("const TOPIC = 'audit';\nconst subject = TOPIC;")))).toBeUndefined();
  });
});

describe('a Kafka subscription', () => {
  const subscribe = kafka.subscriberPatterns?.[0];
  const topicsOf = (text: string) => {
    const file = source(`declare const consumer: { subscribe(options: unknown): void };\ndeclare const tenant: string;\nconst PAYMENTS = /^payments\\./;\n${text}`);
    const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'consumer.subscribe') as CallExpression;
    return readWrittenTopics(call, subscribe?.channel ?? [], {}, { sharedPackages: [] }, call.getText());
  };

  it('reads { topic } as one name or one regular expression', () => {
    const named = topicsOf("consumer.subscribe({ topic: 'audit' });");
    expect(named.resolution).toMatchObject({ names: ['audit'] });
    expect(named.regexes).toEqual([]);
    const byRegex = topicsOf('consumer.subscribe({ topic: /^orders\\./ });');
    expect(byRegex.regexes).toEqual([{ source: '^orders\\.', flags: '' }]);
    expect(byRegex.onlyRegexes).toBe(true);
  });

  it('reads { topics: [...] } element by element, names and regular expressions apart', () => {
    const mixed = topicsOf("consumer.subscribe({ topics: [PAYMENTS, 'audit', new RegExp(tenant)] });");
    expect(mixed.resolution).toMatchObject({ names: ['audit'] });
    expect(mixed.regexes).toEqual([{ source: '^payments\\.', flags: '' }]);
    expect(mixed.unread).toEqual(['new RegExp(tenant)']);
    expect(mixed.onlyRegexes).toBe(false);
  });

  it('refuses a name built at run time as any channel is', () => {
    const dynamic = topicsOf('consumer.subscribe({ topic: tenant });');
    // A `const` declared with no value written: the refusal any channel named by one gets.
    expect(dynamic.resolution).toMatchObject({ unresolved: 'channel-const-unresolved', text: 'tenant' });
    expect(dynamic.regexes).toEqual([]);
    expect(dynamic.onlyRegexes).toBe(false);
  });
});

describe('the Kafka spelling', () => {
  it('never reads a string as a pattern', () => {
    expect(readSubscribed(kafka.subscriptionSpelling, 'orders.*', true, kafka.name)).toEqual({ name: 'orders.*' });
  });

  it('draws a regular expression on the channel named by its text, a P407 regex pattern in the Kafka scope', () => {
    const subscribed = regexSubscribed('^payments\\.(paid|refunded)$', 'g', kafka.name);
    expect(subscribed.name).toBe('/^payments\\.(paid|refunded)$/g');
    expect(subscribed.pattern).toEqual({ kind: 'regex', source: '^payments\\.(paid|refunded)$', flags: 'g', scope: { adapter: 'nestjs-kafka' } });
    const pattern = subscribed.pattern!;
    // Run more than once: the `g` flag is dropped, so no test depends on the last.
    expect(matchSubscription('payments.paid', pattern)).toMatchObject({ matches: true });
    expect(matchSubscription('payments.paid', pattern)).toMatchObject({ matches: true });
    expect(matchSubscription('payments.failed', pattern)).toEqual({ matches: false });
  });
});
