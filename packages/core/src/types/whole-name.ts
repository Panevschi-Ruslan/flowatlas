/**
 * What a declaration is called in its file, in full (R262).
 *
 * `Create.Body` and `Find.Body` are two types of one file, and so are two
 * classes of one name in two functions of it. A name alone tells neither pair
 * apart. A declaration at the top of a file is called by its name; one inside
 * something carries the names around it, and where two still share that, one at
 * the top among them, all but the first are numbered. What the compiler merges, an interface written twice
 * or a class with a namespace beside it, is one.
 */
import { ts, type Node } from 'ts-morph';

const isDeclaration = (node: ts.Node): node is ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration =>
  ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node);

/** The name of whatever stands around, in signs that an id may hold. */
const nameOf = (node: ts.Node): string | undefined => {
  const { name } = node as { readonly name?: ts.Node };
  if (name === undefined || !(ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name))) return undefined;
  return name.text.replace(/[^\p{L}\p{N}_$-]+/gu, '_');
};

/** The full name of each declaration that is inside something, made once for a state of a file. */
const NESTED = new WeakMap<ts.SourceFile, ReadonlyMap<ts.Node, string>>();

const nestedIn = (file: ts.SourceFile, checker: ts.TypeChecker): ReadonlyMap<ts.Node, string> => {
  const names = new Map<ts.Node, string>();
  /** Under each full name, what the compiler takes for one. */
  const sharing = new Map<string, unknown[]>();
  const placeOf = (name: ts.Identifier, full: string): number => {
    const declared: unknown = checker.getSymbolAtLocation(name) ?? name;
    const others = sharing.get(full) ?? [];
    sharing.set(full, others);
    const before = others.indexOf(declared);
    return before === -1 ? others.push(declared) : before + 1;
  };
  // What is around a declaration may have no name, and the names at the top are taken.
  for (const node of file.statements) if (isDeclaration(node) && node.name !== undefined) placeOf(node.name, node.name.text);
  const read = (node: ts.Node, around: readonly string[]): void => {
    if (isDeclaration(node) && node.name !== undefined && node.parent !== file) {
      const full = [...around, node.name.text].join('.');
      const at = placeOf(node.name, full);
      names.set(node, at === 1 ? full : `${full}~${at}`);
    }
    const own = nameOf(node);
    const inside = own === undefined ? around : [...around, own];
    ts.forEachChild(node, (child) => read(child, inside));
  };
  ts.forEachChild(file, (child) => read(child, []));
  return names;
};

export const wholeNameOf = (declaration: Node, name: string): string => {
  const node = declaration.compilerNode;
  const file = declaration.getSourceFile().compilerNode;
  if (node.parent === file) return name;
  const known = NESTED.get(file) ?? nestedIn(file, declaration.getProject().getTypeChecker().compilerObject);
  NESTED.set(file, known);
  return known.get(node) ?? name;
};
