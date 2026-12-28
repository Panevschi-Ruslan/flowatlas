import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { randomProgram } from './__fixtures__/random-program.js';
import { Asking, STEPS, type Keep } from './asking.js';
import { extractPythonRepo, type PythonReading } from './index.js';

/**
 * The work a value may take (P439), counted in steps: a test that measures
 * time says something of the machine.
 */

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-asking-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const read = (source: string): PythonReading => {
  writeFileSync(join(scratch, 'requirements.txt'), 'httpx\npydantic==2.11.0\n');
  writeFileSync(join(scratch, 'main.py'), `${source}\n`);
  return extractPythonRepo({ rootDir: scratch, service: 'catalog' });
};
const urls = ({ graph }: PythonReading): readonly unknown[] => graph.nodes.filter(({ type }) => type === 'http_out').map(({ meta }) => meta?.['url']);

describe('one question', () => {
  it('has no answer where it runs out of steps, and none of what was worked out by then', () => {
    const asking = new Asking();
    const steps: number[] = [];
    const endless = (): string => {
      for (;;) {
        asking.spend();
        steps.push(1);
      }
    };
    expect(asking.ask(() => `half ${endless()}`, 'nothing')).toBe('nothing');
    expect(steps).toHaveLength(STEPS);
    expect(asking).toMatchObject({ taken: STEPS, most: STEPS, ranOut: 1 });
    expect(asking.ask(() => 'the next', 'nothing')).toBe('the next');
  });

  it('leaves nothing for any other once there are no steps for the whole service', () => {
    const asking = new Asking();
    asking.grow(10);
    while (!asking.isOver) asking.ask(() => asking.spend(1_000), undefined);
    expect(asking.taken).toBe(asking.limit);
    expect(asking.ask(() => 'one more', 'nothing')).toBe('nothing');
  });

  it('keeps what it works out, but for what rests on something that is not known yet', () => {
    const asking = new Asking();
    const known: Keep<string, string> = new Map();
    const runs: string[] = [];
    const of = (name: string): string =>
      asking.kept(
        known,
        name,
        () => {
          runs.push(name);
          return name === 'ring' ? `ring(${of('back')} ${of('own')})` : name === 'back' ? `back(${of('ring')})` : name;
        },
        '?',
      );
    expect(asking.ask(() => of('ring'), '')).toBe('ring(back(?) own)');
    expect([...known.keys()]).toEqual(['ring', 'own']);
    expect(asking.ask(() => of('back'), '')).toBe('back(ring(back(?) own))');
    expect(runs).toEqual(['ring', 'back', 'own', 'back']);
  });

  it('forgets what it was in the middle of where it ran out', () => {
    const asking = new Asking();
    const known: Keep<string, string> = new Map();
    const of = (steps: number): string =>
      asking.kept(
        known,
        'a',
        () => {
          asking.spend(steps);
          return 'read';
        },
        '?',
      );
    expect(asking.ask(() => of(STEPS + 1), 'nothing')).toBe('nothing');
    expect(asking.ask(() => of(1), 'nothing')).toBe('read');
  });
});

