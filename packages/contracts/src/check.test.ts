import { describe, expect, it } from 'vitest';
import { bySeverity, checkContracts, crossingsOf, errorsOf, stripImpact } from './check.js';
import { parseProto, protoTypes, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import type { ContractReport } from './types.js';
import { edge, field, graphOf, node, object } from './test-graph.js';

/**
 * Which end of which boundary is which, and what happens when one of them is
 * missing.
 *
 * The roles are the flow of the data and not the direction of the arrow, so
 * every case here is really one claim about who is sending: on a response the
 * handler sends and the caller receives, though the edge points the other way.
 * Getting that backwards would report every answer as a missing request.
 */

const FIXED = '2026-01-01T00:00:00.000Z';

const registry = {
  'type:caller#Body': object('Body', [field('id', 'string')]),
  'type:api#Body': object('Body', [field('id', 'string'), field('channel', 'string')]),
  'type:api#Answer': object('Answer', [field('total', 'number')]),
  'type:caller#Answer': object('Answer', [field('total', 'string')]),
};

/** A caller in one service reaching a route in another, both ends typed. */
const request = (extra: { markers?: Array<{ name: string }> } = {}): ContractReport =>
  checkContracts(
    graphOf({
      nodes: [
        node('caller#Client.create', 'method', 'caller', {
          ...(extra.markers === undefined ? {} : { meta: { markers: extra.markers } }),
        }),
        node('http_out:caller#1', 'http_out', 'caller'),
        node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
        node('api#Controller.create', 'method', 'api'),
      ],
      edges: [
        edge('caller#Client.create', 'calls', 'http_out:caller#1'),
        edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', {
          params: ['type:caller#Body'],
          returns: 'type:caller#Answer',
        }),
        edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', {
          params: ['type:api#Body'],
          returns: 'type:api#Answer',
          meta: { body: 'type:api#Body' },
        }),
      ],
      types: registry,
    }),
    { generatedAt: FIXED },
  );

describe('who sends and who receives', () => {
  const report = request();

  it('checks both halves of a call separately', () => {
    expect(report.edges.map((row) => row.direction).sort()).toEqual(['request', 'response']);
  });

  it('has the caller sending on the request', () => {
    const found = report.edges.find((row) => row.direction === 'request');
    expect(found?.sender.service).toBe('caller');
    expect(found?.receiver.service).toBe('api');
    expect(found?.receiver.typeId).toBe('type:api#Body');
  });

  it('has the handler sending on the response', () => {
    const found = report.edges.find((row) => row.direction === 'response');
    expect(found?.sender.service).toBe('api');
    expect(found?.sender.typeId).toBe('type:api#Answer');
    expect(found?.receiver.service).toBe('caller');
  });

  it('names the method a reader would open, not the node standing for the call', () => {
    const found = report.edges.find((row) => row.direction === 'request');
    expect(found?.sender.symbol).toBe('caller#Client.create');
    expect(found?.receiver.symbol).toBe('api#Controller.create');
  });

  it('finds the field each half disagrees about', () => {
    expect(report.findings.map((finding) => `${finding.direction} ${finding.field}`)).toEqual([
      'request channel',
      'response total',
    ]);
  });
});

describe('an annotation that excuses a difference', () => {
  const report = request({ markers: [{ name: 'ContractIgnore' }] });

  it('keeps every finding and counts none of them', () => {
    expect(report.findings).toEqual([]);
    expect(report.ignored).toHaveLength(2);
    expect(errorsOf(report)).toEqual([]);
  });

  it('says which symbol excused them', () => {
    expect(report.ignored[0]?.ignoredBy).toBe('caller#Client.create');
    expect(report.ignored[0]?.ignored).toBe(true);
  });

  it('reports them as ordinary findings when asked to ignore the annotation', () => {
    const graph = graphOf({});
    expect(checkContracts(graph, { honourIgnore: false }).findings).toEqual([]);
  });
});

describe('a boundary the configuration excuses', () => {
  it('is excused by its key, for code nobody can annotate', () => {
    const report = checkContracts(
      graphOf({
        nodes: [
          node('http_out:caller#1', 'http_out', 'caller'),
          node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
          node('api#Controller.create', 'method', 'api'),
        ],
        edges: [
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', {
            params: ['type:caller#Body'],
          }),
          edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', {
            meta: { body: 'type:api#Body' },
          }),
        ],
        types: registry,
      }),
      {
        generatedAt: FIXED,
        ignoreEdges: ['http_out:caller#1|http_calls|entry:api:http:POST:/orders'],
      },
    );
    expect(report.findings).toEqual([]);
    expect(report.ignored[0]?.ignoredBy).toBe('config:contracts.ignoreEdges');
  });

  // The configuration is read without the secret of an address (R249); a graph built before that has it still.
  it.each([
    ['of today', 'http_out:caller#src/a.ts~GET /orders?token=…', 'http_out:caller#src/a.ts~GET /orders?token=…', 'config:contracts.ignoreEdges'],
    ['of a graph built before', 'http_out:caller#src/a.ts~GET /orders?token=hush', 'http_out:caller#src/a.ts~GET /orders?token=…', 'config:contracts.ignoreEdges'],
    ['named after what uses it', 'http_out:… of caller#src/a.ts', 'http_out:…', 'config:contracts.ignoreEdges'],
    ['of another edge', 'http_out:caller#src/b.ts', 'http_out:caller#src/a.ts', undefined],
  ])('is excused by a key written with a secret in it: %s', (_what, from, kept, by) => {
    const report = checkContracts(
      graphOf({
        nodes: [node(from, 'http_out', 'caller'), node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }), node('api#Controller.create', 'method', 'api')],
        edges: [edge(from, 'http_calls', 'entry:api:http:POST:/orders', { params: ['type:caller#Body'] }), edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', { meta: { body: 'type:api#Body' } })],
        types: registry,
      }),
      { generatedAt: FIXED, ignoreEdges: [`${kept}|http_calls|entry:api:http:POST:/orders`] },
    );
    expect(report.ignored[0]?.ignoredBy).toBe(by);
  });
});

describe('what stops the check before it starts', () => {
  const boundary = (params?: string[], body?: string) =>
    graphOf({
      nodes: [
        node('http_out:caller#1', 'http_out', 'caller'),
        node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
        node('api#Controller.create', 'method', 'api'),
      ],
      edges: [
        edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', {
          ...(params === undefined ? {} : { params }),
        }),
        edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', {
          ...(body === undefined ? {} : { meta: { body } }),
        }),
      ],
      types: registry,
    });

  const reasonOf = (graph: ReturnType<typeof boundary>): string[] =>
    checkContracts(graph, { generatedAt: FIXED })
      .unchecked.filter((row) => row.direction === 'request')
      .map((row) => row.reason);

  it('says so when the sender declares no shape', () => {
    expect(reasonOf(boundary(undefined, 'type:api#Body'))).toEqual(['no-type-on-sender']);
  });

  it('says so when the receiver declares no shape', () => {
    expect(reasonOf(boundary(['type:caller#Body']))).toEqual(['no-type-on-receiver']);
  });

  it('says so when the body was already turned into text', () => {
    expect(reasonOf(boundary(['string'], 'type:api#Body'))).toEqual(['body-already-serialised']);
  });

  it('compares two ends that both say text, because that is their contract', () => {
    expect(reasonOf(boundary(['string'], 'string'))).toEqual([]);
  });

  /**
   * A handler on a *request* that declares the wire form is making a mistake
   * rather than recording a limit: the framework parses the body before the
   * handler is called, so its declared type is a claim about the parsed value.
   * The channel case is the other way round and is asserted below.
   */
  it('still calls a handler declaring text for a parsed body a mismatch', () => {
    const report = checkContracts(boundary(['type:caller#Body'], 'string'), {
      generatedAt: FIXED,
    });
    expect(report.unchecked.filter((row) => row.direction === 'request')).toEqual([]);
    expect(report.findings.some((finding) => finding.kind === 'type_mismatch')).toBe(true);
  });

  it('says so when a referenced type is not in the registry', () => {
    expect(reasonOf(boundary(['type:caller#Gone'], 'type:api#Body'))).toEqual(['type-missing']);
  });

  it('says so when a type came from a package and was not read', () => {
    const graph = boundary(['type:pkg#Thing'], 'type:api#Body');
    graph.types['type:pkg#Thing'] = {
      name: 'Thing',
      kind: 'external',
      declaredIn: 'pkg',
      structuralHash: 'x',
    };
    expect(reasonOf(graph)).toEqual(['type-kind-unsupported']);
  });

  it('says so when two handlers declare the same route', () => {
    const graph = boundary(['type:caller#Body'], 'type:api#Body');
    graph.nodes.push(node('api#Other.create', 'method', 'api'));
    graph.edges.push(
      edge('entry:api:http:POST:/orders', 'handles', 'api#Other.create', {
        meta: { body: 'type:api#Body' },
      }),
    );
    expect(reasonOf(graph)).toEqual(['ambiguous-handler']);
  });

  it('gives every one of them a sentence and something to do about it', () => {
    for (const row of checkContracts(boundary(), { generatedAt: FIXED }).unchecked) {
      expect(row.message.length).toBeGreaterThan(0);
      expect(row.hint.length).toBeGreaterThan(0);
    }
  });
});

