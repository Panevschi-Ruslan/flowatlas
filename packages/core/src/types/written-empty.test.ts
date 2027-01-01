import { Node, Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import { TypeCollector } from './collector.js';

const GIVEN = {
  'api.ts':
    'declare function send(body: unknown): void;\ndeclare function fill(body: object): void;\ndeclare const isOn: boolean;\ndeclare const input: unknown;\ndeclare const typed: object;\ndeclare const _: any;\ndeclare class Filler { constructor(body: object) }\n',
  'api.js':
    'function send(body) { return fetch("url", { body }); }\nfunction fill(body) { body.id = 1; }\nconst isOn = Math.random() > 0.5;\nconst input = JSON.parse("1");\nconst typed = Object(1);\nconst _ = JSON.parse("1");\nclass Filler { constructor(body) { body.id = 1; } }\n',
};
type File = keyof typeof GIVEN;
const FILES = Object.keys(GIVEN) as File[];

const collected = (source: string, name: File, pick: (file: ReturnType<Project['createSourceFile']>) => readonly [Node, 'value' | 'answer']): string => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true, allowJs: true } });
  const [site, kind] = pick(project.createSourceFile(name, `${GIVEN[name]}${source}`));
  const type = kind === 'answer' && Node.isFunctionLikeDeclaration(site) ? site.getReturnType() : site.getType();
  const builder = new GraphBuilder({ repo: 'web', generatedAt: '2026-01-01T00:00:00.000Z' });
  return new TypeCollector({ builder, repo: 'web' }).collectType(type, site);
};

/** What the argument of the last `send(...)` in the source is recorded as. */
const sent = (source: string, name: File = 'api.ts'): string =>
  collected(source, name, (file) => {
    const calls = file.getDescendants().filter(Node.isCallExpression).filter((call) => call.getExpression().getText() === 'send');
    const value = calls.at(-1)?.getArguments()[0];
    if (value === undefined) throw new Error('nothing is sent');
    return [value, 'value'];
  });

/** What the function `handle` in the source is recorded to answer with. */
const answered = (source: string, name: File = 'api.ts'): string => collected(source, name, (file) => [file.getFunctionOrThrow('handle'), 'answer']);

const EMPTY = 'Record<string,never>';

