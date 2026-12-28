import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { declarationStart, endOfDeclaration, sourceWindow } from '../tools/source.js';
import { endLineReader } from './end-lines.js';
import { declaresClass, indentedSkeleton } from './indented.js';

/** Where a function or class of a Python file begins and ends (P437), over the fixture's file of awkward ones. */
const ROOT = resolve(import.meta.dirname, '../../../..');
const CATALOG = join(ROOT, 'fixtures', 'python-setup', 'catalog');
const FILE = 'app/exports.py';
const lines = readFileSync(join(CATALOG, FILE), 'utf8').split('\n');

/** The code of the declaration whose own line starts with `text`, as an answer shows it. */
const shown = (source: readonly string[], text: string): string[] => {
  const line = source.findIndex((each) => each.trimStart().startsWith(text)) + 1;
  expect(line, text).toBeGreaterThan(0);
  const start = declarationStart(source, { file: FILE, line });
  return source.slice(start, endOfDeclaration(source, start, undefined, FILE) + 1);
};
const ends = (source: string, text = source.split('\n')[0] ?? ''): string => shown(source.split('\n'), text).at(-1) ?? '';

describe('where a function written by indentation ends', () => {
  it('goes past a dictionary, a text and a comment at the margin, from its first decorator to its last line', () => {
    const code = shown(lines, 'def prices(');
    expect(code[0]).toBe('@logged(');
    expect(code).toContain('def not_a_function():');
    expect(code.at(-1)).toBe('    return heading + "\\n".join(line(title) for title in titles)');
  });

  it('gives a function inside another its own lines, and the outer one all of them', () => {
    expect(shown(lines, 'def run(')).toEqual(['        @functools.wraps(call)', '        def run(*args, **kwargs):', '            return call(*args, **kwargs)']);
    expect(shown(lines, 'def logged(').at(-1)).toBe('    return around');
    expect(shown(lines, 'def line(')).toHaveLength(2);
  });

  it('ends a body on the line of its signature, and one at the end of a file with no line break', () => {
    expect(shown(lines, 'def label(').at(-1)).toBe('    ) -> str: return name');
    expect(shown(lines, 'def last_of(').at(-1)).toBe('    return titles[-1]');
  });

  it('leaves out blank lines after it, and a comment that belongs to what comes next', () => {
    expect(ends('def a():\n    return 1\n\n\n# about b\ndef b():\n    return 2\n')).toBe('    return 1');
  });

  it('reads quotes in quotes, a carried line, a raw text and tabs', () => {
    expect(ends('def a():\n    x = "\\"(" + \'"\'\n    return x\ny = 1')).toBe('    return x');
    expect(ends('def a():\n    x = 1 + \\\n2\n    return x\ny = 1')).toBe('    return x');
    expect(ends('def a():\n    x = r"""\\\nno end here\n"""\n    return x\ny = 1')).toBe('    return x');
    expect(ends('def a():\n\tif x:\n\t\treturn 1\n\treturn 2\ny = 1')).toBe('\treturn 2');
  });

  it('does not run on from a bracket nobody closed into the next declaration', () => {
    expect(ends('def a():\n    x = (1,\ndef b():\n    return 2\n')).toBe('    x = (1,');
  });

  it('ends a statement that declares nothing with the statement, over all of its lines', () => {
    const source = ['app.add_middleware(', '    Gate,', '    strict={', '"a": 1},', ')', 'x = 1'];
    expect(endOfDeclaration(source, 0, undefined, 'main.py')).toBe(4);
  });

  it('is cut to the lines asked for as any other, and goes on from there', () => {
    const start = lines.indexOf('@logged(');
    const window = sourceWindow(lines, start, { maxLines: 5, context: 0, file: FILE });
    expect(window).toMatchObject({ from: start, to: start + 4, continues: true });
    expect(lines[window.end]).toContain('return heading');
  });

  it('counts braces in every other file as it did', () => {
    const source = ['create() {', 'const a = 1;', '}', 'next() {', '}'];
    expect(endOfDeclaration(source, 0, undefined, 'a.ts')).toBe(2);
    expect(endOfDeclaration(source, 0)).toBe(2);
    expect(declarationStart(['@Get()', 'a() {}'], { file: 'a.ts', line: 2 })).toBe(1);
  });
});

describe('the end line a row says', () => {
  const endOf = endLineReader({ repoDir: () => CATALOG });
  const at = (text: string): number => lines.findIndex((line) => line.trimStart().startsWith(text)) + 1;

  it('is read for a function and a method, which have no brace to look for', () => {
    expect(endOf({ type: 'function', repo: 'catalog', file: FILE, line: at('def prices(') })).toBe(at('return heading'));
    expect(endOf({ type: 'method', repo: 'catalog', file: FILE, line: at('def remove(') })).toBe(at('del self'));
  });

  it('is left out where the line declares nothing', () => {
    expect(endOf({ type: 'middleware', repo: 'catalog', file: FILE, line: at('"""Functions') })).toBeUndefined();
    expect(endOf({ type: 'middleware', repo: 'catalog', file: FILE, line: at('signs = {') })).toBeUndefined();
  });
});

describe('the outline of a Python class', () => {
  it('lists its attributes and each method with its whole signature, the bodies folded', () => {
    const start = lines.indexOf('class Shelf(');
    expect(declaresClass(lines, start)).toBe(true);
    expect(declaresClass(lines, lines.indexOf('def logged(name):'))).toBe(false);
    const outline = indentedSkeleton(lines, start, endOfDeclaration(lines, start, undefined, FILE)).split('\n');
    expect(outline.map((line) => line.replace(/^\d+ {2}/, ''))).toEqual([
      'class Shelf(',
      '    dict,',
      '):',
      '    """Where the items are kept. … """',
      '    size: int = 10',
      '    labels = { … }',
      '    def find(self, item_id: int) -> dict: …',
      '    @staticmethod',
      '    def label(',
      '        name: str,',
      '    ) -> str: return name',
      '    @logged("remove")',
      '    def remove(',
      '        self,',
      '        item_id: int,',
      '    ) -> None: …',
    ]);
    expect(outline[0]).toBe(`${start + 1}  class Shelf(`);
  });
});
