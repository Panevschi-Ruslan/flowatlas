/**
 * Programs made of the forms that make a value depend on itself (P439):
 * attributes that hold each other in a ring, functions that run inside
 * themselves, and names given again in branches and loops. The same number
 * gives the same program.
 */

/** Numbers from 0 up to 1, the same for the same seed. */
const numbersOf = (seed: number): (() => number) => {
  let state = seed + 0x6d2b79f5;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const FIELDS = ['left', 'right', 'up', 'url', 'rest'];

export const randomProgram = (seed: number): string => {
  const next = numbersOf(seed);
  const upTo = (most: number): number => Math.floor(next() * most);
  const one = <T>(all: readonly T[]): T => all[upTo(all.length)] as T;
  const classes = Array.from({ length: 1 + upTo(4) }, (_, i) => `Node${i}`);
  const methods = Array.from({ length: 2 + upTo(4) }, (_, i) => `move${i}`);
  const functions = Array.from({ length: 1 + upTo(4) }, (_, i) => `make${i}`);

  /** Something with attributes. */
  const thing = (depth: number, self: string): string => {
    if (depth <= 0) return one([self, 'one', 'two', 'root']);
    const inner = (): string => thing(depth - 1, self);
    return one([
      () => `${inner()}.${one(FIELDS)}`,
      () => `${inner()}.${one(methods)}(${inner()})`,
      () => `${one(classes)}(${inner()})`,
      () => `${one(functions)}(${inner()}, ${inner()})`,
      () => `(${inner()} if ${inner()} else ${inner()})`,
      () => `(${inner()} or ${inner()})`,
      () => one([self, 'one', 'two', 'root']),
    ])();
  };
  const text = (depth: number, self: string): string =>
    one([() => `f"{${thing(depth, self)}}/x"`, () => `${thing(depth, self)} + "/a"`, () => '"http://orders:3000"', () => `TABLE["${one(FIELDS)}"]`, () => `${thing(depth, self)}.url`])();

  const statement = (depth: number, self: string, pad: string): string => {
    const block = (): string => Array.from({ length: 1 + upTo(2) }, () => statement(depth - 1, self, `${pad}    `)).join('');
    const plain = [
      () => `${pad}${thing(1, self)}.${one(FIELDS)} = ${thing(2, self)}\n`,
      () => `${pad}self.${one(FIELDS)} = ${thing(2, self)}\n`.replace('self', self),
      () => `${pad}${one(['one', 'two'])} = ${thing(2, self)}\n`,
      () => `${pad}one, two = two, ${thing(1, self)}\n`,
      () => `${pad}one += ${text(1, self)}\n`,
      () => `${pad}for name, value in two.items():\n${pad}    setattr(${thing(1, self)}, name, value)\n`,
      () => `${pad}TABLE["${one(FIELDS)}"] = ${text(1, self)}\n`,
      () => `${pad}TABLE.update(${thing(1, self)})\n`,
      () => `${pad}httpx.get(${text(2, self)}, json={"a": ${thing(1, self)}})\n`,
      () => `${pad}answer = httpx.get(${text(1, self)})\n${pad}one = answer.json()\n${pad}two = Order(**one)\n`,
      () => `${pad}return ${thing(2, self)}\n`,
    ];
    if (depth <= 0 || next() < 0.6) return one(plain)();
    return one([
      () => `${pad}if ${thing(1, self)}:\n${block()}${pad}else:\n${block()}`,
      () => `${pad}for one in ${thing(1, self)}:\n${block()}`,
      () => `${pad}while ${thing(1, self)}:\n${block()}`,
      () => `${pad}try:\n${block()}${pad}except ValueError:\n${block()}`,
      () => `${pad}def inner():\n${pad}    nonlocal one\n${block()}${pad}inner()\n`,
    ])();
  };
  const body = (self: string, pad: string): string => `${pad}one = ${thing(1, self)}\n${pad}two = ${thing(1, self)}\n${Array.from({ length: 2 + upTo(6) }, () => statement(3, self, pad)).join('')}${pad}return ${thing(2, self)}\n`;

  const written = classes.map((name, i) => {
    const bases = classes.slice(0, i).filter(() => next() < 0.4).reverse();
    const own = methods.filter(() => next() < 0.7);
    return `class ${name}${bases.length === 0 ? '' : `(${bases.join(', ')})`}:\n    url = ${one(['"http://orders:3000"', 'os.getenv("ORDERS_URL")', 'None'])}\n    def __init__(self, one):\n${FIELDS.map((each) => `        self.${each} = ${one(['one', 'None', 'one.left', `${one(classes)}(one)`, `${one(functions)}(self, one)`])}\n`).join('')}${own.map((each) => `    def ${each}(self, one):\n${body('self', '        ')}`).join('')}`;
  });
  const made = functions.map((name) => `def ${name}(self, one):\n${body('self', '    ')}`);
  return `import os\nimport httpx\nfrom pydantic import BaseModel\nclass Order(BaseModel):\n    id: int\nTABLE = {${FIELDS.map((each) => `"${each}": "http://orders:3000"`).join(', ')}}\n${written.join('')}${made.join('')}root = ${one(classes)}(1)\nclass Service:\n    url = "http://orders:3000"\ndef plain():\n    return httpx.get(Service().url)\n`;
};
