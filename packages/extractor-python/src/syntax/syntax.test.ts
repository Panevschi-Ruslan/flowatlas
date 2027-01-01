import { describe, expect, it } from 'vitest';
import { capturesOf } from '../scope.js';
import { KNOWN_GAPS, ORDINARY, REQUIRED, type Form } from './__fixtures__/forms.js';
import { parseModule, walk, type Expression, type FunctionStatement, type Statement } from './index.js';

const BEFORE = 'before = 1\n@app.get("/b")\ndef before_f():\n    return 1\n\n';
const AFTER = '\n@app.get("/a")\ndef after_f():\n    return 1\n\nafter = 1\n';

const functionsOf = (source: string): FunctionStatement[] =>
  parseModule(source).body.filter((each): each is FunctionStatement => each.kind === 'function');

const functionOf = (source: string): FunctionStatement => {
  const [first] = functionsOf(source);
  if (first === undefined) throw new Error('no function was read');
  return first;
};

const valueOf = (source: string): Expression => {
  const [first] = parseModule(source).body;
  if (first?.kind !== 'expression') throw new Error(`not an expression: ${first?.kind}`);
  return first.value;
};

const kinds = (body: readonly Statement[]): string[] => body.map((each) => each.kind);

describe.each([
  ['what the reader needs', REQUIRED],
  ['ordinary code', ORDINARY],
  ['gaps of the grammar', KNOWN_GAPS],
])('%s', (_title, forms: readonly Form[]) => {
  it.each(forms)('%s', (_name, source, verdict) => {
    expect(parseModule(source).broken.length > 0 ? 'broken' : 'read').toBe(verdict);
  });

  it.each(forms)('leaves what is around it read: %s', (_name, source, verdict) => {
    const { body, broken } = parseModule(BEFORE + source + AFTER);
    expect(broken.length > 0 ? 'broken' : 'read').toBe(verdict);
    expect(kinds(body.slice(0, 2))).toEqual(['assignment', 'function']);
    expect(kinds(body.slice(-2))).toEqual(['function', 'assignment']);
    expect(body.at(-2)).toMatchObject({ name: 'after_f', decorators: [{ kind: 'call', args: [{ value: '/a' }] }] });
  });
});

describe('an error', () => {
  it.each([
    ['a bracket never closed', 'x = foo(1, 2\n'],
    ['a brace never closed', 'x = {"a": 1,\n'],
    ['a decorator never closed', '@app.get("/x"\ndef f(): pass\n'],
    ['parameters never closed', 'def f(a, b:\n    return 1\n'],
    ['a string never closed', 'x = "abc\n'],
    ['an f-string never closed', 'x = f"abc\n'],
    ['two signs', 'x = = 1\n'],
    ['a bracket never opened', 'x = 1)\n'],
    ['a missing colon', 'def f()\n    return 1\n'],
    ['a missing body', 'def f():\n'],
    ['a line too deep', 'def f():\n    x = 1\n      y = 2\n    z = 3\n'],
    ['the marks of a merge', '<<<<<<< HEAD\nx = 1\n=======\nx = 2\n>>>>>>> b\n'],
    ['prose', 'this is not python at all\n'],
  ])('%s leaves what is around it read', (_name, source) => {
    const { body, broken } = parseModule(BEFORE + source + AFTER);
    const names = body.flatMap((each) => (each.kind === 'function' && each.decorators.length > 0 ? [each.name] : []));
    expect(names).toEqual(expect.arrayContaining(['before_f', 'after_f']));
    expect(names).not.toContain('f');
    expect(broken[0]?.line).toBeGreaterThan(5);
  });

  it('inside a function breaks its line and not the function', () => {
    const { body, broken } = parseModule('def f():\n    x = = 1\n    return g()\n');
    expect(broken).toEqual([{ kind: 'broken', line: 2, column: 5, endLine: 2 }]);
    expect(body).toMatchObject([{ kind: 'function', body: [{ kind: 'broken' }, { kind: 'return' }] }]);
  });

  it('is one statement however many pieces the parser makes of it', () => {
    expect(parseModule('x = t"a {b}"\ny = 1\n').broken).toEqual([{ kind: 'broken', line: 1, column: 1, endLine: 1 }]);
    const swallowed = parseModule('with a() as (b, c):\n    app = 1\n    app = 2\nd = 1\n');
    expect(kinds(swallowed.body)).toEqual(['broken', 'assignment']);
  });

  it('in a decorator takes the function it decorates', () => {
    const { body } = parseModule('@app.get("/a")(x)\ndef f(): pass\ndef g(): pass\n');
    expect(body).toMatchObject([{ kind: 'broken', line: 1, endLine: 2 }, { kind: 'function', name: 'g' }]);
  });

  it('never makes a definition of what a string says', () => {
    const source = 'x = foo[*Ts]("""\n@app.get("/ghost")\ndef ghost(): pass\n""")\n';
    expect(functionsOf(source)).toEqual([]);
    expect(functionsOf(`y = "it's"  # don't\n${source}`)).toEqual([]);
  });
});