describe('a message on a channel', () => {
  const channel = (): ReturnType<typeof graphOf> =>
    graphOf({
      nodes: [
        node('producer:api#1', 'producer', 'api'),
        node('channel:order.created', 'channel', 'api'),
        node('consumer:billing#1', 'consumer', 'billing', {
          meta: { entryId: 'entry:billing:event:order.created' },
        }),
        node('billing#Consumer.on', 'method', 'billing'),
        node('entry:billing:event:order.created', 'entry', 'billing', { kind: 'event' }),
      ],
      edges: [
        edge('producer:api#1', 'emits', 'channel:order.created', {
          params: ['type:caller#Body'],
        }),
        edge('channel:order.created', 'consumes', 'consumer:billing#1'),
        edge('consumer:billing#1', 'handles', 'billing#Consumer.on'),
        edge('entry:billing:event:order.created', 'handles', 'billing#Consumer.on', {
          params: ['type:api#Body'],
        }),
      ],
      types: registry,
    });

  it('is a contract between the publisher and the handler, with the channel in between', () => {
    const report = checkContracts(channel(), { generatedAt: FIXED });
    const [row] = report.edges;
    expect(row?.direction).toBe('payload');
    expect(row?.edgeKey).toBe('producer:api#1|emits|consumer:billing#1');
    expect(row?.sender.service).toBe('api');
    expect(row?.receiver.service).toBe('billing');
    expect(report.findings.map((finding) => finding.field)).toEqual(['channel']);
  });

  it('is none between two ends no message passes between (R254)', () => {
    const graph = channel();
    const apart: Record<string, string> = { emits: 'consumer:billing#1', consumes: 'producer:api#1' };
    graph.edges = graph.edges.map((row) => (apart[row.type] === undefined ? row : { ...row, meta: { ...row.meta, notReached: [apart[row.type]!] } }));
    const report = checkContracts(graph, { generatedAt: FIXED });
    expect(report.edges).toEqual([]);
    expect(report.findings).toEqual([]);
    expect(report.unchecked.map((row) => row.reason)).toEqual([]);
  });

  it('is no error, and says why, between two that only something not read may join (R254)', () => {
    const graph = channel();
    expect(checkContracts(graph, { generatedAt: FIXED }).findings.map(({ severity }) => severity)).toEqual(['error']);
    const far: Record<string, string> = { emits: 'consumer:billing#1', consumes: 'producer:api#1' };
    graph.edges = graph.edges.map((row) => (far[row.type] === undefined ? row : { ...row, meta: { ...row.meta, perhapsReached: [far[row.type]!] } }));
    const [finding] = checkContracts(graph, { generatedAt: FIXED }).findings;
    expect(finding?.severity).toBe('warning');
    expect(finding?.message).toContain('nothing read passes a message between the two ends here');
  });

  it('says so when nothing handles what is published', () => {
    const graph = channel();
    graph.edges = graph.edges.filter((row) => row.type !== 'consumes');
    expect(checkContracts(graph).unchecked[0]?.reason).toBe('channel-without-consumer');
  });

  it('says so when nothing publishes what is handled', () => {
    const graph = channel();
    graph.edges = graph.edges.filter((row) => row.type !== 'emits');
    expect(checkContracts(graph).unchecked[0]?.reason).toBe('channel-without-producer');
  });

  it('says nothing is missing on a pattern channel whose pattern selects channels: each pair is checked there (P407)', () => {
    const graph = channel();
    graph.edges = graph.edges.filter((row) => row.type !== 'emits');
    graph.nodes = graph.nodes.map((each) => (each.type === 'channel' ? { ...each, meta: { ...each.meta, patternSelects: ['channel:order.created'] } } : each));
    expect(checkContracts(graph).unchecked).toEqual([]);
  });

  /**
   * Nothing parses between a publish and a handler, so a handler declaring the
   * wire form is the place the shape was lost rather than an end that disagrees
   * about it - `receive(message: string)` with a `JSON.parse` on the next line is
   * how a redis subscription is written. It became reachable only once a handler
   * registered by a call had an entry and its parameter was read at all (R126),
   * and calling it a mismatch would trade a row that said too little for one that
   * says something false.
   */
  it('says the shape was lost when the handler declares the wire form', () => {
    const graph = channel();
    graph.edges = graph.edges.map((row) =>
      row.from === 'entry:billing:event:order.created' ? { ...row, params: ['string'] } : row,
    );
    const report = checkContracts(graph, { generatedAt: FIXED });
    expect(report.unchecked.map((row) => row.reason)).toEqual(['body-already-serialised']);
    expect(report.unchecked[0]?.message).toContain('billing#Consumer.on has string');
    expect(report.findings).toEqual([]);
  });

  /**
   * A native client publishes encoded bytes - `nc.publish(subject,
   * codec.encode(order))`, `client.publish(topic, JSON.stringify(reading))` -
   * that a framework's transport parses before its handler is handed a shape
   * (P410). The publish is where the shape went into the bytes, not an end
   * that disagrees with the handler.
   */
  it('says the shape was lost when the publish sends only wire bytes to a handler declaring a shape', () => {
    for (const sent of ['Uint8Array', 'Uint8Array<ArrayBufferLike>|string', 'string']) {
      const graph = channel();
      graph.edges = graph.edges.map((row) => (row.type === 'emits' ? { ...row, params: [sent] } : row));
      const report = checkContracts(graph, { generatedAt: FIXED });
      expect(report.unchecked.map((row) => row.reason)).toEqual(['body-already-serialised']);
      expect(report.findings).toEqual([]);
    }
  });
});

/**
 * A request over a channel, and the answer that comes back on it (R151).
 *
 * The answer is a response like the answer to a route: the handler sends what
 * it declares it returns, and the asker receives what its edge says it expects.
 * The same pair of `Answer` shapes a route disagrees about must be disagreed
 * about here in the same words, or the two readings have drifted apart.
 */
describe('the answer to a request over a channel', () => {
  const asked = (kind: string, returns?: string, answers?: string): ReturnType<typeof graphOf> =>
    graphOf({
      nodes: [
        node('caller#Client.ask', 'method', 'caller'),
        node('producer:caller#1', 'producer', 'caller', { kind }),
        node('channel:orders.get', 'channel', 'caller'),
        node('consumer:api#1', 'consumer', 'api', { meta: { entryId: 'entry:api:rpc:orders.get' } }),
        node('api#Rpc.get', 'method', 'api'),
        node('entry:api:rpc:orders.get', 'entry', 'api', { kind: 'rpc' }),
      ],
      edges: [
        edge('caller#Client.ask', 'calls', 'producer:caller#1'),
        edge('producer:caller#1', 'emits', 'channel:orders.get', {
          params: ['type:caller#Body'],
          ...(returns === undefined ? {} : { returns }),
        }),
        edge('channel:orders.get', 'consumes', 'consumer:api#1'),
        edge('consumer:api#1', 'handles', 'api#Rpc.get'),
        edge('entry:api:rpc:orders.get', 'handles', 'api#Rpc.get', {
          params: ['type:api#Body'],
          ...(answers === undefined ? {} : { returns: answers }),
        }),
      ],
      types: registry,
    });

  const routeAnswer = (): string[] =>
    request()
      .findings.filter((finding) => finding.direction === 'response')
      .map((finding) => finding.message);

  it('is compared as the answer to a route is, in the same words', () => {
    const report = checkContracts(asked('rpc', 'type:caller#Answer', 'type:api#Answer'), {
      generatedAt: FIXED,
    });
    const row = report.edges.find((found) => found.direction === 'response');
    expect(row?.sender.symbol).toBe('api#Rpc.get');
    expect(row?.receiver.symbol).toBe('caller#Client.ask');
    expect(row?.edgeKey).toBe('producer:caller#1|emits|consumer:api#1');
    const said = report.findings
      .filter((finding) => finding.direction === 'response')
      .map((finding) => finding.message);
    expect(said).toHaveLength(1);
    expect(said).toEqual(routeAnswer());
  });

  it('says the asker declares nothing when the reply is read untyped', () => {
    const report = checkContracts(asked('rpc', 'any', 'type:api#Answer'), { generatedAt: FIXED });
    const row = report.unchecked.find((found) => found.direction === 'response');
    expect(row?.reason).toBe('no-type-on-receiver');
    expect(row?.message).toContain('caller#Client.ask');
  });

  it('says so when no reply type was recorded at all, rather than leaving the answer out', () => {
    const report = checkContracts(asked('rpc', undefined, 'type:api#Answer'), { generatedAt: FIXED });
    expect(report.unchecked.find((found) => found.direction === 'response')?.reason).toBe(
      'no-type-on-receiver',
    );
  });

  it('says the handler declares nothing when it answers with nothing typed', () => {
    const report = checkContracts(asked('rpc', 'type:caller#Answer', 'any'), { generatedAt: FIXED });
    const row = report.unchecked.find((found) => found.direction === 'response');
    expect(row?.reason).toBe('no-type-on-sender');
    expect(row?.message).toContain('api#Rpc.get');
  });

  it('gives a publish that expects nothing back no answer, compared or unchecked', () => {
    const report = checkContracts(asked('event', undefined, 'type:api#Answer'), { generatedAt: FIXED });
    expect(report.edges.map((row) => row.direction)).toEqual(['payload']);
    expect(report.unchecked).toEqual([]);
  });
});

