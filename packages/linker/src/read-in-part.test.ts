import { CAUSE_META, CAUSES_META, PACKAGE_META, type CantFollowRow } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { reachedServices, reachingOf, reachingOfKind, readInPart, readInPartLines, type Reaching } from './read-in-part.js';

/** A place in a service that points into a package nobody installed. */
const row = (service: string, name: string, over: Partial<CantFollowRow> = {}): CantFollowRow => ({
  service,
  reason: 'di-type-unresolved',
  file: 'src/client.ts',
  line: 7,
  meta: { [CAUSE_META]: 'module-not-installed', [PACKAGE_META]: name },
  ...over,
});

const reached = (...by: Reaching[]) => reachedServices([{ service: 'orders', by }]);
const saysOf = (rows: CantFollowRow[], ...by: Reaching[]): string[] => readInPart(rows, reached(...by)).map((part) => `${part.service}: ${part.packages.map((one) => one.package).join(', ')}`);

describe('a service read in part for a package that is not installed (R265)', () => {
  it('is said where the place could be a request to the service asked about, a known client or one nobody knows', () => {
    expect(saysOf([row('billing', '@nestjs/axios')], 'request')).toEqual(['billing: @nestjs/axios']);
    expect(saysOf([row('billing', '@acme/orders-client', { reason: 'call-dynamic-receiver' })], 'request')).toEqual(['billing: @acme/orders-client']);
  });

  it('is not said of a package that reaches no other service', () => {
    for (const name of ['@nestjs/config', 'lodash', 'pg', 'express', '@types/node', '@types/lodash', '@mikro-orm/postgresql', '@angular/router']) {
      expect(saysOf([row('billing', name)], 'request', 'message'), name).toEqual([]);
    }
  });

  it('is said of a client injected by a token, and of a call on one a token provides, as of one injected by its type', () => {
    for (const reason of ['di-token-unknown', 'call-through-token'] as const) {
      expect(saysOf([row('billing', '@nestjs/axios', { reason })], 'request'), reason).toEqual(['billing: @nestjs/axios']);
      expect(saysOf([row('billing', '@nestjs/axios', { reason, meta: {} })], 'request'), reason).toEqual([]);
    }
  });

  it('is not said of a place that sends nothing: a type alone, or a row of another cause', () => {
    expect(saysOf([row('billing', '@acme/orders-client', { reason: 'type-unresolved' })], 'request')).toEqual([]);
    expect(saysOf([row('billing', '@acme/orders-client', { meta: { [CAUSE_META]: 'any-typed', [PACKAGE_META]: '@acme/orders-client' } })], 'request')).toEqual([]);
    expect(saysOf([row('billing', '@acme/orders-client', { level: 'nothing' })], 'request')).toEqual([]);
  });

  it('is not said of the service itself, nor where no other service can reach what was asked', () => {
    expect(saysOf([row('orders', '@acme/orders-client')], 'request')).toEqual([]);
    expect(saysOf([row('billing', '@acme/orders-client')])).toEqual([]);
  });

  it('keeps a client of requests to routes, and counts a package nobody knows for channels too', () => {
    const rows = [row('billing', 'axios'), row('stock', '@acme/kit')];
    expect(saysOf(rows, 'request')).toEqual(['billing: axios', 'stock: @acme/kit']);
    expect(saysOf(rows, 'message')).toEqual(['stock: @acme/kit']);
  });

  it('is not said of a client whose sends are read by its import, installed or not', () => {
    for (const name of ['apollo-angular', 'graphql-request', 'kafkajs', 'bullmq', 'socket.io', '@aws-sdk/client-sqs']) {
      expect(saysOf([row('billing', name)], 'request', 'message'), name).toEqual([]);
    }
  });

  it('reads a row that stands for several places cause by cause', () => {
    const folded = row('billing', '', {
      reason: 'call-dynamic-receiver',
      sites: 3,
      meta: {
        [CAUSES_META]: [
          { cause: 'untyped-parameter', sites: 2, samples: [{ file: 'src/a.ts', line: 1 }] },
          { cause: 'module-not-installed', package: 'axios', sites: 1, samples: [{ file: 'src/b.ts', line: 9 }] },
        ],
      },
    });
    expect(readInPart([folded], reached('request'))[0]?.packages).toEqual([{ package: 'axios', first: { file: 'src/b.ts', line: 9 } }]);
  });

  it('says one line a service: what it lacks, what may be missing, where, and what to do', () => {
    const lines = readInPartLines(readInPart([row('billing', '@nestjs/axios'), row('billing', '@acme/kit')], reached('request')));
    expect(lines).toEqual([
      {
        service: 'billing',
        message: 'billing was read in part: @acme/kit and @nestjs/axios are not installed, so a request from it to orders may be missing here (src/client.ts:7). Install them in billing, then run flowatlas build',
      },
    ]);
    const [message] = readInPartLines(readInPart([row('billing', '@acme/kit')], reached('message')));
    expect(message?.message).toContain('@acme/kit is not installed, so a message between it and orders may be missing');
  });

  it('counts the services past the first three in one line', () => {
    const rows = ['e', 'd', 'c', 'b', 'a'].map((name) => row(name, 'axios'));
    const lines = readInPartLines(readInPart(rows, reached('request')));
    expect(lines.map((line) => line.service)).toEqual(['a', 'b', 'c', null]);
    expect(lines[3]?.message).toBe('2 more services were read in part for a package that is not installed: d and e. flowatlas doctor --unresolved names each package');
  });

  it('knows how a way in is reached from another service, and that a screen, a bot command or a clock is not', () => {
    expect(reachingOfKind('http')).toEqual(['request']);
    expect(reachingOfKind('event')).toEqual(['message']);
    for (const kind of ['screen', 'cron', 'bot_command', 'ui_action', 'task']) expect(reachingOfKind(kind), kind).toEqual([]);
    expect(reachingOf({ type: 'consumer' })).toEqual(['message']);
    expect(reachingOf({ type: 'method' })).toEqual([]);
  });
});