describe('the tree', () => {
  it('counts lines and columns from one, whichever way lines end', () => {
    for (const end of ['\n', '\r\n', '\r']) {
      const [, second] = parseModule(['a = 1', '', '  # c', 'def f():', '    b = 2', ''].join(end)).body;
      expect(second).toMatchObject({ kind: 'function', line: 4, column: 1, endLine: 5, body: [{ line: 5, column: 5 }] });
    }
    expect(parseModule('\ufeffimport a\n').body).toMatchObject([{ kind: 'import', line: 1, column: 1 }]);
  });

  it('reads a class pattern with nothing between its brackets, and what a pattern captures alone', () => {
    const { body, broken } = parseModule(['match t:', '    case str() as a: pass', '    case {"k": kit.Row() as b}: pass', '    case [int(), Point(x=c), *d]: pass', '    case colours.RED: pass', '    case e: pass', 'k()', ''].join('\n'));
    expect(broken).toEqual([]);
    const [match] = body;
    const cases = match?.kind === 'match' ? match.cases : [];
    expect(cases.map(({ pattern }) => capturesOf(pattern))).toEqual([['a'], ['b'], ['c', 'd'], [], ['e']]);
    expect(parseModule('match t:\n    case str(,): pass\n').broken).toHaveLength(1);
  });

  it('puts a decorated function at its def', () => {
    expect(functionOf('@a\n@b.c(1)\nasync def f(): pass\n')).toMatchObject({
      line: 3,
      async: true,
      decorators: [{ kind: 'name', id: 'a' }, { kind: 'call', callee: { kind: 'attribute', name: 'c' }, args: [{ text: '1' }] }],
    });
  });

  it('says how each parameter is passed', () => {
    const { parameters, returns } = functionOf('def f(a, /, b: int = 1, *c, d=x, **e: Any) -> int: pass\n');
    expect(parameters.map((each) => [each.name, each.kind])).toEqual([
      ['a', 'positional-only'],
      ['b', 'positional'],
      ['c', 'rest'],
      ['d', 'keyword-only'],
      ['e', 'keyword-rest'],
    ]);
    expect(parameters[1]).toMatchObject({ annotation: { id: 'int' }, default: { text: '1' } });
    expect(parameters[3]).toMatchObject({ default: { id: 'x' } });
    expect(returns).toMatchObject({ id: 'int' });
  });

  it('reads both kinds of import', () => {
    expect(parseModule('import a.b as c, d\nfrom ..e.f import (g, h as i)\nfrom ... import j\nfrom k import *\n').body).toMatchObject([
      { kind: 'import', names: [{ name: 'a.b', alias: 'c' }, { name: 'd' }] },
      { kind: 'from-import', level: 2, module: 'e.f', names: [{ name: 'g' }, { name: 'h', alias: 'i' }], star: false },
      { kind: 'from-import', level: 3, module: '', names: [{ name: 'j' }] },
      { kind: 'from-import', level: 0, module: 'k', names: [], star: true },
    ]);
  });

  it('reads the value of a string', () => {
    const read = (source: string): unknown => {
      const value = valueOf(`(${source})\n`);
      return value.kind === 'string' ? value.value : value;
    };
    expect(read('"a" \'b\'\n"c"')).toBe('abc');
    expect(read('"\\x41\\u0042\\t\\q\\\n!"')).toBe('AB\t\\q!');
    expect(read('r"\\x41"')).toBe('\\x41');
    expect(read('""')).toBe('');
    expect(read('"""a\nb"""')).toBe('a\nb');
    expect(read('b"a"')).toBe('a');
    expect(valueOf('b"a"\n')).toMatchObject({ bytes: true });
  });

  it('reads the parts of an f-string', () => {
    expect(valueOf('f"/a/{b}/{{c}}{d:>3}" "/e"\n')).toMatchObject({
      kind: 'fstring',
      parts: ['/a/', { kind: 'name', id: 'b' }, '/{c}', { kind: 'other', children: [{ id: 'd' }] }, '/e'],
    });
  });

  it('reads a call, a dict, a subscript and an assignment in chain', () => {
    expect(valueOf('f(a, *b, c=1, **d)\n')).toMatchObject({
      kind: 'call',
      args: [{ kind: 'name' }, { kind: 'starred' }],
      keywords: [{ name: 'c', value: { text: '1' } }, { value: { id: 'd' } }],
    });
    expect(valueOf('{**a, "b": 1}\n')).toMatchObject({ entries: [{ value: { id: 'a' } }, { key: { value: 'b' } }] });
    expect(valueOf('a[b, 1:2]\n')).toMatchObject({ kind: 'subscript', indexes: [{ id: 'b' }, { kind: 'other' }] });
    expect(valueOf('a not in b\n')).toMatchObject({ kind: 'binary', operator: 'not in' });
    expect(parseModule('a = b, c = d\n').body).toMatchObject([
      { targets: [{ id: 'a' }, { kind: 'tuple' }], value: { id: 'd' } },
    ]);
  });

  it.each([
    ['not a and b', '((not a) and b)'],
    ['not a or b', '((not a) or b)'],
    ['not (a and b)', '(not (a and b))'],
    ['a and not b or c', '((a and (not b)) or c)'],
    ['a or not b and c', '(a or ((not b) and c))'],
    ['not not a and b and c', '(((not (not a)) and b) and c)'],
    ['not a == b and c', '((not (a == b)) and c)'],
    ['not a in b or c', '((not (a in b)) or c)'],
    ['a and (b or c)', '(a and (b or c))'],
    ['a or b and c or d', '((a or (b and c)) or d)'],
  ])('puts the words of a test together as Python does: %s', (source, said) => {
    const told = (each: Expression): string => {
      if (each.kind === 'binary') return `(${told(each.left)} ${each.operator} ${told(each.right)})`;
      if (each.kind === 'other') return `(not ${each.children.map(told).join()})`;
      return each.kind === 'name' ? each.id : each.kind;
    };
    expect(told(valueOf(`${source}\n`))).toBe(said);
  });

  it('finds a call wherever it is written', () => {
    const source = [
      'x = [hit(1) for a in b if hit(2)]',
      'y = lambda: hit(3)',
      'z = f"{hit(4)!r:{hit(5)}}"',
      'raise hit(6)',
      'if hit(7): pass',
      'elif hit(8): pass',
      'else: hit(9)',
      'try: hit(10)',
      'except hit(11): hit(12)',
      'finally: hit(13)',
      'match hit(14):',
      '    case 1 if hit(15): hit(16)',
      'with hit(17) as a, hit(18): hit(19)',
      'for a in hit(20): hit(21)',
      'while hit(22): hit(23)',
      'def f(a: hit(24) = hit(25)) -> hit(26): return hit(27)',
      'class A(hit(28), b=hit(29)): c: hit(30) = hit(31)',
      'x += hit(32) if hit(33) else not hit(34)',
      'await hit(35)[hit(36)].b',
      'x = (y := hit(37))',
      '',
    ].join('\n');
    const { body, broken } = parseModule(source);
    const found: number[] = [];
    walk(body, (node) => {
      if (node.kind !== 'call' || node.callee.kind !== 'name' || node.callee.id !== 'hit') return;
      const [argument] = node.args;
      if (argument?.kind === 'number') found.push(Number(argument.text));
    });
    expect(broken).toEqual([]);
    expect([...found].sort((a, b) => a - b)).toEqual(Array.from({ length: 37 }, (_, i) => i + 1));
  });
});