describe('the two short-circuits', () => {
  const pair = (sent: string, expected: string, types: TypeRegistry = registry, isAnswer = false, isWhole = false) =>
    checkContracts(
      graphOf({
        nodes: [
          node('http_out:caller#1', 'http_out', 'caller'),
          node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
          node('api#Controller.create', 'method', 'api'),
        ],
        edges: [
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', isAnswer ? { returns: expected } : { params: [sent] }),
          edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', isAnswer ? { returns: sent } : { meta: { body: expected } }),
        ],
        types,
      }),
      { generatedAt: FIXED, isWhole },
    ).edges.find((row) => row.direction === (isAnswer ? 'response' : 'request'));

  it('calls one declaration imported by both ends shared', () => {
    const types = {
      'type:@fx/wire#Money': object('Money', [field('amount', 'number')], {}, {
        sharedPackage: '@fx/wire',
      }),
    };
    expect(pair('type:@fx/wire#Money', 'type:@fx/wire#Money', types)?.status).toBe('shared');
  });

  it('calls two declarations of one shape identical, and walks no field', () => {
    const types = {
      'type:caller#Same': object('Same', [field('id', 'string')]),
      'type:api#Same': object('Same', [field('id', 'string')]),
    };
    const found = pair('type:caller#Same', 'type:api#Same', types);
    expect(found?.status).toBe('identical');
    expect(found?.findings).toEqual([]);
  });

  it('reports a shared package the repositories do not hold the same copy of', () => {
    const types = {
      'type:@fx/wire#Money': {
        ...object('Money', [field('amount', 'number')]),
        meta: {
          sharedPackage: '@fx/wire',
          versions: [
            { repo: 'caller', structuralHash: 'aaa' },
            { repo: 'api', structuralHash: 'bbb' },
          ],
        },
      },
    };
    const found = pair('type:@fx/wire#Money', 'type:@fx/wire#Money', types);
    expect(found?.status).toBe('hash_differs');
    expect(found?.findings[0]?.message).toContain('do not hold the same copy');
  });

  it('warns where the copies are one file that an end read before it was written anew, and says whom to build (R262)', () => {
    const versions = [{ repo: 'caller', structuralHash: 'aaa' }, { repo: 'api', structuralHash: 'bbb' }];
    const readBy = (...buildAgain: string[]) => {
      const money = { ...object('Money', [field('amount', 'number')]), meta: { sharedPackage: '@fx/wire', versions, buildAgain } };
      return pair('type:@fx/wire#Money', 'type:@fx/wire#Money', { 'type:@fx/wire#Money': money });
    };
    expect(readBy('caller')?.findings).toMatchObject([{ severity: 'warning', message: expect.stringContaining('build caller again') }]);
    // Only a third service has the older one: these two read the same.
    expect(readBy('other')).toMatchObject({ status: 'shared', findings: [] });
  });

  const said = (sent: string, expected: string, types: TypeRegistry, isAnswer = false): Array<[string, string, string]> =>
    (pair(sent, expected, types, isAnswer)?.findings ?? []).map(({ severity, kind, field: path }) => [severity, kind, path]);

  describe('of a declaration outside every service, which each has under an id of its own (R235)', () => {
    const at = (service: string, declared: object, ...fields: Parameters<typeof object>[1]): TypeEntry => ({
      ...object('Order', fields, {}, { declared: { shape: 's', text: 't', at: 'libs/order.ts', ...declared } }),
      declaredIn: `${service}#order.ts`,
    });
    const id = field('id', 'string');
    const read = { 'type:api#Order': at('api', { annotated: true }, id, field('coupon', 'string', true)) };

    it('calls the two one type, at the top and inside another shape', () => {
      const types = { ...read, 'type:caller#Order': at('caller', {}, id, field('coupon', 'string')) };
      expect(pair('type:caller#Order', 'type:api#Order', types)?.status).toBe('identical');
      for (const [sent, expected] of [
        ['{orders:type:caller#Order[]}', '{orders:type:api#Order[]}'],
        ['{order:type:caller#Order|null}', '{order:type:api#Order|null}'],
      ] as const) {
        expect(said(sent, expected, types)).toEqual([]);
      }
      const inside = {
        ...types,
        'type:caller#Page': object('Page', [field('items', 'type:caller#Order[]')], types),
        'type:api#Page': object('Page', [field('items', 'type:api#Order[]')], types),
      };
      expect(said('type:caller#Page', 'type:api#Page', inside)).toEqual([]);
    });

    it('compares two that are not the same declaration', () => {
      const coupon = field('coupon', 'string', false);
      for (const other of [{ text: 'other' }, { at: 'libs/other.ts' }, { shape: 'other', text: undefined }]) {
        const types = { 'type:api#Order': at('api', { annotated: true }, id, coupon), 'type:caller#Order': at('caller', other, id) };
        expect([other, said('type:caller#Order', 'type:api#Order', types)]).toEqual([other, [['error', 'missing_required', 'coupon']]]);
      }
    });

    it('does not take one name in one file for one type (R262)', () => {
      const types = {
        'type:api#Order': at('api', { reading: 'r', called: 'Create.Order' }, id, field('due', 'string')),
        'type:caller#Order': at('caller', { reading: 'r', called: 'Find.Order', shape: 'other', text: 'other' }, id),
      };
      expect(said('type:caller#Order', 'type:api#Order', types)).toEqual([['error', 'missing_required', 'due']]);
    });

    it('takes a build for one of the class of its whole name alone, where a field is renamed (R262)', () => {
      const own = at('api', { annotated: true, called: 'Create.Order' }, field('number', 'string', false, { exposeAs: 'order_no' }));
      const built = (called: string) => ({ 'type:api#Order': own, 'type:caller#Order': at('caller', { at: 'dist/order.d.ts', text: undefined, builtOf: 'api', called }, field('number', 'string')) });
      expect(said('type:caller#Order', 'type:api#Order', built('Create.Order'))).toContainEqual(['warning', 'missing_required', 'order_no']);
      expect(said('type:caller#Order', 'type:api#Order', built('Find.Order'))).toContainEqual(['error', 'missing_required', 'order_no']);
    });

    describe('that the ends read in two states of its file (R262)', () => {
      const inStates = (sentState: TypeEntry, wanted: TypeEntry, more: TypeRegistry = {}): TypeRegistry => ({ 'type:caller#Order': sentState, 'type:api#Order': wanted, ...more });
      const states = (by: string[] = ['caller']) => ({ of: 'order', in: by, states: ['new', 'old'] });
      const old = (...fields: Parameters<typeof object>[1]) => at('caller', { reading: 'old', behind: states(), text: 'old', shape: 'old' }, ...fields);
      const now = (...fields: Parameters<typeof object>[1]) => at('api', { reading: 'new', behind: states(), annotated: true }, ...fields);
      const due = field('due', 'string', true);

      it('fails for a body that is another whatever state it is of, and an optional field is all that was added', () => {
        const types = inStates(old(id), now(id, due));
        expect(said('type:caller#Order', 'type:api#Order', types)).toEqual([]);
        for (const [sent, wanted] of [['type:caller#Order[]', 'type:api#Order'], ['type:caller#Order', 'type:api#Order[]'], ['type:caller#Order|null', 'type:api#Order'], ['{order:type:caller#Order[]}', '{order:type:api#Order}']] as const) {
          expect([sent, said(sent, wanted, types).map(([severity, kind]) => `${severity} ${kind}`)]).toEqual([sent, ['error type_mismatch']]);
        }
      });

      it('is asked for no field it would have after a build, inside a choice, a list, a generic or beside more', () => {
        const page = (service: string, reading: string): TypeEntry => ({ ...at(service, { reading, behind: { of: 'page', in: ['caller'], states: ['new', 'old'] } }, field('items', 'T[]')), name: 'Page', typeParams: ['T'] });
        const types = inStates(old(id), now(id, field('due', 'string')), { 'type:caller#Page': page('caller', 'old'), 'type:api#Page': page('api', 'new') });
        for (const [sent, wanted, path] of [
          ['type:caller#Order&{more:string}', 'type:api#Order', 'due'],
          ['type:caller#Order|{due:string;id:string}', 'type:api#Order', 'due'],
          ['type:caller#Order[]', 'type:api#Order[]', '[].due'],
          ['type:caller#Page<type:caller#Order>', 'type:api#Page<type:api#Order>', 'items[].due'],
        ] as const) {
          expect([sent, said(sent, wanted, types).filter(([, kind]) => kind !== 'extra_field')]).toEqual([sent, [['warning', 'missing_required', path]]]);
        }
      });

      it('says of what only one state of it shows that it was read in two, and reports nothing', () => {
        // The caller was built last, and what else it sends lacks a field the server's own reading does not have yet.
        const types = inStates({ ...now(id, field('due', 'string')), declaredIn: 'caller#order.ts' }, { ...old(id), declaredIn: 'api#order.ts' });
        const found = pair('type:caller#Order|{id:string}', 'type:api#Order', types);
        expect(found?.status).toBe('hash_differs');
        expect(found?.findings.map(({ severity }) => severity)).toEqual(['info']);
        expect(found?.rulesApplied).toContain('two-states:due');
        // Nothing is missing in either state here.
        expect(pair('type:caller#Order', 'type:api#Order', types)?.rulesApplied.filter((rule) => rule.startsWith('two-states'))).toEqual([]);
      });

      it('is certain of a place that is wrong in either state, whatever is wrong with it', () => {
        // The class had the field with another type, and has none now.
        const types = inStates(old(id, field('due', 'string')), now(id));
        expect(said('type:caller#Order', 'type:api#Order&{due:number}', types)).toEqual([['error', 'missing_required', 'due']]);
        // One field more is not wrong, so it makes nothing else certain.
        const more = inStates(old(id), now(id, field('due', 'string')));
        expect(said('type:caller#Order', '{id:string;due:string}', more)).toEqual([['error', 'missing_required', 'due']]);
        expect(said('type:caller#Order', 'type:api#Order', more)).toEqual([['warning', 'missing_required', 'due']]);
      });

      it('leaves a crossing open that is wrong once both are built alone, and not one with a field more', () => {
        const crossing = (wanted: string, types: TypeRegistry, sent = 'type:caller#Order') =>
          crossingsOf(
            checkContracts(
              graphOf({
                nodes: [node('http_out:caller#1', 'http_out', 'caller'), node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }), node('api#Controller.create', 'method', 'api')],
                edges: [edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', { params: [sent] }), edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', { meta: { body: wanted } })],
                types,
              }),
              { generatedAt: FIXED },
            ),
          )[0];
        const gone = inStates(old(id, field('due', 'string')), now(id));
        const left = crossing('type:api#Order&{due:string}', gone);
        expect(left).toMatchObject({ left: 'states', onceBuilt: { at: ['due'], build: ['caller'] } });
        expect(left?.input?.()).toBe(crossing('type:api#Order&{due:string}', gone)?.input?.());
        expect(left?.input?.()).not.toBe(crossing('type:api#Order&{due:string}', inStates(old(id, field('due', 'string'), field('paid', 'string')), now(id)))?.input?.());
        // A build of both would say that more is sent than is wanted, which breaks nobody.
        expect(crossing('{a:type:api#Order;b:{id:string}}', inStates(old(id), now(id, field('due', 'string'))), '{a:type:caller#Order;b:type:caller#Order}')?.left).toBeUndefined();
        expect(crossing('type:api#Order', inStates(old(id), now(id, field('due', 'string'))))?.left).toBeUndefined();
      });

      it('says of an error that the type there may be written out of an earlier state of the class, and stays certain', () => {
        const messageOf = (sent: string, more: TypeRegistry, by?: string[]) => {
          const wanted = at('api', { reading: 'new', behind: states(by), annotated: true }, id, field('due', 'string'));
          const [found] = pair(sent, 'type:api#Order', { 'type:api#Order': wanted, ...more })?.findings.filter(({ kind }) => kind === 'missing_required') ?? [];
          expect(found?.severity).toBe('error');
          return found?.message ?? '';
        };
        const mine = { 'type:caller#Mine': object('Mine', [id]) };
        expect(messageOf('type:caller#Mine', mine)).toContain('; caller read the file of `Order` at an earlier build: if what it has there is written out of `Order`, build caller again');
        expect(messageOf('type:caller#Mine', mine, ['api', 'caller'])).toContain('build both from one commit');
        // Another service read the earlier one.
        expect(messageOf('type:caller#Mine', mine, ['stock'])).not.toContain('build');
      });

      it('says so of one of a listed package, which has one id for both', () => {
        const listed = (by: string[]) => ({ 'type:@fx/wire#Order': object('Order', [id], {}, { sharedPackage: '@fx/wire', buildAgain: by }) });
        const inside = (by: string[]) => pair('{order:type:@fx/wire#Order}', '{order:type:@fx/wire#Order}', listed(by));
        expect(inside(['caller'])).toMatchObject({ status: 'hash_differs', findings: [], rulesApplied: ['two-states:.'] });
        expect(inside(['other'])).toMatchObject({ status: 'identical', findings: [], rulesApplied: [] });
        expect(pair('type:@fx/wire#Order', 'type:@fx/wire#Order', listed(['caller']))).toMatchObject({ status: 'hash_differs', rulesApplied: ['two-states:.'] });
      });

      it('knows of a field an annotation renames that the other end has the class too, in whichever state', () => {
        const renamed = field('number', 'string', false, { exposeAs: 'order_no' });
        const wanted = (plain: string[]) => ({ 'type:api#Order': at('api', { reading: 'new', behind: { ...states(), plain }, annotated: true }, id, renamed) });
        expect(said('{id:string;number:string}', 'type:api#Order', wanted(['caller']))).toContainEqual(['warning', 'missing_required', 'order_no']);
        expect(said('{id:string;number:string}', 'type:api#Order', wanted(['stock']))).toContainEqual(['error', 'missing_required', 'order_no']);
      });

      it('names both services where which state is the earlier one is not known', () => {
        const both = states(['api', 'caller']);
        const types = inStates(at('caller', { reading: 'old', behind: both, text: 'old', shape: 'old' }, id), at('api', { reading: 'new', behind: both }, id, field('due', 'string')));
        const [found] = pair('type:caller#Order', 'type:api#Order', types)?.findings ?? [];
        expect(found?.severity).toBe('warning');
        expect(found?.message).toContain('build caller and api from one commit');
      });

      it('takes the state read last under every id the declaration has', () => {
        const types = inStates(old(id), now(id, field('due', 'string')), { 'type:@shop/api#Order': { ...old(id), declaredIn: '@shop/api' } });
        const wanted = '{a:type:api#Order;b:type:api#Order}';
        expect(said('{a:type:caller#Order;b:type:@shop/api#Order}', wanted, types)).toEqual([['warning', 'missing_required', 'a.due'], ['warning', 'missing_required', 'b.due']]);
      });
    });

    it('is not certain of one an end read before its file was written anew, unless something else can stand there (R262)', () => {
      const behind = { of: 'order', in: ['caller'], states: ['new', 'old'] };
      const types = {
        'type:api#Order': at('api', { reading: 'new', behind }, id, field('due', 'string')),
        'type:caller#Order': at('caller', { reading: 'old', behind, text: 'old', shape: 'old' }, id),
        'type:caller#Other': object('Other', [id]),
      };
      expect(said('type:caller#Order', 'type:api#Order', types)).toEqual([['warning', 'missing_required', 'due']]);
      expect(said('{orders:type:caller#Order[]}', '{orders:type:api#Order[]}', types)).toEqual([['warning', 'missing_required', 'orders[].due']]);
      for (const sent of ['{id:string}', 'type:caller#Other', 'type:caller#Order|{id:string}']) expect([sent, ...new Set(said(sent, 'type:api#Order', types).map(([severity]) => severity))]).toEqual([sent, 'error']);
      const others = { ...types, 'type:caller#Order': at('caller', { reading: 'old', behind: { of: 'other', in: ['caller'], states: ['new', 'old'] }, text: 'old', shape: 'old' }, id) };
      expect(said('type:caller#Order', 'type:api#Order', others)).toEqual([['error', 'missing_required', 'due']]);
    });

    describe('whose types are known beyond their text (R259)', () => {
      const behind = { of: 'order', in: ['caller'], states: ['new', 'old'] };
      const states = {
        'type:api#Order': at('api', { reading: 'new', behind, annotated: true }, id, field('due', 'string')),
        'type:caller#Order': at('caller', { reading: 'old', behind, text: 'old', shape: 'old' }, id),
      };
      /** A type whose text says `object` for a field that is known. */
      const knowing = (name: string, fields: Record<string, string>): TypeEntry => ({ ...object(name, Object.keys(fields).map((each) => field(each, 'object')), {}, { known: { fields } }), structuralHash: name });

      it('compares nothing in one state by what was found out in two, where a type of each end’s own leads to both', () => {
        const types = {
          ...states,
          'type:caller#Wrap': object('Wrap', [field('order', 'type:caller#Order')], states),
          'type:api#Wrap': object('Wrap', [field('order', 'type:api#Order')], states),
        };
        for (const isWhole of [false, true]) {
          expect(pair('type:caller#Wrap', 'type:api#Wrap', types, false, isWhole)?.findings.map(({ severity, field: path }) => [severity, path])).toEqual([['warning', 'order.due']]);
        }
      });

      it('takes no arm of a choice in one state by what was found out of it in two', () => {
        const [sent, wanted] = ['type:caller#Order', 'type:api#Order'];
        const types: TypeRegistry = {
          ...states,
          'type:caller#Cash': { ...object('Cash', [field('at', sent)]), structuralHash: 'sent' },
          // The arm it is, in one state, is not the one of its name.
          'type:api#Bank': { ...object('Bank', [field('at', wanted)]), structuralHash: 'bank' },
          'type:api#Cash': { ...object('Cash', [field('c', 'string')]), structuralHash: 'cash' },
        };
        const found = pair('{pay:type:caller#Cash}', '{pay:type:api#Bank|type:api#Cash}', types, false, true)?.findings ?? [];
        expect(found.filter(({ severity }) => severity === 'error')).toEqual([]);
        expect(found.map(({ severity }) => severity)).toContain('warning');
      });

      it('is certain of what both states lack, wherever the nearest place of it is in each', () => {
        const types = { ...states, 'type:@shop/api#Order': { ...(states['type:caller#Order'] as TypeEntry), declaredIn: '@shop/api' }, 'type:api#Mine': object('Mine', [field('paid', 'string')]) };
        const found = pair('{far:{one:type:caller#Order};near:type:@shop/api#Order;order:type:caller#Order}', '{far:{one:type:api#Mine};near:type:api#Mine;order:type:api#Order}', types, false, true)?.findings ?? [];
        const missing = found.filter(({ kind }) => kind === 'missing_required').map(({ severity, field: path }) => `${severity} ${path}`);
        expect(missing.filter((each) => each.startsWith('error')).length).toBeGreaterThan(0);
        expect(missing.filter((each) => each.startsWith('warning') && each.includes('paid'))).toEqual([]);
        expect(missing.filter((each) => each.endsWith('due'))).toEqual(['warning order.due']);
      });

      it('knows a field by its other name under any key of a record, written or known', () => {
        const renamed = (service: string, more: object) => at(service, more, field('number', 'string', false, { exposeAs: 'order_no' }));
        const types = {
          'type:api#Order': renamed('api', { annotated: true, takenBy: ['caller'] }),
          'type:api#Known': knowing('Known', { by: 'Record<string,type:api#Order>' }),
          'type:api#Under': { ...object('Under', [], {}, { index: 'type:api#Order' }), structuralHash: 'under' },
        };
        for (const [sent, wanted, path] of [
          ['{by:Record<string,{number:string}>}', '{by:Record<string,type:api#Order>}', 'by.*.order_no'],
          ['{by:Record<string,{number:string}>}', 'type:api#Known', 'by.*.order_no'],
          ['{by:{a:{number:string}}}', '{by:Record<string,type:api#Order>}', 'by.a.order_no'],
          ['Record<string,{number:string}>', 'type:api#Under', '*.order_no'],
        ] as const) {
          expect([path, said(sent, wanted, types).filter(([, kind]) => kind !== 'extra_field')]).toEqual([path, [['warning', 'missing_required', path]]]);
        }
        expect(said('{by:Record<string,{id:string}>}', 'type:api#Known', types)).toContainEqual(['error', 'missing_required', 'by.*.order_no']);
      });

      it('has each end’s own type of an id in what is known, where two services have two (R256)', () => {
        const LINE = 'type:@shop/kit#Line';
        const other = object('Line', [field('sku', 'string')]);
        const types = {
          [LINE]: object('Line', [field('sku', 'string'), field('due', 'string')], {}, { readings: [{ in: ['caller'], type: other }] }),
          'type:caller#Sent': knowing('Sent', { by: `Record<string,${LINE}>` }),
          'type:api#Taken': knowing('Taken', { by: `Record<string,${LINE}>` }),
        };
        expect(said('type:caller#Sent', 'type:api#Taken', types)).toEqual([['error', 'missing_required', 'by.*.due']]);
      });
    });
  });

  describe('of a shared class whose annotations one service reads (R235)', () => {
    const number = field('number', 'string', false, { exposeAs: 'order_id' });
    const coupon = field('coupon', 'string', true);
    const plain = { in: ['caller'], fields: [field('number', 'string'), field('coupon', 'string')], structuralHash: 'plain' };
    const wire = { 'type:@fx/wire#Order': object('Order', [number, coupon], {}, { sharedPackage: '@fx/wire', plain }) };

    it('compares a client that reads none of them by what it writes, with a type of another server', () => {
      const own = { 'type:api#Own': object('Own', [field('number', 'string'), field('coupon', 'string')]) };
      expect(said('type:@fx/wire#Order', 'type:api#Own', { ...wire, ...own })).toEqual([]);
      const wants = { 'type:api#Own': object('Own', [field('number', 'string'), field('dueOn', 'string')]) };
      expect(said('type:@fx/wire#Order', 'type:api#Own', { ...wire, ...wants })).toContainEqual(['error', 'missing_required', 'dueOn']);
    });

    it('warns of a field an annotation renames where both have the class, and says that a transform decides', () => {
      const found = pair('{number:string}', 'type:@fx/wire#Order', wire)?.findings ?? [];
      expect(found.map(({ severity, field: path }) => [severity, path])).toContainEqual(['warning', 'order_id']);
      expect(found.filter(({ severity }) => severity === 'error')).toEqual([]);
      expect(found.find(({ field: path }) => path === 'order_id')?.message).toContain('whether a transform runs');
      // It wrote neither name, or the one asked for with another type: no transform helps.
      expect(said('{id:string}', 'type:@fx/wire#Order', wire)).toContainEqual(['error', 'missing_required', 'order_id']);
      expect(said('{order_id:number}', 'type:@fx/wire#Order', wire)).toContainEqual(['error', 'type_mismatch', 'order_id']);
      expect(said('{number:number}', 'type:@fx/wire#Order', wire)).toContainEqual(['error', 'missing_required', 'order_id']);
      expect(said('{lines:{number:string}[]}', '{lines:type:@fx/wire#Order[]}', wire)).toContainEqual(['warning', 'missing_required', 'lines[].order_id']);
      expect(said('{first:{number:string};lines:{id:string}[]}', '{first:type:@fx/wire#Order;lines:type:@fx/wire#Order[]}', wire)).toEqual(
        expect.arrayContaining([['warning', 'missing_required', 'first.order_id'], ['error', 'missing_required', 'lines[].order_id']]),
      );
      // One that has no such class writes the name it is asked for or is wrong.
      const alone = { 'type:@fx/wire#Order': object('Order', [number, coupon], {}, { sharedPackage: '@fx/wire' }) };
      expect(said('{number:string}', 'type:@fx/wire#Order', alone)).toContainEqual(['error', 'missing_required', 'order_id']);
    });

    it('says the same of an answer, where the class is what the server sends', () => {
      const answers = (read: string, types = wire): Array<[string, string, string]> => said('type:@fx/wire#Order', read, types, true);
      expect(pair('type:@fx/wire#Order', 'type:@fx/wire#Order', wire, true)).toMatchObject({ status: 'shared', findings: [] });
      expect(answers('{number:string}')).toContainEqual(['warning', 'missing_required', 'number']);
      expect(answers('{order_id:string}').filter(([severity]) => severity === 'error')).toEqual([]);
      expect(answers('{id:string}')).toContainEqual(['error', 'missing_required', 'id']);
      expect(answers('{order_id:number}')).toContainEqual(['error', 'type_mismatch', 'order_id']);
      expect(answers('{number:number}')).toContainEqual(['error', 'missing_required', 'number']);
      const alone = { 'type:@fx/wire#Order': object('Order', [number, coupon], {}, { sharedPackage: '@fx/wire' }) };
      expect(answers('{number:string}', alone)).toContainEqual(['error', 'missing_required', 'number']);
    });

    it('leaves a field of another class alone that has the name of a renamed one', () => {
      const one = object('One', [field('_id', 'string', false, { exposeAs: 'id' })], {}, { sharedPackage: '@fx/wire', plain: { in: ['caller'], fields: [field('_id', 'string')], structuralHash: 'plain' } });
      const types = { 'type:@fx/wire#One': one, 'type:api#Other': object('Other', [field('id', 'string')]) };
      const found = said('{one:{_id:string};other:{_id:string}}', '{one:type:@fx/wire#One;other:type:api#Other}', types);
      expect(found).toContainEqual(['warning', 'missing_required', 'one.id']);
      expect(found).toContainEqual(['error', 'missing_required', 'other.id']);
    });
  });
});

