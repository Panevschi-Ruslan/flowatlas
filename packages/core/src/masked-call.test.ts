import { describe, expect, it } from 'vitest';
import { bridgedBy, callKeyWithoutMark, MessageCalls, messageCallKey, nameMark } from './message-calls.js';
import { maskedCall } from './masked-call.js';

/** What a graph keeps of a call says no value that is written in it (R254). */
describe('what is called, without the values in it', () => {
  it.each<[string, string]>([
    ['this.client.publish', 'this.client.publish'],
    ["open({ password: 'hunter2' }).publish", "open({ password: '…' }).publish"],
    // Which quotes a text is in is no change.
    ['open("a\\"hunter2").publish', "open('…').publish"],
    ["open('it\\'s', \"hunter2\").publish", "open('…', '…').publish"],
    ['open(`hunter2 ${key("}")} ${`x`} hunter2`).publish', "open(`…${key('…')}…${`…`}…`).publish"],
    ['open(123456, 0xff, 1_000n, 1.5e3).publish', 'open(…, …, …, …).publish'],
    ['clients[3].v2.publish', 'clients[…].v2.publish'],
    ["open(/hunter2['/]/g).publish", 'open(/…/g).publish'],
    ['open(size / 2, "hunter2").publish', "open(size / …, '…').publish"],
    ["open(/* 'hunter2 */ key).publish", 'open( key).publish'],
    ["open(key // don't hunter2", 'open(key …'],
    // A slash behind these begins a pattern too, and a quote in one begins no text.
    ["open(() => { return /'/.test('hunter2') }).publish", "open(() => { return /…/.test('…') }).publish"],
    ["open(typeof /'/, 'hunter2').publish", "open(typeof /…/, '…').publish"],
    ["open(!/'/.test(key), 'hunter2').publish", "open(!/…/.test(key), '…').publish"],
    ["open(typeof /* a key */ /'/, 'hunter2').publish", "open(typeof  /…/, '…').publish"],
    // Or it may divide: all behind it is left out, unless no other slash could end a pattern.
    ["open(() => { if (key) /'/.test(key); return 'hunter2'; }).publish", 'open(() => { if (key) /…'],
    ["open(size(key) / 2, 'a/b', 'hunter2').publish", 'open(size(key) /…'],
    ["open(key++ / 2, 'a/b', 'hunter2').publish", 'open(key++ /…'],
    ["open(key! / 2, 'a/b', 'hunter2').publish", 'open(key! /…'],
    ["open(size(key) / 2, 'hunter2').publish", "open(size(key) / …, '…').publish"],
    ["open(size(key) / 2, 'a/b', 'hunter2')['publish']", "open(size(key) /…['publish']"],
    ["open(size.return / 2, 'a/b', 'hunter2').publish", "open(size.return / …, '…', '…').publish"],
    ["open(sizes[0] / 2, 'a/b', 'hunter2').publish", "open(sizes[…] / …, '…', '…').publish"],
    // Three quotes, where a language has them, hold one.
    ['open("""a"hunter2"b""", """hunter2\'""").publish', "open('…', '…').publish"],
    ["open('''it's hunter2''', '').publish", "open('…', '…').publish"],
    // Cut where the value was not over yet.
    ["open({ password: 'hunter2…", "open({ password: '…'"],
    // A method that is taken by its name is no value.
    ["open('hunter2')['publish']", "open('…')['publish']"],
    ['getattr(open(…), "publish")', 'getattr(open(…), "publish")'],
    ["open('publish').send", "open('…').send"],
    ["out['hunter2']", "out['…']"],
    ["import 'house-bus'", "import 'house-bus'"],
  ])('%s', (text, said) => {
    expect(maskedCall(text)).toBe(said);
    // One that is masked stays as it is, so a call kept before and one kept now are one.
    expect(maskedCall(said)).toBe(said);
  });

  it('is what a service keeps of its calls, in the places and in the keys of the others', () => {
    const statsOf = (secret: string, isLong = false) => {
      const calls = new MessageCalls();
      const callee = (at: number): string => `open(${isLong ? 'with.a.long.name.that.is.cut.within.what.it.is.handed, ' : ''}{ password: '${secret}' }).on${'x'.repeat(at)}.publish`;
      for (let at = 1; at <= 5; at += 1) calls.note({ end: 'publish', transport: 'nats', file: 'src/a.ts', line: at, column: 1, callee: callee(at) });
      calls.bridge({ package: 'house-relay', file: 'src/a.ts', line: 9, column: 1, callee: `make({ password: '${secret}' }).run`, ...bridgedBy([{ text: 'a' }, { text: 'b' }, { under: 'topic', text: secret }], new Map([['a', 'nats'], ['b', 'mqtt']]))! });
      return calls.stats([], []);
    };
    for (const isLong of [false, true]) {
      const [one, other] = [statsOf('hunter2', isLong), statsOf('hunter3-longer', isLong)];
      expect(JSON.stringify(one)).not.toContain('hunter');
      const [mine, its] = [one, other].map(({ messageCallsUnread }) => messageCallsUnread![0]!);
      expect(mine!.others).toHaveLength(2);
      // All that tells the two apart is a mark of two digits, at each place and in each key.
      const marked = [...mine!.at.map(({ valuesMark }) => valuesMark), ...mine!.others!.map((key) => key.split(':')[1])];
      expect(marked).toEqual(Array.from({ length: 5 }, () => expect.stringMatching(/^[0-9a-f]{2}$/) as unknown));
      const unmarked = (group: typeof mine) => ({ ...group, at: group!.at.map(({ valuesMark: _, ...place }) => place), others: group!.others!.map(callKeyWithoutMark) });
      expect(unmarked(mine)).toEqual(unmarked(its));
      expect(mine).not.toEqual(its);
    }
  });

  describe('and the one mark there is of what was left out', () => {
    const markIn = (callee: string, leftOut?: readonly string[]): string | undefined => {
      const calls = new MessageCalls();
      calls.note({ end: 'publish', transport: 'nats', file: 'a.ts', line: 1, callee, ...(leftOut === undefined ? {} : { leftOut }) });
      return calls.stats([], []).messageCallsUnread![0]!.at[0]!.valuesMark;
    };

    it.each<[string, string, string]>([
      ['a text', "open('stock').publish", "open('prices').publish"],
      ['the last of several', "open('a', 1, /b/).publish", "open('a', 1, /c/).publish"],
      ['a number', 'open(1).publish', 'open(2).publish'],
      ['one behind the place where the text is cut', `open(${'with.a.long.name, '.repeat(6)}'stock').publish`, `open(${'with.a.long.name, '.repeat(6)}'prices').publish`],
      ['the order of two', "open('a', 'b').publish", "open('b', 'a').publish"],
    ])('changes with %s', (_, one, other) => {
      expect(markIn(one)).toMatch(/^[0-9a-f]{2}$/);
      expect(markIn(one)).not.toBe(markIn(other));
    });

    it('is of what the reader left out of the text too, and is not there where nothing was', () => {
      expect(markIn('open(…).publish', ['stock'])).not.toBe(markIn('open(…).publish', ['prices']));
      expect(markIn('client.publish')).toBeUndefined();
      expect(markIn('client./* why */publish')).toBeUndefined();
    });

    it('is one for any number of values', () => {
      expect(markIn(`open(${Array.from({ length: 40 }, (_, i) => `'v${i}'`).join(', ')}).publish`)).toHaveLength(2);
    });

    it.each<[string, (host: number, password: string) => string]>([
      ['in a record', (host, password) => `open('host-${host}', { password: '${password}' }).publish`],
      ['in a template', (host, password) => `open(\`host-${host}/\${key('${password}')}\`).publish`],
      ['behind a slash that may be either', (host, password) => `open(size(key) / 2, 'host-${host}/a', '${password}').publish`],
      ['in a comment', (host, password) => `open(key // host-${host} '${password}'`],
    ])('says of one password no more in ten calls than in one, whatever is beside it: %s', (_, callOf) => {
      const [hosts, right] = [Array.from({ length: 10 }, (_each, i) => i), 'pw-7345'];
      const marksOf = (password: string): string[] => hosts.map((host) => markIn(callOf(host, password))!);
      const [seen, alone] = [marksOf(right), nameMark(right)];
      const candidates = Array.from({ length: 5000 }, (_each, i) => `pw-${i + 5000}`);
      const left = candidates.filter((each) => marksOf(each).every((mark, i) => mark === seen[i]));
      expect(left).toEqual(candidates.filter((each) => nameMark(each) === alone));
      expect(left.length).toBeGreaterThan(5);
    });

    it('is the same for a text in the other quotes', () => {
      expect(markIn('open("stock").publish')).toBe(markIn("open('stock').publish"));
      expect(markIn("open('5').publish")).not.toBe(markIn('open(5).publish'));
    });

    it('is worked out where an earlier version kept the text as it was written', () => {
      const keyOf = (call: string, valuesMark?: string): string => messageCallKey({ file: 'a.ts', call, ...(valuesMark === undefined ? {} : { valuesMark }) });
      const [written, masked] = ["open({ password: 'hunter2' }).publish", "open({ password: '…' }).publish"];
      expect(keyOf(written)).toBe(keyOf(masked, markIn(written)));
      expect(keyOf(written)).not.toBe(keyOf(masked, markIn("open({ password: 'hunter3' }).publish")));
      // Without a mark a text that is masked says nothing of what was there.
      for (const call of [masked, 'open(…).publish', "open({ password: '……", 'open(key, …', 'open(size(key) /…']) expect(keyOf(call), call).toBe(callKeyWithoutMark(keyOf(call)));
      expect(callKeyWithoutMark(keyOf(written))).toBe(keyOf(masked));
      expect(callKeyWithoutMark(keyOf(written))).not.toBe(keyOf('open(key).publish'));
    });
  });

  it('keeps of a text that may name a channel too little to find it by', () => {
    const marks = new Set(Array.from({ length: 5000 }, (_, i) => nameMark(`word-${i}`)));
    expect(marks.size).toBe(256);
    expect(nameMark('stock')).toBe(nameMark('stock'));
  });
});
