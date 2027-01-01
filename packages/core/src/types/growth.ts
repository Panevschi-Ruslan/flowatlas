/**
 * Generics that come out of themselves with ever other arguments (R259).
 *
 * `interface N<T> { next: N<T[]> }` has no last instantiation. What the source
 * writes has an end: every type with no arguments, and every generic with
 * arguments that stand somewhere in one of those. So whatever goes on for ever
 * comes out of a generic, with arguments nobody wrote. Those are counted, all
 * of them together whatever their declarations, from the one that is written
 * and that they come out of.
 *
 * An end may be far, though: `N<A, B, C> { a: N<B, C, A>; b: N<B, A, C> }` has
 * every order of its arguments, 3,628,800 for ten of them. So a generic that
 * leads to itself with arguments it had before, in another mix, is counted too.
 */
import type { Node as TsNode } from 'ts-morph';
import { formatFieldKey, formatTypeRef, parseTypeRef, type TypeRef, type TypeRefAst } from './type-ref.js';
import type { TypeEntry } from '../model/types.js';

/** How often the arguments of one declaration may grow, each inside the last. */
export const MOST_GROWN = 12;

/** How many types that nobody wrote may come out of one that is written. */
export const MOST_UNWRITTEN = 500;

/**
 * The same from the template of a generic, whose arguments are its own
 * parameters: the checker takes twice as long for each step of
 * `N<T & { [K in keyof T as `x${K}`]: T[K] }>`, and nobody is sent a template.
 */
const MOST_GROWN_OF_TEMPLATE = 3;
const MOST_UNWRITTEN_OF_TEMPLATE = 100;

/**
 * How many other mixes of the arguments it had a generic may lead to itself
 * with, and how many more for each argument it had: one that follows thousands
 * of types down, each in a few ways, has an end that is near.
 */
export const MOST_MIXED = 500;
export const MOST_MIXED_EACH = 4;

/** How large arguments may become: `N<[T, T, T, T]>` is past any memory long before it grew twelve times. What is written is one, however long. */
const MOST_SIZE = 1000;

/** One type that is written, and how many that are not came out of it. */
interface Root {
  readonly id: string;
  readonly inLine: number;
  readonly inAll: number;
  asked: number;
}

interface Largest {
  readonly size: number;
  readonly times: number;
}

/** The arguments one declaration was seen with, and how many mixes of them it led to itself with. */
interface Mixes {
  readonly seen: Set<string>;
  count: number;
}

/** The way from a written type to one that comes out of it, with the largest arguments of each generic on it. */
export interface Lineage {
  readonly root: Root;
  readonly largest: ReadonlyMap<TsNode, Largest>;
  /** The generics on the way from the one that stands in the source, past those whose arguments are written too. */
  readonly passed: ReadonlySet<TsNode>;
  /** What was counted on every way from there. */
  readonly mixes: Map<TsNode, Mixes>;
}

const begun = (root: Root, declaration: TsNode, args: readonly TypeRef[]): Lineage => ({
  root,
  largest: new Map([[declaration, { size: args.length, times: 0 }]]),
  passed: new Set([declaration]),
  mixes: new Map([[declaration, { seen: new Set(args), count: 0 }]]),
});

/** The lineage of what is read inside the template of a generic. */
export const lineageOfTemplate = (id: string, declaration: TsNode, parameters: readonly string[]): Lineage =>
  begun({ id, inLine: MOST_GROWN_OF_TEMPLATE, inAll: MOST_UNWRITTEN_OF_TEMPLATE, asked: 0 }, declaration, parameters);

const hasRoomToMix = ({ mixes }: Lineage, declaration: TsNode): boolean => {
  const known = mixes.get(declaration);
  return known === undefined || known.count <= MOST_MIXED + MOST_MIXED_EACH * known.seen.size;
};

/** Whether more may come out of the type a lineage begins with. */
export const hasRoom = ({ root }: Lineage): boolean => root.asked <= root.inAll;

/** Which of two a type comes out of, where it comes out of both: one that is sent before a template, then by name. */
export const comesBefore = ({ root: a }: Lineage, { root: b }: Lineage): boolean => (a.inAll === b.inAll ? a.id < b.id : a.inAll > b.inAll);

const isAbsence =(ast: TypeRefAst): boolean => ast.kind === 'primitive' && (ast.name === 'null' || ast.name === 'undefined');

const parsed = (ref: TypeRef): TypeRefAst | undefined => {
  try {
    return parseTypeRef(ref);
  } catch {
    return undefined;
  }
};

/** One text for one type: a choice in whatever order, and without the `undefined` an optional field has. */
const keyOf = (ast: TypeRefAst): string => {
  if (ast.kind !== 'union') return formatTypeRef(ast);
  const members = ast.members.filter((member) => !isAbsence(member)).map(formatTypeRef);
  return members.sort().join('|');
};

const insideOf = (ast: TypeRefAst): readonly TypeRefAst[] => {
  switch (ast.kind) {
    case 'id':
    case 'generic':
      return ast.args ?? [];
    case 'array':
      return [ast.element];
    case 'union':
    case 'intersection':
      return ast.members;
    case 'tuple':
      return ast.elements;
    case 'object':
      return ast.fields.map((field) => field.type);
    default:
      return [];
  }
};

export class Growth {
  /** Everything that stands in a type with no arguments, and in what was asked for from outside, with each name of a field. */
  readonly #written = new Set<string>();