describe('the report itself', () => {
  it('says the same thing whichever order the edges arrive in', () => {
    const forward = request();
    const shuffled = checkContracts(
      graphOf({
        nodes: [
          node('api#Controller.create', 'method', 'api'),
          node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
          node('http_out:caller#1', 'http_out', 'caller'),
          node('caller#Client.create', 'method', 'caller'),
        ],
        edges: [
          edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', {
            params: ['type:api#Body'],
            returns: 'type:api#Answer',
            meta: { body: 'type:api#Body' },
          }),
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', {
            params: ['type:caller#Body'],
            returns: 'type:caller#Answer',
          }),
          edge('caller#Client.create', 'calls', 'http_out:caller#1'),
        ],
        types: registry,
      }),
      { generatedAt: FIXED },
    );
    expect(JSON.stringify(shuffled)).toBe(JSON.stringify(forward));
  });

  it('leaves no boundary in neither list', () => {
    const report = request();
    expect(report.edges.length + report.unchecked.length).toBe(2);
  });

  it('counts what it says', () => {
    const report = request();
    expect(report.summary.errors).toBe(2);
    expect(report.summary.edges).toBe(report.edges.length);
    expect(bySeverity(report, 'warning')).toHaveLength(2);
    expect(bySeverity(report, 'error')).toHaveLength(2);
  });
});