describe('a value that depends on itself', () => {
  const turn = (one: string, two: string): string =>
    `    def rotate_${one}(self):\n        top = self.${two}\n        self.${two} = top.${one}\n        top.${one} = self\n        self.height = 1 + max(self.left.height, self.right.height)\n        top.height = 1 + max(top.left.height, top.right.height)\n        return top\n`;
  const grow = (one: string, two: string): string =>
    `        if self.${one}.height > self.${two}.height + 1:\n            if key > self.${one}.key:\n                self.${one} = self.${one}.rotate_${one}()\n            return self.rotate_${two}()\n`;
  const TREE = `import httpx\nclass Node:\n    def __init__(self, key):\n        self.key = key\n        self.left = None\n        self.right = None\n        self.height = 1\n${turn('left', 'right')}${turn('right', 'left')}    def insert(self, key):\n        if key < self.key:\n            self.left = self.left.insert(key) if self.left else Node(key)\n        else:\n            self.right = self.right.insert(key) if self.right else Node(key)\n        self.height = 1 + max(self.left.height, self.right.height)\n${grow('left', 'right')}${grow('right', 'left')}        return self\n`;
  const PLAIN = 'class Remote:\n    url = "http://orders:3000"\ndef go():\n    return httpx.get(Remote().url)';

  it.each<[string, string, string]>([
    ['a name nobody reads is set on a side of it', `    def fill(self, options):\n        for name, value in options.items():\n            setattr(self.left, name, value)\n${PLAIN}`, 'http://orders:3000'],
    ['an attribute is set on a side of it', `    def point(self, url):\n        self.left.url = url\n${PLAIN}`, 'http://orders:3000'],
    ['one is made and asked', 'root = Node(1).insert(2)\ndef go():\n    return httpx.get(f"http://orders:3000/keys/{root.key}")', 'http://orders:3000/keys/${…}'],
    ['it asks itself', '    def ask(self):\n        return httpx.get(f"http://orders:3000/keys/{self.left.key}")', 'http://orders:3000/keys/${…}'],
  ])('is read in few steps in a tree where %s', (_, more, url) => {
    const reading = read(`${TREE}${more}`);
    expect(urls(reading)).toEqual([url]);
    expect(reading.work.most).toBeLessThan(200);
    expect(reading.work.ranOut).toBe(0);
  });

  it('is read in few steps in a sum over many answers', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `    data = httpx.get("http://orders:3000/a${i}").json()\n    total = total + data["n"]\n    if total > ${i}:\n        print(total)\n`).join('');
    const reading = read(`import httpx\ndef go():\n    total = 0\n${lines}`);
    expect(urls(reading)).toHaveLength(200);
    expect(reading.work.taken).toBeLessThan(10_000);
  });

  it('is read in few steps where it is added to in many branches', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `    if flag == ${i}:\n        url += "/${i}"\n`).join('');
    const reading = read(`import httpx\ndef go(flag):\n    url = "http://orders:3000"\n${lines}    return httpx.get(url)`);
    expect(urls(reading)).toEqual([null]);
    expect(reading.work.taken).toBeLessThan(5_000);
  });

  it('is not read where it grows past any address', () => {
    const grown = (steps: number): string => {
      const lines = Array.from({ length: steps }, (_, i) => `    a${i + 1} = f"${`{a${i}}`.repeat(8)}"\n`).join('');
      return `import httpx\ndef go():\n    a0 = "/a"\n${lines}    return httpx.get(f"http://orders:3000{a${steps}}")`;
    };
    expect(urls(read(grown(2)))).toEqual([`http://orders:3000${'/a'.repeat(64)}`]);
    expect(urls(read(grown(5))).map((url) => String(url).length < 100)).toEqual([true]);
  });

  it('takes no more steps than there are, whatever the program', () => {
    const over: string[] = [];
    let most = 0;
    for (let seed = 0; seed < 150; seed += 1) {
      const { work, graph } = read(randomProgram(seed));
      most = Math.max(most, work.taken);
      if (work.most > STEPS || work.taken > work.limit) over.push(`${seed}: ${work.taken}`);
      // The part of the program that is plain is read, whatever is around it.
      if (!graph.nodes.some(({ meta, file, line }) => file === 'main.py' && meta?.['host'] === 'orders:3000' && line !== undefined)) over.push(`${seed}: not read`);
    }
    expect(over).toEqual([]);
    expect(most).toBeLessThan(60_000);
  }, 60_000);

  it('gives a row, and no part of an address, where it runs out', () => {
    // Each of 20 functions gives back what one of twelve others does, handed a longer list each time.
    const functions = Array.from({ length: 20 }, (_, i) => `def pick${i}(a):\n    return ${Array.from({ length: 12 }, (_unused, j) => `pick${(i + j + 1) % 20}([a, ${j}])`).join(' or ')}\n`).join('');
    const reading = read(`import httpx\n${functions}def go(a):\n    return httpx.get("http://orders:3000" + pick0(a))\ndef plain():\n    return httpx.get("http://orders:3000/plain")`);
    expect(reading.work).toMatchObject({ most: STEPS, ranOut: 1 });
    expect(urls(reading)).toEqual([null, 'http://orders:3000/plain']);
    expect(reading.graph.unresolved.map(({ message }) => message)).toEqual([expect.stringContaining('depends on itself in more ways than this goes through')]);
  });

  it('says how many requests were not looked at where the whole service runs out', () => {
    const one = (at: number): string => `${Array.from({ length: 20 }, (_, i) => `def pick${at}_${i}(a):\n    return ${Array.from({ length: 12 }, (_unused, j) => `pick${at}_${(i + j + 1) % 20}([a, ${j}])`).join(' or ')}\n`).join('')}def go${at}(a):\n    return httpx.get("http://orders:3000" + pick${at}_0(a))\n`;
    const reading = read(`import httpx\n${Array.from({ length: 40 }, (_, at) => one(at)).join('')}`);
    expect(reading.work.taken).toBeLessThanOrEqual(reading.work.limit);
    expect(urls(reading).every((url) => url === null)).toBe(true);
    expect(reading.graph.unresolved.filter(({ message = '' }) => /requests were not looked for in \d+ of its 840 functions/.test(message))).toHaveLength(1);
  }, 60_000);
});