  /** Keeps what stands in a reference that is written. */
  keep(ref: TypeRef): void {
    const ast = parsed(ref);
    if (ast !== undefined) this.#keep(ast);
  }

  #keep(ast: TypeRefAst): void {
    this.#written.add(keyOf(ast));
    if (ast.kind === 'object') for (const { name } of ast.fields) this.#keepName(name);
    for (const part of insideOf(ast)) this.#keep(part);
  }

  /** `keyof Order` gives a generic the names of the fields. */
  #keepName(name: string): void {
    this.#written.add(formatTypeRef({ kind: 'literal', value: name }));
  }

  /** Keeps what stands in a type, where that has no arguments and is no template. */
  keepEntry({ kind, fields = [], members = [], meta }: TypeEntry): void {
    if (kind === 'generic' || kind === 'enum' || meta?.['typeArgs'] !== undefined) return;
    for (const { name, type } of fields) {
      this.#keepName(name);
      this.keep(type);
    }
    for (const member of members) this.keep(member);
    const bases = meta?.['extends'];
    if (Array.isArray(bases)) for (const base of bases as string[]) this.keep(base);
  }

  /** Whether each argument stands somewhere in what is written. There are only so many of those. */
  isWritten(args: readonly TypeRef[]): boolean {
    return args.every((arg) => {
      if (this.#written.has(arg)) return true;
      const ast = parsed(arg);
      return ast !== undefined && this.#written.has(keyOf(ast));
    });
  }

  /** The lineage of what is read inside a generic that is written. */
  rootOf(id: string, declaration: TsNode, args: readonly TypeRef[]): Lineage {
    return begun({ id, inLine: MOST_GROWN, inAll: MOST_UNWRITTEN, asked: 0 }, declaration, args);
  }

  /** Counts a generic another one leads to, as it is met. Answers whether it is on the way to itself with nothing but arguments it had. */
  ask({ root, passed, mixes }: Lineage, declaration: TsNode, args: readonly TypeRef[]): boolean {
    if (!this.isWritten(args)) {
      root.asked += 1;
      return false;
    }
    const known = mixes.get(declaration) ?? { seen: new Set<string>(), count: 0 };
    mixes.set(declaration, known);
    const isMix = passed.has(declaration) && args.every((arg) => known.seen.has(arg));
    if (isMix) known.count += 1;
    for (const arg of args) known.seen.add(arg);
    return isMix;
  }

  /** Whether a way may still lead to one more of a declaration. */
  hasRoomFor(from: Lineage, declaration: TsNode, args: readonly TypeRef[], isMix: boolean): boolean {
    if (!this.isWritten(args)) return hasRoom(from);
    // A mix is counted where it comes from, so it ends with what else is counted there.
    if (isMix && !hasRoom(from)) return false;
    return !from.passed.has(declaration) || hasRoomToMix(from, declaration);
  }

  /** The lineage of what is read inside a generic another one leads to, or nothing where it is not to be read. */
  next(id: string, from: Lineage, declaration: TsNode, args: readonly TypeRef[], isMix: boolean): Lineage | undefined {
    if (!this.hasRoomFor(from, declaration, args, isMix)) return undefined;
    const passed = from.passed.has(declaration) ? from.passed : new Set(from.passed).add(declaration);
    if (!this.isWritten(args)) {
      const stepped = this.#step(from, declaration, args);
      return stepped === undefined ? undefined : { ...stepped, passed };
    }
    const own = this.rootOf(id, declaration, args);
    // Another mix has no 500 of its own, or each of 500 would have them.
    return { ...own, root: isMix ? from.root : own.root, passed, mixes: from.mixes };
  }

  #step(from: Lineage, declaration: TsNode, args: readonly TypeRef[]): Lineage | undefined {
    const { root, largest } = from;
    const size = this.#sizeOf(args);
    if (size > MOST_SIZE) return undefined;
    const before = largest.get(declaration);
    if (before !== undefined && size < before.size) return from;
    const times = before === undefined ? 0 : before.times + (size > before.size ? 1 : 0);
    if (times > root.inLine) return undefined;
    return { ...from, largest: new Map(largest).set(declaration, { size, times }) };
  }

  /** How much was added to what is written: a text with its length, which is where `${P}.child` grows, and one for anything else. */
  #sizeOf(args: readonly TypeRef[]): number {
    let size = 0;
    const add = (ast: TypeRefAst): void => {
      size += 1;
      if (size > MOST_SIZE || this.#written.has(keyOf(ast))) return;
      if (ast.kind === 'literal') size += String(ast.value).length;
      if (ast.kind === 'object') for (const { name } of ast.fields) size += formatFieldKey(name).length;
      for (const part of insideOf(ast)) add(part);
    };
    for (const arg of args) {
      const ast = parsed(arg);
      if (ast === undefined) size += arg.length;
      else add(ast);
    }
    return size;
  }
}

/** What a row says of a generic that is not read any further. */
export const stoppedHint = (name: string, isOfItself: boolean): string =>
  `${name} ${isOfItself ? 'leads to itself' : 'comes out of a generic that leads to itself'} with other type arguments each time, so it is read only so far: at most ${MOST_GROWN} times larger in one line, and at most ${MOST_UNWRITTEN} such types from one that is written. What is past that is not compared.`;

/** The same of one whose arguments do not grow. */
export const mixedHint = (name: string): string =>
  `${name} leads to itself with other mixes of the same type arguments, so it is read only so far: at most ${MOST_MIXED} of them, and ${MOST_MIXED_EACH} more for each argument. What is past that is not compared.`;