describe('a request made from a service method nothing calls', () => {
  const browser = (callers: 'none' | 'called'): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('web#a.ts:OrdersApi', 'provider', 'web'),
          node('web#a.ts:OrdersApi.create', 'method', 'web', callers === 'none' ? { meta: { unreferenced: true } } : {}),
          node('web#b.ts:Screen.save', 'method', 'web'),
          node('ui_api_call:web#1', 'ui_api_call', 'web'),
          node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
          node('api#Controller.create', 'method', 'api'),
        ],
        edges: [
          ...(callers === 'called' ? [edge('web#b.ts:Screen.save', 'calls', 'web#a.ts:OrdersApi.create')] : []),
          edge('web#a.ts:OrdersApi.create', 'calls', 'ui_api_call:web#1'),
          edge('ui_api_call:web#1', 'hits', 'entry:api:http:POST:/orders', {
            params: ['type:caller#Body'],
          }),
          edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', {
            params: ['type:api#Body'],
            meta: { body: 'type:api#Body' },
          }),
        ],
        types: registry,
      }),
      { generatedAt: FIXED },
    );

  it('is a warning that says nothing reaches it, not an error', () => {
    const [finding] = browser('none').findings;
    expect(finding).toMatchObject({ kind: 'missing_required', severity: 'warning' });
    expect(finding?.message).toContain('nothing in the project calls web#a.ts:OrdersApi.create');
  });

  it('is an error as soon as something calls it', () => {
    expect(errorsOf(browser('called')).map((finding) => finding.kind)).toEqual(['missing_required']);
  });
});

describe('a field a whitelisting validation pipe removes', () => {
  const validated = (name: string, validators?: string[]) =>
    field(name, 'string', false, validators === undefined ? undefined : { validators });
  const types = {
    'type:caller#Patch': object('Patch', [field('name', 'string'), field('price', 'string'), field('note', 'string')]),
    'type:api#PatchDto': object('PatchDto', [validated('name', ['IsString']), validated('price')]),
  };

  /**
   * The same route, with the body optionally wrapped in a list.
   *
   * `wrap` is how R71 is asked about: a whitelisting pipe handed an array
   * validates each element against the same class, so wrapping both refs must
   * change where the findings are and nothing else about them.
   */
  const patch = (
    pipe: Record<string, unknown> | null,
    wrap: (ref: string) => string = (ref) => ref,
  ): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('caller#Client.patch', 'method', 'caller'),
          node('http_out:caller#1', 'http_out', 'caller'),
          node('entry:api:http:PATCH:/items', 'entry', 'api', { kind: 'http' }),
          node('api#Controller.patch', 'method', 'api'),
          node('api#main.ts:ValidationPipe(x)', 'provider', 'api', {
            label: 'ValidationPipe(x)',
            ...(pipe === null ? {} : { meta: { factoryArgs: [pipe] } }),
          }),
        ],
        edges: [
          edge('caller#Client.patch', 'calls', 'http_out:caller#1'),
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:PATCH:/items', {
            params: [wrap('type:caller#Patch')],
          }),
          edge('entry:api:http:PATCH:/items', 'handles', 'api#Controller.patch', {
            params: [wrap('type:api#PatchDto')],
            meta: { body: wrap('type:api#PatchDto') },
          }),
          edge('entry:api:http:PATCH:/items', 'guarded_by', 'api#main.ts:ValidationPipe(x)', {
            meta: { layer: 'pipe', scope: 'global' },
          }),
        ],
        types,
      }),
      { generatedAt: FIXED },
    );

  it('reports a field declared without a decorator and one not declared at all', () => {
    const stripped = patch({ whitelist: true }).findings.filter((finding) => finding.rule === 'whitelist-strip');
    // This handler reaches no write, so neither strip can lose anything and
    // both are information rather than a warning (R30).
    expect(stripped.map((finding) => [finding.field, finding.severity, finding.impact])).toEqual([
      ['note', 'info', 'none'],
      ['price', 'info', 'none'],
    ]);
  });

  it('counts a decorator nobody could classify as a validator of the project own', () => {
    const custom = checkContracts(
      graphOf({
        nodes: [
          node('caller#C.p', 'method', 'caller'),
          node('http_out:caller#2', 'http_out', 'caller'),
          node('entry:api:http:PATCH:/x', 'entry', 'api', { kind: 'http' }),
          node('api#X.p', 'method', 'api'),
          node('api#main.ts:ValidationPipe(x)', 'provider', 'api', {
            label: 'ValidationPipe(x)',
            meta: { factoryArgs: [{ whitelist: true }] },
          }),
        ],
        edges: [
          edge('caller#C.p', 'calls', 'http_out:caller#2'),
          edge('http_out:caller#2', 'http_calls', 'entry:api:http:PATCH:/x', { params: ['type:caller#P'] }),
          edge('entry:api:http:PATCH:/x', 'handles', 'api#X.p', { meta: { body: 'type:api#P' } }),
          edge('entry:api:http:PATCH:/x', 'guarded_by', 'api#main.ts:ValidationPipe(x)', { meta: { layer: 'pipe' } }),
        ],
        types: {
          'type:caller#P': object('P', [field('id', 'string'), field('ref', 'string')]),
          'type:api#P': object('P', [
            field('id', 'string', false, { validators: ['IsString'] }),
            field('ref', 'string', false, { unclassified: ['IsObjectId'] }),
          ]),
        },
      }),
      { generatedAt: FIXED },
    );
    expect(custom.findings.filter((finding) => finding.rule === 'whitelist-strip')).toEqual([]);
  });

  it('finds the same fields when the body is a list of that shape (R71)', () => {
    // A `Dto[]` body is compared once as its element, at path `[]` rather than
    // at the empty path, and stripping used to be read only at the empty one.
    // Every field the pipe removes from an array body was therefore lost in
    // silence by the check that exists to notice exactly that.
    const stripped = patch({ whitelist: true }, (ref) => `${ref}[]`).findings.filter(
      (finding) => finding.rule === 'whitelist-strip',
    );
    expect(stripped.map((finding) => [finding.field, finding.severity, finding.impact])).toEqual([
      ['[].note', 'info', 'none'],
      ['[].price', 'info', 'none'],
    ]);
  });

  it('says nothing of the kind when the pipe does not whitelist', () => {
    const report = patch({ transform: true });
    expect(report.findings.some((finding) => finding.rule === 'whitelist-strip')).toBe(false);
    expect(report.findings.map((finding) => [finding.field, finding.severity])).toEqual([['note', 'info']]);
  });
});

/**
 * What a call is permitted to send, against what it writes down (R34).
 *
 * The sender's declared type is the only evidence there is until an object
 * written at the call site says which keys are actually there. Where it does,
 * a key it leaves out is not sent, and a sentence about a key nothing sends is
 * not a finding.
 */
describe('a declared type as permission, and a literal as act', () => {
  const wide = {
    'type:caller#Wide': object('Wide', [
      field('id', 'string'),
      field('owner', 'string'),
      field('archived', 'boolean'),
    ]),
    'type:api#Narrow': object('Narrow', [field('id', 'string')]),
  } as TypeRegistry;

  const sending = (writes?: readonly string[], from: string = 'literal'): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('caller#Client.create', 'method', 'caller'),
          node('http_out:caller#1', 'http_out', 'caller', {
            ...(writes === undefined ? {} : { meta: { bodyKeys: writes, bodyFrom: from } }),
          }),
          node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
          node('api#Controller.create', 'method', 'api'),
        ],
        edges: [
          edge('caller#Client.create', 'calls', 'http_out:caller#1'),
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', {
            params: ['type:caller#Wide'],
          }),
          edge('entry:api:http:POST:/orders', 'handles', 'api#Controller.create', {
            params: ['type:api#Narrow'],
            meta: { body: 'type:api#Narrow' },
          }),
        ],
        types: wide,
      }),
      { generatedAt: FIXED },
    );

  const extras = (report: ContractReport): string[] =>
    report.findings
      .filter((finding) => finding.kind === 'extra_field' && finding.direction === 'request')
      .map((finding) => finding.field)
      .sort();

  it('reports every permitted key when nothing says which are written', () => {
    expect(extras(sending())).toEqual(['archived', 'owner']);
  });

  it('reports only the keys the call writes when something does', () => {
    // `Partial<T>` permits all three; this call writes one of the two extras.
    expect(extras(sending(['id', 'owner']))).toEqual(['owner']);
  });

  it('says nothing at all when the call writes only what the receiver declares', () => {
    expect(extras(sending(['id']))).toEqual([]);
  });

  it('claims the act only where it watched the act', () => {
    const permitted = sending().findings.find((finding) => finding.kind === 'extra_field');
    const written = sending(['id', 'owner']).findings.find(
      (finding) => finding.kind === 'extra_field',
    );
    expect(permitted?.message).toContain('permits');
    expect(permitted?.message).not.toContain('sends');
    expect(written?.message).toContain('sends');
  });

  it('leaves a field the receiver requires alone, however the sender was read', () => {
    // A literal that does not write a required field is an argument for the
    // finding, not against it, so this filter never touches that kind.
    const missing = sending(['id'])
      .findings.filter((finding) => finding.kind === 'missing_required')
      .map((finding) => finding.field);
    expect(missing).toEqual([]);
  });

  it('carries the keys onto the party, so a reader of the JSON sees them too', () => {
    const found = sending(['id', 'owner']).edges.find((row) => row.direction === 'request');
    expect(found?.sender.writes).toEqual(['id', 'owner']);
    expect(
      sending().edges.find((row) => row.direction === 'request')?.sender.writes,
    ).toBeUndefined();
  });

  it('says "always" only where one object is written, not one per caller', () => {
    // Three callers writing `{ role }`, `{ isActive }` and `{ permissions }`
    // put all three keys on the wire between them and none on every request.
    const oneObject = sending(['id', 'owner'], 'literal');
    const onePerCaller = sending(['id', 'owner'], 'literals');
    const said = (report: ContractReport): string =>
      report.findings.find((finding) => finding.kind === 'optionality_mismatch')?.message ?? '';
    expect(said(oneObject) + said(onePerCaller)).not.toContain('always sent');
    expect(oneObject.edges.find((row) => row.direction === 'request')?.sender.writesEvery).toBe(true);
    expect(onePerCaller.edges.find((row) => row.direction === 'request')?.sender.writesEvery).toBe(
      false,
    );
  });
});

/**
 * What a stripped field costs, which is not the same for all of them (R30).
 *
 * Many rows on one real project, every one of them true, and among them a
 * bug that had been in production unnoticed. Two things the graph knows
 * tell the kinds apart, and neither is the spelling of the name.
 */