describe.each(FILES)('an object written with no fields in %s (R243)', (name) => {
  it.each([
    ['in its place', 'send({});'],
    ['in brackets', 'send(({}));'],
    ['by a constant', 'const body = {}; send(body);'],
    ['by a constant of a function', 'function go() { const body = {}; send(body); }'],
    ['by a constant that is another', 'const body = {}; const same = body; send(same);'],
    ['by a function that gives nothing else', 'const make = () => ({}); send(make());'],
    ['by a function with a body', 'function make() { return {}; } send(make());'],
    ['by a function whose constant it is', 'function make() { const body = {}; return body; } send(make());'],
    ['by a function that is waited for', 'async function make() { return {}; } async function go() { send(await make()); }'],
  ])('is known to have none, %s', (_name, source) => {
    expect(sent(source, name)).toBe(EMPTY);
  });

  it.each([
    ['at once', 'function handle() { return {}; }'],
    ['by its constant', 'function handle() { const out = {}; return out; }'],
    ['on two ways', 'function handle() { const out = {}; if (isOn) return out; return out; }'],
  ])('is known to have none as an answer, %s', (_name, source) => {
    expect(answered(source, name)).toBe(EMPTY);
  });

  it.each([
    ['in a field', 'send({ id: 1, meta: {} });', `{id:number;meta:${EMPTY}}`],
    ['in a field of a field', 'send({ of: { meta: {} } });', `{of:{meta:${EMPTY}}}`],
    ['in a field of a constant', 'const body = { meta: {} }; send(body);', `{meta:${EMPTY}}`],
    ['by a short name', 'const meta = {}; send({ meta });', `{meta:${EMPTY}}`],
    ['in a list', 'send([{}]);', `${EMPTY}[]`],
  ])('is one %s', (_name, source, expected) => {
    expect(sent(source, name)).toBe(expected);
  });

  // Whatever stands beside the one place where it is read may put a field in.
  it.each([
    ['filled by one function', 'function handle() { const out = {}; fill(out); return out; }'],
    ['filled by one function that may be there', 'function handle() { const out = {}; fill?.(out); return out; }'],
    ['filled by a merge', 'function handle() { const out = {}; _.merge(out, input); return out; }'],
    ['filled by the assign of a package', 'function handle() { const out = {}; _.assign(out, input); return out; }'],
    ['filled by Object.assign', 'function handle() { const out = {}; Object.assign(out, typed); return out; }'],
    ['filled by Object.assign, by its key', "function handle() { const out = {}; Object['assign'](out, typed); return out; }"],
    ['given a property', "function handle() { const out = {}; Object.defineProperty(out, 'id', { value: 1, enumerable: true }); return out; }"],
    ['set by Reflect', "function handle() { const out = {}; Reflect.set(out, 'id', 1); return out; }"],
    ['filled by a constructor', 'function handle() { const out = {}; new Filler(out); return out; }'],
    ['filled by a bound function', 'function handle() { const out = {}; [1].forEach(fill.bind(null, out)); return out; }'],
    ['filled in a closure', 'function handle() { const out = {}; const put = () => fill(out); put(); return out; }'],
    ['filled by another name', 'function handle() { const out = {}; const same = out; fill(same); return out; }'],
    ['filled by the function around it', 'const out = {}; function handle() { return out; } fill(handle());'],
    ['on either way of a choice', 'function handle() { return isOn ? {} : {}; }'],
  ])('is not claimed of an answer %s', (_name, source) => {
    expect(answered(source, name)).not.toContain('never');
  });

  it.each([
    ['filled by the one function before it', 'const body = {}; fill(body); send(body);'],
    ['sent before', 'const body = {}; send(body); send(body);'],
    ['signed by a helper', 'function sign(body) { fill(body); } function make() { const body = {}; sign(body); return body; } send(make());'],
    ['on either way of a choice', 'send(isOn ? {} : {});'],
    ['of a store outside of the function', 'const store = {}; const held = () => store; fill(held()); send(held());'],
    ['filled after a function gave it', 'const make = () => ({}); const body = make(); fill(body); send(body);'],
    ['filled by a name of a field', 'const body = { meta: {} }; fill(body.meta); send(body.meta);'],
    ['written over', 'let body = {}; body = JSON.parse("1"); send(body);'],
    ['exported', 'export const body = {}; send(body);'],
    ['exported by its name', 'const body = {}; export { body }; send(body);'],
    ['of a method', 'class Maker { make() { return {}; } } send(new Maker().make());'],
    ['of a generator', 'function* make() { return {}; } send(make().next().value);'],
    ['folded into', "send(['a'].reduce((all, each) => { fill(all); return all; }, {}));"],
  ])('is not claimed of a body %s', (_name, source) => {
    expect(sent(source, name)).not.toContain('never');
  });

  it.each([
    ['filled before, by a short name', 'const meta = {}; fill(meta); send({ meta });'],
    ['filled before, by a long name', 'const meta = {}; fill(meta); send({ of: meta });'],
    ['filled after', 'const meta = {}; const body = { meta }; fill(meta); send(body);'],
    ['of an object that was handed on', 'const body = { meta: {} }; fill(body); send(body);'],
    ['of an object that was handed on, in a list', 'const body = { meta: {} }; fill(body); send([body]);'],
    ['of an object a function gave and another filled', 'const make = () => ({ meta: {} }); const body = make(); fill(body); send(body);'],
    ['of a field of an object that was handed on', 'const body = { of: { meta: {} } }; fill(body.of); send(body);'],
    ['of an object a function filled', 'function make() { const body = { meta: {} }; fill(body); return body; } send(make());'],
    ['that something spread after it may be', 'send({ meta: {}, ...typed });'],
    ['on either way of a choice', 'send({ meta: isOn ? {} : {} });'],
  ])('is not claimed of a field %s', (_name, source) => {
    expect(sent(source, name)).not.toContain('never');
  });
});

describe('an object with no fields that has a type', () => {
  it('is known to have none where it is checked against one or fixed', () => {
    expect(sent('send(({} as const) satisfies object);')).toBe(EMPTY);
  });

  it.each([
    ['declared as an empty type', 'const body: {} = {}; send(body);'],
    ['declared as an object', 'send(typed);'],
    ['cast', 'send({} as object);'],
    ['filled in place', 'const body = {}; (body as any).id = 1; send(body);'],
    ['filled by a key', "const body = {}; body['id' as never] = 1 as never; send(body);"],
    ['filled by a cast Object', 'const body = {}; (Object as any).assign(body, typed); send(body);'],
    ['given by a function that says less', 'const make = (): object => ({}); send(make());'],
    ['given by a function on one way only', 'function make() { if (isOn) return {}; return typed; } send(make());'],
    ['in place of something unknown', 'send(input ?? {});'],
    ['on one way of a choice', 'send(isOn ? {} : typed);'],
    ['a parameter', 'const go = (body = {}) => send(body);'],
    ['spread into', 'send({ ...typed });'],
  ])('is not claimed of one %s', (_name, source) => {
    expect(sent(source)).toBe('object');
  });

  it('is not claimed in a field that is written later', () => {
    expect(sent('const body = { meta: {} }; body.meta = typed; send(body);')).toBe('{meta:object}');
    expect(sent('let body = { meta: {} }; send(body);')).toBe('{meta:object}');
  });
});
