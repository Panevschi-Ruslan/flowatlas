import { describe, expect, it } from 'vitest';
import { comparePlaces, edgeKeyOf, findingKey, lineFreeKey, placeOfFinding, withoutLine } from './key.js';
import type { ContractFinding } from './types.js';

/**
 * The identity of a finding: in one graph, and across two versions of the
 * code, where a line that moved must not be in it.
 */

const finding = (over: Partial<ContractFinding> = {}): ContractFinding => ({
  severity: 'error',
  kind: 'missing_required',
  edge: { from: 'a', to: 'b', type: 'http_calls' },
  edgeKey: 'a|http_calls|b',
  direction: 'request',
  sender: { service: 'one', typeId: 'type:one#A', symbol: 'one#A.m' },
  receiver: { service: 'two', typeId: 'type:two#A', symbol: 'two#B.n' },
  typeId: 'type:two#A',
  field: 'channel',
  expected: 'string',
  actual: null,
  rule: null,
  message: 'receiver two requires `channel: string`; sender one does not send it',
  ignored: false,
  ignoredBy: null,
  ...over,
});

describe('the key of a finding', () => {
  it('is made of where, which half, what kind, whose type and which field', () => {
    expect(findingKey(finding())).toBe(
      'a|http_calls|b|request|missing_required|type:two#A|channel',
    );
  });

  it('survives a reworded message', () => {
    expect(findingKey(finding({ message: 'something else entirely' }))).toBe(
      findingKey(finding()),
    );
  });

  it('does not name the functions the two ends stand in', () => {
    expect(
      findingKey(
        finding({ sender: { service: 'one', typeId: 'type:one#A', symbol: 'one#A.m2' } }),
      ),
    ).toBe(findingKey(finding()));
  });

  it('changes when the field does', () => {
    expect(findingKey(finding({ field: 'other' }))).not.toBe(findingKey(finding()));
  });

  it('changes when the half of the exchange does', () => {
    expect(findingKey(finding({ direction: 'response' }))).not.toBe(findingKey(finding()));
  });
});

describe('the key of a finding across two versions of the code', () => {
  const called = (line: number, over: Partial<ContractFinding> = {}): ContractFinding => {
    const edge = { from: `http_out:one#src/a.ts:${line}:5`, to: 'entry:two:http:GET:/files@2/:param', type: 'http_calls' };
    return finding({ edge, edgeKey: edgeKeyOf(edge), ...over });
  };

  it('has no line, and says the functions the two ends stand in', () => {
    expect(lineFreeKey(called(14))).toBe('http_out:one#src/a.ts|http_calls|entry:two:http:GET:/files@2/:param|request|missing_required|type:two#A|channel|one#A.m|two#B.n');
    expect(lineFreeKey(called(99))).toBe(lineFreeKey(called(14)));
    const elsewhere = called(14, { sender: { service: 'one', typeId: 'type:one#A', symbol: 'one#A.other' } });
    expect(lineFreeKey(elsewhere)).not.toBe(lineFreeKey(called(14)));
  });

  it('holds each further value of one publish apart', () => {
    const one = called(14);
    expect(lineFreeKey({ ...one, edgeKey: `${one.edgeKey}#2` })).not.toBe(lineFreeKey(one));
  });

  it.each([
    ['http_out:shop#src/a.ts:14:5', 'http_out:shop#src/a.ts'],
    ['db_query:shop#src/a.ts:14:5@2', 'db_query:shop#src/a.ts'],
    ['shop#src/app.ts:POST /checkout@14', 'shop#src/app.ts:POST /checkout'],
    ['shop#src/app.ts:register(arg 0)@62.start', 'shop#src/app.ts:register(arg 0).start'],
    ['shop#src/app.ts:<anonymous@9>', 'shop#src/app.ts:<anonymous>'],
    ['consumer:shop#src/icon@2.ts:Orders.take', 'consumer:shop#src/icon@2.ts:Orders.take'],
    ['entry:shop:http:GET:/files@2', 'entry:shop:http:GET:/files@2'],
    ['channel:orders@2', 'channel:orders@2'],
  ])('takes the line out of %s', (id, without) => {
    expect(withoutLine(id)).toBe(without);
  });

  it('puts two in the order they are written in, as numbers', () => {
    const lines = (...all: number[]): string[] => all.map((line) => called(line)).sort((a, b) => comparePlaces(placeOfFinding(a), placeOfFinding(b))).map(({ edge }) => edge.from.split(':')[2] ?? '');
    expect(lines(100, 9, 14)).toEqual(['9', '14', '100']);
  });
});

describe('the key of an edge', () => {
  it('is `from|type|to`, which is what diff keys on as well', () => {
    expect(edgeKeyOf({ from: 'a', type: 'hits', to: 'b' })).toBe('a|hits|b');
  });
});