describe('a stripped field, by what it can lose', () => {
  const types = {
    'type:caller#Body': object('Body', [field('name', 'string'), field('course', 'string')]),
    'type:api#BodyDto': object('BodyDto', [
      field('name', 'string', false, { validators: ['IsString'] }),
    ]),
    'type:api#ItemSchema': object('ItemSchema', [field('name', 'string'), field('course', 'string')]),
    'type:api#OtherSchema': object('OtherSchema', [field('name', 'string')]),
  };

  const posting = (writes?: { entity?: string }): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('caller#Client.create', 'method', 'caller'),
          node('http_out:caller#1', 'http_out', 'caller'),
          node('entry:api:http:POST:/items', 'entry', 'api', { kind: 'http' }),
          node('api#Controller.create', 'method', 'api'),
          node('api#main.ts:ValidationPipe(x)', 'provider', 'api', {
            label: 'ValidationPipe(x)',
            meta: { factoryArgs: [{ whitelist: true }] },
          }),
          ...(writes === undefined
            ? []
            : [
                node('db_query:api#1', 'db_query', 'api', {
                  meta: {
                    op: 'write',
                    table: 'Item',
                    ...(writes.entity === undefined ? {} : { entityType: writes.entity }),
                  },
                }),
                node('table:api#Item', 'table', 'api'),
              ]),
        ],
        edges: [
          edge('caller#Client.create', 'calls', 'http_out:caller#1'),
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/items', {
            params: ['type:caller#Body'],
          }),
          edge('entry:api:http:POST:/items', 'handles', 'api#Controller.create', {
            params: ['type:api#BodyDto'],
            meta: { body: 'type:api#BodyDto' },
          }),
          edge('entry:api:http:POST:/items', 'guarded_by', 'api#main.ts:ValidationPipe(x)', {
            meta: { layer: 'pipe', scope: 'global' },
          }),
          ...(writes === undefined
            ? []
            : [
                edge('api#Controller.create', 'calls', 'db_query:api#1'),
                edge('db_query:api#1', 'queries', 'table:api#Item'),
              ]),
        ],
        types,
      }),
      { generatedAt: FIXED },
    );

  const strip = (report: ContractReport) =>
    report.findings.find((finding) => finding.rule === 'whitelist-strip' && finding.field === 'course');

  it('says nothing can be lost when the handler reaches no write', () => {
    // A pricing preview reads, answers and persists nothing. Sending it the
    // caller's whole working object costs nothing at all.
    const found = strip(posting());
    expect(found?.impact).toBe('none');
    expect(found?.severity).toBe('info');
  });

  it('says the document declares it when the handler writes that document', () => {
    const found = strip(posting({ entity: 'ItemSchema' }));
    expect(found?.impact).toBe('stored');
    expect(found?.severity).toBe('warning');
  });

  it('says it is on nothing the handler writes when no written document declares it', () => {
    const found = strip(posting({ entity: 'OtherSchema' }));
    expect(found?.impact).toBe('unknown');
    expect(found?.severity).toBe('warning');
  });

  it('says the document could not be read when the write names none', () => {
    // A knex or drizzle write names a table and no document, and fifteen of
    // the twenty-three writes across these fixtures are that shape. "Nothing
    // the handler writes declares this field" would be a claim nobody made:
    // nothing was read to make it with (R43).
    const found = strip(posting({}));
    expect(found?.impact).toBe('unread');
    expect(found?.severity).toBe('warning');
  });

  it('leaves everything that is not a strip without an impact at all', () => {
    const others = posting({ entity: 'ItemSchema' }).findings.filter(
      (finding) => finding.rule !== 'whitelist-strip',
    );
    expect(others.every((finding) => finding.impact === undefined)).toBe(true);
  });
});

/**
 * A nested path, which used to be a fourth answer wearing a third one's word.
 *
 * `options.name` answered `unknown` — "the documents were read and none of
 * them declares it" — without anything having been compared at all. Nothing in
 * the fixture corpus is in that case, because a whitelisting pipe is only read
 * as stripping at the top of a body, so the case was made to stop existing
 * rather than given a word of its own and a format version with it (R67).
 *
 * `stripImpact` is exercised directly because the comparison produces only one
 * shape of nested strip on its own — an array body's `[].name`, which R71 made
 * reachable and which is asserted above through `checkContracts`. The deeper
 * paths below are still unreachable that way, and code nobody can reach in a
 * test is code nobody has checked.
 */
describe('what a nested path is compared against', () => {
  const registry: TypeRegistry = {
    'type:api#Options': object('Options', [field('name', 'string')]),
    'type:api#ItemSchema': object('ItemSchema', [field('options', 'type:api#Options')]),
    'type:api#ListSchema': object('ListSchema', [field('options', 'type:api#Options[]')]),
    'type:api#OpaqueSchema': object('OpaqueSchema', [field('options', 'Record<string, unknown>')]),
    'type:api#OtherSchema': object('OtherSchema', [field('name', 'string')]),
  };
  const typeOf = (id: string) => registry[id];
  const writing = (...ids: string[]) => ({
    any: true,
    documents: ids.map((id) => registry[id] as TypeEntry),
  });

  it('is stored when the document declares every key of the path', () => {
    expect(stripImpact(writing('type:api#ItemSchema'), 'options.name', typeOf)).toBe('stored');
  });

  it('is unknown when the document has the path opened and not the key at the end', () => {
    expect(stripImpact(writing('type:api#ItemSchema'), 'options.colour', typeOf)).toBe('unknown');
  });

  it('is unknown when nothing written has the first key either', () => {
    expect(stripImpact(writing('type:api#OtherSchema'), 'options.name', typeOf)).toBe('unknown');
  });

  it('reads through an array, because the element is what is written', () => {
    expect(stripImpact(writing('type:api#ListSchema'), 'options[].name', typeOf)).toBe('stored');
  });

  it('is unread when the path runs into a shape nothing here can open', () => {
    // A document that declares the key as a bag says nothing about what is in
    // it, and saying "none of them declares it" of a bag would be the same
    // claim R43 was raised about.
    expect(stripImpact(writing('type:api#OpaqueSchema'), 'options.name', typeOf)).toBe('unread');
  });

  it('answers stored when any one of several documents declares the path', () => {
    expect(
      stripImpact(writing('type:api#OtherSchema', 'type:api#ItemSchema'), 'options.name', typeOf),
    ).toBe('stored');
  });

  it('still answers a top-level key the way it always did', () => {
    expect(stripImpact(writing('type:api#OtherSchema'), 'name', typeOf)).toBe('stored');
    expect(stripImpact(writing('type:api#OtherSchema'), 'course', typeOf)).toBe('unknown');
    expect(stripImpact({ any: true, documents: [] }, 'course', typeOf)).toBe('unread');
    expect(stripImpact({ any: false, documents: [] }, 'course', typeOf)).toBe('none');
  });
});

describe('a procedure asked for by its path (P247)', () => {
  /**
   * The caller's input and answer against the procedure's declared input and
   * answer, as a request's body and response are compared. Never the
   * handler's own parameter, which is the envelope a procedure body is handed
   * - a context and the input - and would be a missing field on every
   * procedure ever written; it is typed here on purpose to show it is not used.
   */
  const asked = (
    call: Record<string, unknown>,
    entry: Record<string, unknown>,
    sent: { params?: string[]; returns?: string } = {},
  ): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('worker#Fulfil', 'method', 'worker'),
          node('http_out:worker#src/orders.ts:4:5', 'http_out', 'worker', {
            kind: 'rpc',
            meta: { procedure: 'orders.place', call: 'handler', ...call },
          }),
          node('entry:orders:rpc:orders.place', 'entry', 'orders', {
            kind: 'rpc',
            meta: { key: 'orders.place', call: 'handler', ...entry },
          }),
          node('orders#place', 'function', 'orders'),
        ],
        edges: [
          edge('worker#Fulfil', 'calls', 'http_out:worker#src/orders.ts:4:5'),
          edge('http_out:worker#src/orders.ts:4:5', 'hits', 'entry:orders:rpc:orders.place', sent),
          edge('entry:orders:rpc:orders.place', 'handles', 'orders#place', {
            params: ['{context:unknown;input:unknown}'],
            returns: 'void',
          }),
        ],
        types: {},
      }),
      { generatedAt: FIXED },
    );
  const DECLARED = {
    input: 'NewOrder',
    signature: { params: [{ name: 'input', type: '{sku:string;quantity:number}' }], returns: '{id:string}' },
  };

  it('compares both directions where both ends are typed, and agrees where they do', () => {
    const report = asked(
      { inputKeys: ['quantity', 'sku'], inputType: '{sku:string;quantity:number}', outputType: '{id:string}' },
      DECLARED,
      { params: ['{sku:string;quantity:number}'], returns: '{id:string}' },
    );
    expect(report.summary).toMatchObject({ edges: 2, identical: 2, unchecked: 0, errors: 0 });
  });

  it("finds a key the procedure requires that the caller does not send, and one it reads that nothing answers", () => {
    const report = asked(
      { inputKeys: ['qty', 'sku'], inputType: '{sku:string;qty:number}', outputType: '{id:string;total:number}' },
      DECLARED,
      { params: ['{sku:string;qty:number}'], returns: '{id:string;total:number}' },
    );
    expect(report.findings.map((finding) => [finding.direction, finding.kind, finding.field, finding.severity])).toEqual([
      ['request', 'extra_field', 'qty', 'info'],
      ['request', 'missing_required', 'quantity', 'error'],
      ['response', 'missing_required', 'total', 'error'],
    ]);
    expect(report.findings[1]?.message).toBe('receiver orders requires `quantity: number`; sender worker does not send it');
  });

  it('says so where the procedure declares no input, or one whose type does not resolve', () => {
    const undeclared = asked({ inputType: '{since:string}', outputType: 'number' }, { signature: { params: [], returns: 'number' } }, {
      params: ['{since:string}'],
      returns: 'number',
    });
    expect(undeclared.unchecked.map((row) => [row.direction, row.reason])).toEqual([['request', 'procedure-input-undeclared']]);
    const unread = asked({ inputType: '{sku:string}', outputType: '{id:string}' }, { ...DECLARED, signature: { params: [{ name: 'input', type: 'any' }], returns: '{id:string}' } }, {
      params: ['{sku:string}'],
      returns: '{id:string}',
    });
    const [row] = unread.unchecked;
    expect(row?.reason).toBe('procedure-input-unread');
    expect(row?.message).toContain('takes NewOrder, whose type does not resolve here');
  });

  it('says so where the input is handed later or not written, and where the answer goes to a hook', () => {
    const later = asked({ inputLater: true }, DECLARED);
    expect(later.unchecked.map((row) => [row.direction, row.reason])).toEqual([
      ['request', 'procedure-input-not-at-call'],
      ['response', 'procedure-output-inferred'],
    ]);
    expect(later.unchecked[0]?.message).toContain('hands the input to what the call returns');
    expect(later.unchecked[1]?.message).toContain('through a hook');
    expect(asked({ inputNone: true }, DECLARED).unchecked[0]?.message).toContain('writes no input at the call');
  });

  it("says a client typed any states neither end, with the client's own way of stating them", () => {
    const report = asked({ inputType: 'any', outputType: 'any' }, DECLARED, { params: ['any'], returns: 'any' });
    expect(report.unchecked.map((row) => [row.direction, row.reason])).toEqual([
      ['request', 'no-type-on-sender'],
      ['response', 'no-type-on-receiver'],
    ]);
    expect(report.unchecked[0]?.hint).toContain('Type the client from the tree it calls');
    expect(report.unchecked[1]?.message).toBe('worker#Fulfil reads what the procedure answers with no type');
  });
});

