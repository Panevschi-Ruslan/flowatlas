import { Node, Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import type { TypeRegistry } from '../model/types.js';
import { TypeCollector } from './collector.js';
import { formatTypeRef, parseTypeRef, typeIdPattern } from './type-ref.js';
import { wholeNameOf } from './whole-name.js';

const fileOf = (text: string) => new Project({ useInMemoryFileSystem: true, skipLoadingLibFiles: true }).createSourceFile('/repo/src/shop.ts', text);

const namesIn = (text: string): string[] =>
  fileOf(text)
    .getDescendants()
    .flatMap((node) => (Node.isClassDeclaration(node) || Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node) || Node.isEnumDeclaration(node) ? [wholeNameOf(node, node.getName() ?? '')] : []));

describe('what a declaration is called in its file (R262)', () => {
  it.each([
    ['its name at the top', 'export class Body {}\nexport interface Other {}', ['Body', 'Other']],
    ['with the namespaces around it', 'namespace Create { export class Body {} }\nnamespace Find { export namespace Old { export class Body {} } }', ['Create.Body', 'Find.Old.Body']],
    ['with the function around it, however that is written', 'function a() { class Body {} }\nconst b = () => { class Body {} };\nclass C { d() { type Body = string } }', ['a.Body', 'b.Body', 'C', 'C.d.Body']],
    ['by its place where nothing around it has a name', 'const all = [() => { class Body {} }, () => { class Body {} }, () => { class Body {} }];', ['all.Body', 'all.Body~2', 'all.Body~3']],
    ['by its place in two blocks of one function', 'function a(is: boolean) { if (is) { interface Body {} } else { interface Body {} } }', ['a.Body', 'a.Body~2']],
    ['the same where it is written in two parts', 'namespace Create { export interface Body { id: string } }\nnamespace Create { export interface Body { due: string } }\nfunction a() { interface Body { id: string } interface Body { due: string } }', ['Create.Body', 'Create.Body', 'a.Body', 'a.Body']],
    ['apart where two parts of a namespace each keep one to themselves', 'namespace Create { interface Body { id: string } }\nnamespace Create { interface Body { due: string } }', ['Create.Body', 'Create.Body~2']],
    ['apart from a function of the name of a namespace', 'function create() { class Body {} }\nnamespace create { export class Body {} }', ['create.Body', 'create.Body~2']],
    ['apart from one at the top in a default function', 'export default function () { class Body {} }\nexport class Body {}', ['Body~2', 'Body']],
    ['apart from one at the top in a default arrow', 'export class Body {}\nexport default () => { class Body {} };', ['Body', 'Body~2']],
    ['apart from one at the top in a callback and a bare block', 'interface Body {}\nrun(() => { interface Body {} });\n{ type Body = string }', ['Body', 'Body~2', 'Body~3']],
    ['apart from one at the top in methods, whatever their names are written as', "class Body {}\nexport default { run() { class Body {} }, ['go']() { class Body {} }, [key]() { class Body {} } };", ['Body', 'run.Body', 'Body~2', 'Body~3']],
    ['apart in a class of no name', 'class Body {}\nexport default class { [key]() { class Body {} } }', ['Body', '', 'Body~2']],
    ['apart from an enum with a namespace beside it', 'enum Body { a }\nnamespace Body { export class Body {} }\nexport default () => { enum Body { b } };', ['Body', 'Body.Body', 'Body~2']],
    ['its name alone where nothing else has it', 'export default () => { class Body {} };', ['Body']],
    ['in signs an id may hold', "declare module '@shop/money (old)' { interface Body {} }", ['_shop_money_old_.Body']],
  ])('is %s', (_name, text, expected) => {
    expect(namesIn(text)).toEqual(expected);
  });
});

/** The types of a file, read in the order of its exported constants. */
const typesOf = (files: Record<string, string>): TypeRegistry => {
  const project = new Project({ useInMemoryFileSystem: true, skipLoadingLibFiles: true });
  for (const [path, text] of Object.entries(files)) project.createSourceFile(`/repo/${path}`, text);
  const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
  const collector = new TypeCollector({ builder, repo: 'orders', repoDir: '/repo' });
  for (const each of project.getSourceFileOrThrow('/repo/src/use.ts').getDescendantsOfKind(SyntaxKind.VariableDeclaration)) collector.collectType(each.getType(), each);
  collector.finalize();
  return builder.build().types;
};

describe('the ids of types of one name (R262)', () => {
  const BODIES = 'export namespace Create { export class Body { id!: string; due!: string } }\nexport namespace Find { export class Body { id!: string } }\n';
  const fieldsOf = (types: TypeRegistry) => Object.fromEntries(Object.entries(types).map(([id, { fields = [] }]) => [id, fields.map(({ name }) => name).join()]));

  it('are two in one file, and the first keeps the one it had', () => {
    const files = { 'src/shop.ts': BODIES, 'src/use.ts': "import { Create, Find } from './shop';\nexport declare const a: Create.Body, b: Find.Body, c: Create.Body;" };
    expect(fieldsOf(typesOf(files))).toEqual({ 'type:orders#Body': 'id,due', 'type:orders#Body@src/shop.ts#Find.Body': 'id' });
  });

  it('go by the file alone for the first of another file, as they did', () => {
    const files = { 'src/one.ts': 'export class Body { old!: string }', 'src/shop.ts': BODIES, 'src/use.ts': "import { Body } from './one';\nimport { Create, Find } from './shop';\nexport declare const a: Body, b: Create.Body, c: Find.Body;" };
    expect(fieldsOf(typesOf(files))).toEqual({ 'type:orders#Body': 'old', 'type:orders#Body@src/shop.ts': 'id,due', 'type:orders#Body@src/shop.ts#Find.Body': 'id' });
  });

  it('are read back whole wherever one is written', () => {
    const id = 'type:orders#Body@src/(app)/[id]/shop.ts#make.Body~2';
    for (const ref of [id, `${id}[]`, `{a:${id};b?:${id}|null}`, `type:orders#Page<${id}>`]) {
      expect(formatTypeRef(parseTypeRef(ref))).toBe(ref);
      expect(ref.match(typeIdPattern())).toContain(id);
    }
  });
});
