import { Node, Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { classHeldAs } from './class-held-as.js';

/** Every class written in a file, by its line, with the name it is held as. */
const names = (text: string, path = '/repo/src/workers.ts'): Array<[number, string | undefined]> => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
  const source = project.createSourceFile(path, text);
  const out: Array<[number, string | undefined]> = [];
  source.forEachDescendant((node) => {
    if (Node.isClassDeclaration(node) || Node.isClassExpression(node)) out.push([node.getStartLineNumber(), classHeldAs(node)]);
  });
  return out;
};

describe('classHeldAs (R217)', () => {
  it('keeps the names R207, R211 and R214 gave', () => {
    expect(
      names(
        [
          'export class Named {}',
          'export const Bound = class {};',
          'export const crew = { Picker: class {}, nested: { Packer: class {} } };',
          'register(class {});',
          'register(class Own {});',
          'export function start() { class Inner {} }',
          'exports.Mailer = class {};',
          'module.exports.Sender = class {};',
        ].join('\n'),
      ),
    ).toEqual([
      [1, 'Named'],
      [2, 'Bound'],
      [3, 'crew.Picker'],
      [3, 'crew.nested.Packer'],
      [4, 'register(arg 0)@4'],
      [5, 'Own'],
      [6, 'Inner'],
      [7, 'Mailer'],
      [8, 'Sender'],
    ]);
    expect(names('export default class {}')).toEqual([[1, 'default']]);
    expect(names('export default (class {});')).toEqual([[1, 'default']]);
    expect(names('module.exports = class {};')).toEqual([[1, 'default']]);
    expect(names('module.exports = { Mailer: class {} };')).toEqual([[1, 'Mailer']]);
    expect(names('export default { Mailer: class {} };')).toEqual([[1, 'default.Mailer']]);
    expect(names("exports.crew = { Picker: class {} };")).toEqual([[1, 'crew.Picker']]);
  });

  it('names an element of a const or exported array by its index', () => {
    expect(
      names(
        [
          'export const pool = [class {}, class Own {}];',
          'const crew = { shift: [null, class {}] };',
          'const lanes = [[class {}]];',
          'register([class {}]);',
        ].join('\n'),
      ),
    ).toEqual([
      [1, 'pool[0]'],
      [1, 'pool[1]'],
      [2, 'crew.shift[1]'],
      [3, 'lanes[0][0]'],
      [4, 'register(arg 0)@4[0]'],
    ]);
    expect(names('module.exports = [class {}];')).toEqual([[1, 'default[0]']]);
    expect(names('export default [class {}];')).toEqual([[1, 'default[0]']]);
    expect(names('exports.workers = [class {}];')).toEqual([[1, 'workers[0]']]);
    expect(names('module.exports = { workers: [class {}] };')).toEqual([[1, 'workers[0]']]);
  });

  it('names what a function of the repository returns by the function', () => {
    expect(
      names(
        [
          'export function makeWorker() { return class {}; }',
          'export const makeSender = () => class {};',
          'export const factories = { make() { return { Picker: class {} }; } };',
          'export class Workers { static make() { return [class {}]; } }',
          'export default function () { return class {}; }',
          'export function withBase(base: new () => object) { return class Own extends base {}; }',
        ].join('\n'),
      ),
    ).toEqual([
      [1, 'makeWorker()'],
      [2, 'makeSender()'],
      [3, 'factories.make().Picker'],
      [4, 'Workers'],
      [4, 'Workers.make()[0]'],
      [5, 'default()'],
      [6, 'withBase()'],
    ]);
  });

  it('leaves undefined what nothing names: several classes returned, a let, an element after a spread, a condition', () => {
    expect(
      names(
        [
          'export function pick(fast: boolean) { if (fast) return class {}; return class {}; }',
          'let crew = { Picker: class {} };',
          'const rest = [];',
          'const pool = [...rest, class {}];',
          'const Chosen = Math.random() > 0.5 ? class {} : class {};',
          'const holder: { x?: unknown } = {};',
          'holder.x = class {};',
          'register(() => class {});',
        ].join('\n'),
      ),
    ).toEqual([
      [1, undefined],
      [1, undefined],
      [2, undefined],
      [4, undefined],
      [5, undefined],
      [5, undefined],
      [7, undefined],
      [8, undefined],
    ]);
  });

  it('counts a return of something else beside the one class, and a nested function apart', () => {
    expect(
      names(
        [
          'export function maybe(on: boolean) {',
          '  if (!on) return null;',
          '  const inner = () => class {};',
          '  return class {};',
          '}',
        ].join('\n'),
      ),
    ).toEqual([
      [3, 'inner()'],
      [4, 'maybe()'],
    ]);
  });

  it('takes `module` and `exports` the file binds itself as no export', () => {
    expect(names(['const exports = {} as Record<string, unknown>;', 'exports.Mailer = class {};'].join('\n'))).toEqual([[2, undefined]]);
  });
});