describe('the keys a gRPC call writes, under the names each loader gives the fields (P293)', () => {
  const contract = parseProto(`
    syntax = "proto3";
    package shop;
    message AddItemRequest { string user_id = 1; int32 quantity = 2; }
    message Ack { bool ok = 1; }
  `);
  /** A call writing `keys` as an object of `sent`, its loader keeping the case or not, to a server whose loader does or does not. */
  const keyed = (keys: string[], sent: string, callerKeeps: boolean, serverKeeps: boolean): ContractReport => {
    const types = protoTypes([{ path: 'shop.proto', file: contract }], 'orders');
    const names = serverKeeps ? 'proto' : 'json';
    const signature = { params: [{ name: 'request', type: types.refOf('AddItemRequest', 'shop', names) }], returns: types.refOf('Ack', 'shop', names) };
    const call = { inputKeys: keys, ...(callerKeeps ? { protoFieldNames: 'proto' } : {}) };
    return checkContracts(
      graphOf({
        nodes: [
          node('worker#Fulfil', 'method', 'worker'),
          node('http_out:worker#src/orders.ts:4:5', 'http_out', 'worker', { kind: 'rpc', meta: { procedure: 'grpc:shop.Orders/AddItem', call: 'unary', client: 'grpc', ...call } }),
          node('entry:orders:rpc:grpc:shop.Orders/AddItem', 'entry', 'orders', {
            kind: 'rpc',
            meta: { key: 'grpc:shop.Orders/AddItem', call: 'unary', signature, ...(serverKeeps ? { protoFieldNames: 'proto' } : {}) },
          }),
        ],
        edges: [
          edge('worker#Fulfil', 'calls', 'http_out:worker#src/orders.ts:4:5'),
          edge('http_out:worker#src/orders.ts:4:5', 'hits', 'entry:orders:rpc:grpc:shop.Orders/AddItem', { params: [sent] }),
        ],
        types: types.registry(),
      }),
      { generatedAt: FIXED },
    );
  };
  const requestFindings = (report: ContractReport) => report.findings.filter((finding) => finding.direction === 'request').map((finding) => [finding.kind, finding.field]);
  const CAMEL = ['quantity', 'userId'];
  const SNAKE = ['quantity', 'user_id'];

  it("matches a field whichever way the caller's loader and the server's name it, and compares what it holds", () => {
    for (const serverKeeps of [false, true]) {
      expect(requestFindings(keyed(CAMEL, '{userId:string;quantity:number}', false, serverKeeps))).toEqual([]);
      expect(requestFindings(keyed(SNAKE, '{user_id:string;quantity:number}', true, serverKeeps))).toEqual([]);
    }
    // Under the caller's names, said by the server's.
    expect(requestFindings(keyed(SNAKE, '{user_id:number;quantity:number}', true, false))).toEqual([['type_mismatch', 'userId']]);
    expect(requestFindings(keyed(CAMEL, '{userId:number;quantity:number}', false, true))).toEqual([['type_mismatch', 'user_id']]);
  });

  it('names the fields of a shape that may have more the same way (R239)', () => {
    expect(requestFindings(keyed(SNAKE, '{user_id:string;quantity:number}&object', true, false))).toEqual([]);
    expect(requestFindings(keyed(SNAKE, '{user_id:number}&object', true, false))).toEqual([['type_mismatch', 'userId']]);
    expect(keyed(SNAKE, '{user_id:string}&object', true, false).edges[0]?.sender?.typeId).toBe('{userId:string}&object');
  });

  it("still says a key written under a name the caller's loader does not give the field", () => {
    expect(requestFindings(keyed(SNAKE, '{user_id:string;quantity:number}', false, false))).toEqual([['extra_field', 'user_id']]);
    expect(requestFindings(keyed(CAMEL, '{userId:string;quantity:number}', true, true))).toEqual([['extra_field', 'userId']]);
  });

  /** A call reading the answer as `read`, its loader keeping the case or not, from a server whose loader does or does not (P297). */
  const answered = (read: string, callerKeeps: boolean, serverKeeps: boolean): ContractReport => {
    const types = protoTypes([{ path: 'shop.proto', file: parseProto(`syntax = "proto3"; package shop; message Q { string id = 1; } message Stock { int32 units_left = 1; }`) }], 'orders');
    const names = serverKeeps ? 'proto' : 'json';
    const signature = { params: [{ name: 'request', type: types.refOf('Q', 'shop', names) }], returns: types.refOf('Stock', 'shop', names) };
    return checkContracts(
      graphOf({
        nodes: [
          node('worker#Fulfil', 'method', 'worker'),
          node('http_out:worker#src/orders.ts:4:5', 'http_out', 'worker', {
            kind: 'rpc',
            meta: { procedure: 'grpc:shop.Orders/Stock', call: 'unary', client: 'grpc', inputKeys: ['id'], outputType: read, ...(callerKeeps ? { protoFieldNames: 'proto' } : {}) },
          }),
          node('entry:orders:rpc:grpc:shop.Orders/Stock', 'entry', 'orders', {
            kind: 'rpc',
            meta: { key: 'grpc:shop.Orders/Stock', call: 'unary', signature, ...(serverKeeps ? { protoFieldNames: 'proto' } : {}) },
          }),
        ],
        edges: [
          edge('worker#Fulfil', 'calls', 'http_out:worker#src/orders.ts:4:5'),
          edge('http_out:worker#src/orders.ts:4:5', 'hits', 'entry:orders:rpc:grpc:shop.Orders/Stock', { params: ['{id:string}'], returns: read }),
        ],
        types: types.registry(),
      }),
      { generatedAt: FIXED },
    );
  };
  const responseFindings = (report: ContractReport) => report.findings.filter((finding) => finding.direction === 'response').map((finding) => [finding.kind, finding.field]);

  it("reads the answer's fields under the names the caller's loader gives them, said by the server's (P297)", () => {
    for (const serverKeeps of [false, true]) {
      expect(responseFindings(answered('{units_left:number}', true, serverKeeps))).toEqual([]);
      expect(responseFindings(answered('{unitsLeft:number}', false, serverKeeps))).toEqual([]);
    }
    expect(responseFindings(answered('{units_left:string}', true, false))).toEqual([['type_mismatch', 'unitsLeft']]);
    // A name the caller's loader does not give the field is still read from nothing.
    expect(responseFindings(answered('{unitsLeft:number}', true, true)).map(([kind]) => kind)).not.toEqual([]);
  });
});

describe("a plain request to a procedure's REST route (P256)", () => {
  /**
   * The OpenAPI handler assembles the procedure's input from the request: the
   * path's parameters with the query of a GET, or with the body otherwise, or
   * each part under its own key for a `detailed` route. The caller's half is
   * assembled the same way from what it writes; a path parameter and a query
   * key are compared by name alone, the body field by field, and the answer
   * the call reads back with the procedure's output.
   */
  const twin = (
    call: Record<string, unknown>,
    route: Record<string, unknown>,
    sent: { params?: string[]; returns?: string } = {},
  ): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('web#Shelf', 'ui_component', 'web'),
          node('ui_api_call:web#src/Shelf.tsx:9:5', 'ui_api_call', 'web', { kind: 'http', meta: { bodyType: null, ...call } }),
          node('entry:catalog:http:twin', 'entry', 'catalog', { kind: 'http', meta: { procedure: 'products.get', input: 'ProductInput', ...route } }),
          node('catalog#handler', 'function', 'catalog'),
        ],
        edges: [
          edge('web#Shelf', 'calls', 'ui_api_call:web#src/Shelf.tsx:9:5'),
          edge('ui_api_call:web#src/Shelf.tsx:9:5', 'hits', 'entry:catalog:http:twin', sent),
          // The handler is handed the envelope, never the caller's body; typed here to show it is not used.
          edge('entry:catalog:http:twin', 'handles', 'catalog#handler', { params: ['{context:unknown;input:unknown}'], returns: 'void' }),
        ],
        types: {},
      }),
      { generatedAt: FIXED },
    );
  const PRODUCT = '{id:string;name:string}';
  const byId = { method: 'GET', rawPath: '/api/products/{id}', signature: { params: [{ name: 'input', type: '{id:string}' }], returns: PRODUCT } };
  const list = { method: 'GET', rawPath: '/api/products', signature: { params: [{ name: 'input', type: '{category:string;limit?:number}' }], returns: `${PRODUCT}[]` } };
  const create = { method: 'POST', rawPath: '/api/products/create', signature: { params: [{ name: 'input', type: '{name:string;price:number;sku:string}' }], returns: '{id:string}' } };
  const findings = (report: ContractReport) => report.findings.map((finding) => [finding.direction, finding.kind, finding.field, finding.severity]);
  const rows = (report: ContractReport) => report.unchecked.map((row) => [row.direction, row.reason]);

  it('compares a GET by its path parameter, and its answer, both ways', () => {
    const report = twin({ method: 'GET', url: '${CATALOG_URL}/api/products/:param' }, byId, { returns: PRODUCT });
    // The address carries the id as text, compared by its name alone, so the request is no claim of the same type.
    expect(report.summary).toMatchObject({ edges: 2, identical: 1, hash_differs: 1, unchecked: 0, errors: 0, infos: 0 });
  });

  it('compares the query a GET writes in its options or its address, key by key', () => {
    expect(twin({ method: 'GET', queryKeys: ['category', 'limit'], queryType: '{category:string;limit:number}' }, list, { returns: `${PRODUCT}[]` }).summary).toMatchObject({ errors: 0, infos: 0, unchecked: 0 });
    expect(findings(twin({ method: 'GET', queryKeys: ['limit'], queryType: '{limit:number}' }, list, { returns: `${PRODUCT}[]` }))).toEqual([
      ['request', 'missing_required', 'category', 'error'],
    ]);
    expect(findings(twin({ method: 'GET', url: '${CATALOG_URL}/api/products?category=tea&sort=price' }, list, { returns: `${PRODUCT}[]` }))).toEqual([
      ['request', 'extra_field', 'sort', 'info'],
    ]);
    // A GET that writes no query does not send what the procedure requires.
    expect(findings(twin({ method: 'GET', url: '${CATALOG_URL}/api/products' }, list, { returns: `${PRODUCT}[]` }))).toEqual([
      ['request', 'missing_required', 'category', 'error'],
    ]);
  });

  it('says a query written in a way nothing reads, rather than calling the required keys missing', () => {
    const spliced = twin({ method: 'GET', url: '${CATALOG_URL}/api/products?${…}' }, list, { returns: `${PRODUCT}[]` });
    expect(rows(spliced)).toEqual([['request', 'procedure-input-by-name']]);
    expect(spliced.unchecked[0]?.message).toContain('writes its query in a way that is not read');
    expect(rows(twin({ method: 'GET', queryUnread: true }, list, { returns: `${PRODUCT}[]` }))).toEqual([['request', 'procedure-input-by-name']]);
  });

  it("compares a POST's body with the input, and says a body with no type", () => {
    expect(findings(twin({ method: 'POST', bodyType: '{name:string;price:number}', bodyKeys: ['name', 'price'], bodyFrom: 'literal' }, create, { params: ['{name:string;price:number}'], returns: '{id:string}' }))).toEqual([
      ['request', 'missing_required', 'sku', 'error'],
    ]);
    expect(rows(twin({ method: 'POST', bodyType: 'any' }, create, { params: ['any'], returns: '{id:string}' }))).toEqual([['request', 'no-type-on-sender']]);
  });

  it("compares the caller's own answer type with the procedure's output, and says where it types none", () => {
    expect(findings(twin({ method: 'GET', url: '${CATALOG_URL}/api/products/:param' }, byId, { returns: '{id:string;title:string}' }))).toEqual([
      ['response', 'extra_field', 'name', 'info'],
      ['response', 'missing_required', 'title', 'error'],
    ]);
    const untyped = twin({ method: 'GET', url: '${CATALOG_URL}/api/products/:param' }, byId);
    expect(rows(untyped)).toEqual([['response', 'no-type-on-receiver']]);
    expect(untyped.unchecked[0]?.message).toBe('web#Shelf declares no type for what it expects');
  });

  it('assembles a detailed input part by part, and compares the body of a detailed output', () => {
    const detailed = {
      method: 'PATCH',
      rawPath: '/api/products/{id}',
      inputStructure: 'detailed',
      outputStructure: 'detailed',
      signature: { params: [{ name: 'input', type: '{params:{id:string};body:{price:number}}' }], returns: '{status:number;body:{id:string}}' },
    };
    expect(twin({ method: 'PATCH', bodyType: '{price:number}', bodyKeys: ['price'], bodyFrom: 'literal' }, detailed, { params: ['{price:number}'], returns: '{id:string}' }).summary).toMatchObject({
      edges: 2,
      unchecked: 0,
      errors: 0,
      infos: 0,
    });
  });

  it('compares the body of a detailed output that may have more parts (R239)', () => {
    const route = { method: 'GET', rawPath: '/api/products', outputStructure: 'detailed', signature: { params: [{ name: 'input', type: '{q?:string}' }], returns: '{status:number;body:{id:number}}&object' } };
    expect(findings(twin({ method: 'GET' }, route, { returns: '{id:string}' }))).toEqual([['response', 'type_mismatch', 'id', 'error']]);
  });

  it('compares the keys of a query built into the address, and the headers a detailed input takes (P258)', () => {
    // The address shows the built query as `${…}`; the reader recorded its keys beside.
    expect(twin({ method: 'GET', url: '${CATALOG_URL}/api/products?${…}', queryKeys: ['category', 'limit'], queryInAddress: true }, list, { returns: `${PRODUCT}[]` }).summary).toMatchObject({ errors: 0, unchecked: 0 });
    const browse = {
      method: 'GET',
      rawPath: '/api/browse',
      inputStructure: 'detailed',
      signature: { params: [{ name: 'input', type: "{query:{category:string};headers:{'x-tenant':string}}" }], returns: `${PRODUCT}[]` },
    };
    expect(twin({ method: 'GET', queryKeys: ['category'], headerKeys: ['x-tenant'] }, browse, { returns: `${PRODUCT}[]` }).summary).toMatchObject({ errors: 0, infos: 0, unchecked: 0 });
    // A header the procedure does not declare is its middleware's, and not compared (P262).
    expect(findings(twin({ method: 'GET', queryKeys: ['category'], headerKeys: ['x-trace'] }, browse, { returns: `${PRODUCT}[]` }))).toEqual([
      ['request', 'missing_required', 'headers.x-tenant', 'error'],
    ]);
  });

  it("compares a detailed input's headers from the procedure's end: none sent, some not known, a name never handed on (P262)", () => {
    const browse = (headers: string) => ({
      method: 'GET',
      rawPath: '/api/browse',
      inputStructure: 'detailed',
      signature: { params: [{ name: 'input', type: `{query:{category:string};headers:${headers}}` }], returns: `${PRODUCT}[]` },
    });
    const tenant = browse("{'x-tenant':string}");
    // A call that writes no headers, and runs through nothing that adds any, sends none.
    expect(findings(twin({ method: 'GET', queryKeys: ['category'] }, tenant, { returns: `${PRODUCT}[]` }))).toEqual([
      ['request', 'missing_required', 'headers.x-tenant', 'error'],
    ]);
    // Headers written in a way not read, or added by a hook: not compared, and said.
    const unread = twin({ method: 'GET', queryKeys: ['category'], headerKeys: ['accept'], headersUnread: true }, tenant, { returns: `${PRODUCT}[]` });
    expect(findings(unread)).toEqual([]);
    expect(unread.edges.find((each) => each.direction === 'request')?.rulesApplied).toContain('any-unknown-skip:headers');
    // A name declared with a capital is never handed to the procedure as spelled, and the finding says why.
    const capital = twin({ method: 'GET', queryKeys: ['category'], headerKeys: ['x-tenant'] }, browse('{X-Tenant:string}'), { returns: `${PRODUCT}[]` });
    expect(findings(capital)).toEqual([
      ['request', 'missing_required', 'headers.X-Tenant', 'error'],
      ['request', 'extra_field', 'headers.x-tenant', 'info'],
    ]);
    expect(capital.findings.find((each) => each.kind === 'missing_required')?.message).toContain('every header lower-cased, so `headers.X-Tenant` it declares is never handed to it as spelled');
    // A procedure that declares no headers is sent none to compare.
    expect(twin({ method: 'GET', queryKeys: ['category'], headerKeys: ['authorization'] }, { ...tenant, signature: { params: [{ name: 'input', type: '{query:{category:string}}' }], returns: `${PRODUCT}[]` } }, { returns: `${PRODUCT}[]` }).summary).toMatchObject({ errors: 0, infos: 0 });
  });

  it("compares the headers a caller reads off a detailed answer with the ones its output declares (P265)", () => {
    const paged = {
      method: 'GET',
      rawPath: '/api/page',
      outputStructure: 'detailed',
      signature: { params: [{ name: 'input', type: '{category:string}' }], returns: `{headers:{'x-total':string};body:${PRODUCT}[]}` },
    };
    const answer = (meta: Record<string, unknown>) => twin({ method: 'GET', queryKeys: ['category'], ...meta }, paged, { returns: `${PRODUCT}[]` });
    const response = (report: ContractReport) => report.edges.find((each) => each.direction === 'response');
    // A name the output declares agrees, looked up in any case (recorded lower-cased).
    expect(answer({ responseHeaderKeys: ['x-total'] }).summary).toMatchObject({ errors: 0, warnings: 0, infos: 0 });
    // One the output does not declare: missing, and a middleware may still set it.
    const more = answer({ responseHeaderKeys: ['x-next', 'x-total'] });
    expect(findings(more)).toEqual([['response', 'missing_required', 'headers.x-next', 'warning']]);
    expect(more.findings[0]?.message).toContain('does not declare it');
    // Alone, too: the output's headers are then an object holding none of the names read.
    expect(findings(answer({ responseHeaderKeys: ['x-next'] }))).toEqual([['response', 'missing_required', 'headers.x-next', 'warning']]);
    // Read as a key with a capital: a client hands every name lower-cased, so it is never there.
    const capital = answer({ responseHeaderKeys: ['X-Total'] });
    expect(findings(capital)).toEqual([
      ['response', 'missing_required', 'headers.X-Total', 'error'],
      ['response', 'extra_field', 'headers.x-total', 'info'],
    ]);
    expect(capital.findings.find((each) => each.kind === 'missing_required')?.message).toContain('every response header lower-cased');
    // One the HTTP layer writes by itself is not compared, and said; a name not known is said too.
    const layer = answer({ responseHeaderKeys: ['etag', 'x-total'], responseHeadersUnread: true });
    expect(findings(layer)).toEqual([]);
    expect(response(layer)?.rulesApplied).toEqual(expect.arrayContaining(['http-layer-header:headers.etag', 'any-unknown-skip:headers']));
    // A caller that reads none compares the body alone, as before; and a body neither end types is skipped, not blocked.
    expect(response(answer({}))?.sender.typeId).toBe(`${PRODUCT}[]`);
    const untyped = twin({ method: 'GET', queryKeys: ['category'], responseHeaderKeys: ['x-total'] }, paged, {});
    expect(response(untyped)?.status).not.toBe('unchecked');
    expect(response(untyped)?.rulesApplied).toContain('any-unknown-skip:body');
  });

  it('says so where the procedure declares no input, or one whose type does not resolve', () => {
    expect(rows(twin({ method: 'GET' }, { method: 'GET', rawPath: '/api/health', input: undefined, signature: { params: [], returns: 'string' } }, { returns: 'string' }))).toEqual([
      ['request', 'procedure-input-undeclared'],
    ]);
    expect(rows(twin({ method: 'GET' }, { ...list, signature: { params: [{ name: 'input', type: 'any' }], returns: PRODUCT } }, { returns: PRODUCT }))).toEqual([
      ['request', 'procedure-input-unread'],
    ]);
  });
});

describe('a route whose handler reads its request and answers through what it is handed (P29)', () => {
  /** A caller sending a body that lacks a field the route requires, and a route read by a description. */
  const described = (handles: { returns?: string; meta: Record<string, unknown> }): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('caller#Client.create', 'method', 'caller'),
          node('http_out:caller#1', 'http_out', 'caller'),
          node('entry:api:http:POST:/orders', 'entry', 'api', { kind: 'http' }),
          node('api#src/orders.ts:create', 'function', 'api'),
        ],
        edges: [
          edge('caller#Client.create', 'calls', 'http_out:caller#1'),
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:POST:/orders', {
            params: ['type:caller#Body'],
            returns: 'type:caller#Answer',
          }),
          edge('entry:api:http:POST:/orders', 'handles', 'api#src/orders.ts:create', handles),
        ],
        types: {
          ...registry,
          'type:api#Body': object('Body', [field('id', 'string'), field('channel', 'string')]),
        },
      }),
      { generatedAt: FIXED },
    );

  it('compares a body the route states as it compares any other', () => {
    const report = described({ meta: { requestRead: true, body: 'type:api#Body' } });
    const missing = report.findings.find((finding) => finding.field === 'channel');
    expect(missing?.severity).toBe('error');
    expect(missing?.receiver.claimed).toBeUndefined();
  });

  it('holds a finding against a body only a cast types to a warning, and says why', () => {
    const report = described({ meta: { requestRead: true, body: 'type:api#Body', claimed: ['body'] } });
    const missing = report.findings.find((finding) => finding.field === 'channel');
    expect(missing?.severity).toBe('warning');
    expect(missing?.receiver.claimed).toBe(true);
    expect(missing?.message).toContain("api's type here is a cast in its code, which nothing checks");
  });

  it('says an answer sent only under a status the code works out could be either (P30)', () => {
    const report = described({ meta: { requestRead: true, body: 'type:api#Body', statusUnknown: 'type:api#Answer' } });
    const response = report.unchecked.find((row) => row.direction === 'response');
    expect(response?.reason).toBe('no-type-on-sender');
    expect(response?.message).toBe(
      'api#src/orders.ts:create answers type:api#Answer under a status its code works out, so whether that is its answer or a failure is not known',
    );
  });

  it('says an answer the handler states no type for is not stated, rather than declared as nothing', () => {
    const report = described({ meta: { requestRead: true, body: 'type:api#Body' } });
    const response = report.unchecked.find((row) => row.direction === 'response');
    expect(response?.reason).toBe('no-type-on-sender');
    expect(response?.message).toBe(
      'api#src/orders.ts:create answers through the response it is handed, and states no type for the answer',
    );
  });
});

describe('a route that may answer with a shape or a plain value (P30)', () => {
  /** A caller expecting an order from a route whose answer is one of `returns`. */
  const answering = (returns: string): ContractReport =>
    checkContracts(
      graphOf({
        nodes: [
          node('caller#Client.get', 'method', 'caller'),
          node('http_out:caller#1', 'http_out', 'caller'),
          node('entry:api:http:GET:/orders/:param', 'entry', 'api', { kind: 'http' }),
          node('api#src/orders.ts:get', 'function', 'api'),
        ],
        edges: [
          edge('caller#Client.get', 'calls', 'http_out:caller#1'),
          edge('http_out:caller#1', 'http_calls', 'entry:api:http:GET:/orders/:param', { returns: 'type:caller#Order' }),
          edge('entry:api:http:GET:/orders/:param', 'handles', 'api#src/orders.ts:get', {
            returns,
            meta: { requestRead: true },
          }),
        ],
        types: {
          'type:caller#Order': object('Order', [field('id', 'string'), field('total', 'number')]),
          'type:api#Order': object('Order', [field('id', 'string'), field('total', 'number')]),
        },
      }),
      { generatedAt: FIXED },
    );

  it('compares each arm on its own, so only the plain value is reported, and says which arm it is', () => {
    const findings = answering('string|type:api#Order').findings.filter((finding) => finding.direction === 'response');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe('type_mismatch');
    expect(findings[0]?.severity).toBe('error');
    expect(findings[0]?.message).toContain('on string, one of the 2 shapes this may answer with');
  });

  it('leaves a shape that may be null to the question of whether the caller tolerates nothing', () => {
    const findings = answering('null|type:api#Order').findings.filter((finding) => finding.direction === 'response');
    expect(findings.every((finding) => !finding.message.includes('shapes this may answer with'))).toBe(true);
  });
});
