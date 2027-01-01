import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Node as TsNode, SourceFile, Symbol as TsSymbol, Type } from 'ts-morph';
import { Node, ts } from 'ts-morph';
import { causeMeta } from '../cant-follow.js';
import { causeOfUnresolvedType, type FollowCause } from '../follow-cause.js';
import type { GraphBuilder } from '../builder.js';
import { isWithinDir, makeTypeId, normalizeFilePath } from '../ids.js';
import type { Unresolved } from '../model/graph.js';
import type { Signature, TypeEntry, TypeField, TypeKind, TypeRegistry } from '../model/types.js';
import { Behind, BEHIND_META, hashOf, inPlaceName } from './behind.js';
import { patternKeysOf, valueOfPatterns } from './pattern-keys.js';
import { DECLARED_META, leadingToUnread, shapesOf, textsOf, UNSEEN_META, wordsOf, type Declared } from './declared.js';
import { DECLARED_FILES_META, declaredFiles } from './declared-files.js';
import { mergeFieldMeta, type FieldDeclaration, type FieldMetaReader } from './field-meta.js';
import { declaredUnsettled, isOpenShape, isParameterOf, isUnsettled, replaceableFields, rewrittenFields, settledAs, tellingConstraint } from './open-shape.js';
import { Growth, comesBefore, lineageOfTemplate, mixedHint, stoppedHint, type Lineage } from './growth.js';
import { KNOWN_HASH_META, KNOWN_META, textsIn, USES_META, wholeEntry, type Known, type Use } from './known.js';
import { brandOf, FUNCTION_REF, isBareFunction, isBrandAmongData, isFunction, isOfFunctions, isUnreadPart, isValuePart } from './intersection-parts.js';
import { installedFieldsOf, MOST_INSTALLED_FIELDS, type InstalledFields } from './installed-fields.js';
import { DEFAULT_HASH_DEPTH, LEADS_TO_UNREAD_META, structuralHashesOf, UNREAD_PARTS_META } from './structural-hash.js';
import { EMPTY_OBJECT_REF, formatFieldKey, formatTypeRef, parseTypeRef, type TypeRef } from './type-ref.js';
import { wholeNameOf } from './whole-name.js';
import { WrittenValue } from './written-empty.js';
import { lineAndColumnAt, startLineOf } from '../line-numbers.js';
import { mayClimbTo, upwardCeilingOf } from '../upward-walk.js';
import { installCeilingOf } from '../workspace.js';
import { hasOtherServices, isLocalPackage, isOfOtherService } from '../local-packages.js';
import { mountedSourceOf } from '../stand-ins.js';

/** What is written of a constraint, whose objects may have more fields than it names (R239). */
const openedRef = (ref: TypeRef): TypeRef => {
  if (!/type:|\{/.test(ref)) return ref;
  const { kind } = parseTypeRef(ref);
  return kind === 'id' || kind === 'object' ? `${ref}&object` : 'unknown';
};

export interface TypeCollectorOptions {
  builder: GraphBuilder;
  /** Owning repository, used as the scope of ids for types declared here. */
  repo: string;
  /** Absolute path of the repository root, for repo-relative declaration paths. */
  repoDir?: string;
  /** Packages whose types are read in full rather than stubbed. */
  sharedPackages?: readonly string[];
  /** How deep anonymous shapes are written out before a reference is used. */
  maxDepth?: number;
  fieldMetaReaders?: readonly FieldMetaReader[];
  report?: (row: Unresolved) => void;
}

/** Shapes the language provides that are written as references, not expanded. */
const GENERIC_BUILTINS = new Set(['Map', 'Set', 'ReadonlyMap', 'ReadonlySet', 'Record', 'Promise']);

/** The `import("…").` the checker writes in front of a name it cannot reach from the site. */
const IMPORT_QUALIFIER = /import\("[^"]*"\)\./g;
const SYMBOL_KEYED = '__@';

/**
 * A type written as it reads at the site: in its terms, and with no
 * `import("/absolute/path").Name` left over for a name that site cannot
 * reach - that path is the machine's, so a graph holding it differs between
 * two checkouts of the same commit.
 */
const writtenAt = (type: Type, site: TsNode): string =>
  type.getText(site).replace(IMPORT_QUALIFIER, '');

/** Why a type met at a site did not resolve; a site the question cannot be asked of says nothing. */
const unresolvedTypeCause = (site: TsNode, written: string): FollowCause | undefined => {
  try {
    return causeOfUnresolvedType(site, written);
  } catch {
    return undefined;
  }
};

/**
 * A declaration file belonging to the language itself rather than to a
 * dependency. Its types are shapes every program has, so recording where they
 * came from says nothing.
 */
export const isLibFile = (filePath: string): boolean =>
  /\/lib\.[^/]*\.d\.ts$/.test(filePath);

const PRIMITIVE_NAMED = new Set(['Date', 'Buffer']);

const ASYNC_WRAPPERS = new Set(['Promise', 'Observable']);

/**
 * How many types are read inside one another before the next one waits for its
 * turn (R259). A chain of types may be longer than the stack, and how much of it
 * the stack holds differs from run to run.
 */
const MOST_INSIDE = 50;

/**
 * Adds `null` to a reference whose declaration writes it and whose checked type
 * lost it.
 *
 * Without `strictNullChecks` the compiler folds `string | null` into `string`,
 * so the type says the field never holds null while the declaration says it
 * does. The declaration is what a reader wrote and what the wire carries, and a
 * sender dutifully sending the `null` it was promised would otherwise read as
 * breaking a contract that allows it.
 */
const withWrittenNull = (ref: TypeRef, declaration: FieldDeclaration, type: Type): TypeRef => {
  const written = declaration.getTypeNode();
  if (written === undefined || !Node.isUnionTypeNode(written)) return ref;
  const writesNull = written
    .getTypeNodes()
    .some((member) => Node.isLiteralTypeNode(member) && member.getText() === 'null');
  if (!writesNull) return ref;
  if (type.isNull() || (type.isUnion() && type.getUnionTypes().some((member) => member.isNull()))) {
    return ref;
  }
  let ast;
  try {
    ast = parseTypeRef(ref);
  } catch {
    return ref;
  }
  const members = ast.kind === 'union' ? ast.members : [ast];
  if (members.some((member) => member.kind === 'primitive' && member.name === 'null')) return ref;
  return formatTypeRef({ kind: 'union', members: [...members, { kind: 'primitive', name: 'null' }] });
};

/**
 * Drops `undefined` from a union.
 *
 * A field already carries an optional flag, so repeating it inside the type adds
 * nothing and makes two sides of a boundary look different when they are not.
 */
const withoutUndefined = (ref: TypeRef): TypeRef => {
  let ast;
  try {
    ast = parseTypeRef(ref);
  } catch {
    return ref;
  }
  if (ast.kind !== 'union') return ref;
  const kept = ast.members.filter(
    (member) => !(member.kind === 'primitive' && member.name === 'undefined'),
  );
  if (kept.length === 0 || kept.length === ast.members.length) return ref;
  return formatTypeRef(kept.length === 1 ? (kept[0] as typeof ast.members[number]) : { kind: 'union', members: kept });
};

/**
 * The literal a property of a returned object literal is written as.
 *
 * `return { ok: true }` always sends `true`, but the checker widens a literal's
 * property to `boolean` because the object could be changed later. An object
 * that is returned where it is written cannot be, so the value written is the
 * value sent, and a receiver declaring `ok: true` agrees with it.
 */
const answeredLiteral = (declaration: TsNode): Type | undefined => {
  if (!Node.isPropertyAssignment(declaration)) return undefined;
  const initializer = declaration.getInitializer();
  if (
    initializer === undefined ||
    !(
      Node.isTrueLiteral(initializer) ||
      Node.isFalseLiteral(initializer) ||
      Node.isStringLiteral(initializer) ||
      Node.isNumericLiteral(initializer)
    )
  ) {
    return undefined;
  }
  let holder: TsNode | undefined = declaration.getParent();
  let above = holder?.getParent();
  while (above !== undefined && (Node.isParenthesizedExpression(above) || Node.isAsExpression(above))) {
    holder = above;
    above = above.getParent();
  }
  const returned =
    above !== undefined &&
    (Node.isReturnStatement(above) || (Node.isArrowFunction(above) && above.getBody() === holder));
  return returned ? initializer.getType() : undefined;
};

/** A property written in an object literal, whether spelled out or shorthand. */
const isLiteralProperty = (declaration: TsNode | undefined): boolean =>
  declaration !== undefined &&
  (Node.isPropertyAssignment(declaration) || Node.isShorthandPropertyAssignment(declaration));

const isDataProperty = (declaration: TsNode | undefined): declaration is FieldDeclaration =>
  declaration !== undefined &&
  (Node.isPropertyDeclaration(declaration) || Node.isPropertySignature(declaration));

const packageOf = (filePath: string): string | undefined => {
  const marker = '/node_modules/';
  const at = filePath.lastIndexOf(marker);
  if (at < 0) return undefined;
  const parts = filePath.slice(at + marker.length).split('/');
  const [first, second] = parts;
  if (first === undefined) return undefined;
  return first.startsWith('@') && second !== undefined ? `${first}/${second}` : first;
};

interface Pending {
  id: string;
  entry: TypeEntry;
}

/** A generic that another one leads to, which is read once everything written is (R259). */
interface Derived {
  readonly id: string;
  readonly name: string;
  readonly declaredIn: string;
  readonly declaration: TsNode;
  readonly args: readonly TypeRef[];
  readonly type: Type;
  readonly from: Lineage;
  /** Whether it is on the way to itself, with arguments it had before in another order or number. */
  readonly isMix?: boolean;
  readonly read: (lineage: Lineage) => void;
}

/** What stands under a key that is no field's name, in the path of a place. */
const ANY_KEY = '*';

/** A type with nothing to compare: what is under the keys of a `Record<string, unknown>`. */
const saysNothing = (type: Type): boolean => type.isAny() || type.isUnknown();

/** The type under every key of a type with no list of its keys, where that says something. */
const indexOf = (type: Type): Type | undefined => {
  const index = type.getStringIndexType() ?? type.getNumberIndexType() ?? valueOfPatterns(patternKeysOf(type));
  return index === undefined || saysNothing(index) ? undefined : index;
};

/**
 * The fields of `Record<'x' | 'y', Order>`, which are declared nowhere. Those of
 * `({ message }) => …` are not either, where nothing says what it is given, and
 * they are what the code takes out and no type anybody wrote.
 */
const listedKeys = (type: Type): TsSymbol[] =>
  (type.getObjectFlags() & ts.ObjectFlags.Mapped) !== 0 ? type.getProperties().filter((property) => property.getDeclarations().length === 0 && !property.getName().startsWith(SYMBOL_KEYED)) : [];

/** Whether code is written in a function, or a class or an object of them, of this name. */
const holdsCode = (node: TsNode): node is TsNode & { getName(): string | undefined } => {
  if (Node.isMethodDeclaration(node) || Node.isFunctionDeclaration(node) || Node.isClassDeclaration(node)) return true;
  if (!Node.isVariableDeclaration(node) && !Node.isPropertyDeclaration(node) && !Node.isPropertyAssignment(node)) return false;
  const value = node.getInitializer();
  return Node.isArrowFunction(value) || Node.isFunctionExpression(value) || Node.isObjectLiteralExpression(value) || Node.isClassExpression(value);
};

/** `src/client.ts:Client.load`, as the id of a function names it, from the outermost name to the innermost. */
const functionAt = (file: string, site: TsNode): string => {
  const names = [site, ...site.getAncestors()].flatMap((node) => (holdsCode(node) ? (node.getName() ?? []) : []));
  return `${file}:${names.reverse().join('.')}`;
};

/** The hashes of what is behind each place where reading ended, by the path of the field; several where the field is a choice. */
type HashesBehind = Map<string, Set<string>>;

interface Place {
  readonly path: string[];
  readonly behind: HashesBehind;
}

/** The uses of one text, each once, with the calls it is in. */
type UsesHere = Map<string, { readonly use: Use; readonly calls: Set<string> }>;

/** The calls a value or a type is written in, from the innermost to the function around them, as the ids of calls say their place. */
const callsAround = (site: TsNode): string[] => {
  const found: string[] = [];
  for (let node: TsNode | undefined = site; node !== undefined && !holdsCode(node); node = node.getParent()) {
    if (!Node.isCallExpression(node) && !Node.isNewExpression(node)) continue;
    const { line, column } = lineAndColumnAt(node.getSourceFile(), node.getStart());
    found.push(`${line}:${column}`);
  }
  return found;
};

/** The uses in one order; the calls only of those that are of one function and one kind and say different things, or a graph would change with every line. */
const writtenUses = (uses: UsesHere): Use[] => {
  const all = [...uses].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, each]) => each);
  const isAlone = ({ use }: { use: Use }): boolean => all.every(({ use: other }) => other === use || other.at !== use.at || other.as !== use.as);
  return all.map(({ use, calls }) => (calls.size === 0 || isAlone({ use }) ? use : { ...use, calls: [...calls].sort() }));
};

const writtenBehind = (behind: HashesBehind): Record<string, string> =>
  Object.fromEntries([...behind].map(([at, hashes]) => [at, [...hashes].sort().join('+')] as const).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Builds the type registry.
 *
 * Nothing here knows about any particular library. It reads what the type
 * system says, writes each named declaration into the registry once, and hands
 * back a reference. Anything without a name is written out in place, up to a
 * depth, so that a recursive structure cannot expand forever.
 *
 * Entries are registered at the end rather than as they are found, because a
 * structural hash can only be taken once everything it refers to is known.
 */
export class TypeCollector {
  readonly #builder: GraphBuilder;
  readonly #repo: string;
  readonly #repoDir: string | undefined;
  readonly #shared: ReadonlySet<string>;
  readonly #maxDepth: number;
  readonly #readers: readonly FieldMetaReader[];
  readonly #report: (row: Unresolved) => void;

  readonly #pending = new Map<string, Pending>();
  readonly #started = new Set<string>();
  readonly #packages = new Map<string, { dir: string; name: string } | null>();
  /** The top of the repository {@link #repoDir} is in, as it is spelled and as it is, once it was asked. */
  #ceilings: readonly string[] | undefined;
  /** Which declaration each id was claimed by, so a repeated name gets its own id. */
  readonly #idOwner = new Map<string, string>();
  /** What each entry several services read was declared by (R235), and whether a field is optional with no annotation asked. */
  readonly #declared = new Map<string, { text: string | undefined; source: SourceFile; called?: string; at?: string; folder?: string }>();
  /** The packages types were taken from that are other services, where they are that service's own (R262). */
  readonly #ofServices = new Set<string>();
  readonly #optionalAsDeclared = new Map<TypeField, boolean>();
  /** The entries that wait until the ones being read are done, in the order they were met (R259). */
  readonly #waiting: Array<() => void> = [];
  #isDraining = false;
  /** The parts of intersections that were said not to be read. */
  readonly #saidUnread = new Set<string>();
  /** The entries being read, the innermost last, and those with something in them that could not be read. */
  readonly #reading: Array<{ id: string; lineage: Lineage | undefined }> = [];
  readonly #cut = new Set<string>();
  /** Where in an entry, or in a shape written in place, what is being read is. */
  #place: Place | undefined;
  /** What lies behind the shapes written in place, by their references. */
  readonly #inPlace = new Map<TypeRef, { declaredIn: string; behind: HashesBehind; uses: UsesHere }>();
  readonly #noMore = new Map<TypeRef, { declaredIn: string; uses: UsesHere }>();
  /** What lies behind the type asked for from outside that is being read. */
  #asking: HashesBehind | undefined;
  /** What that type is where a whole function was asked for. */
  #asWhat: string | undefined;
  /** Whether what a text leaves out is written too, and whether something was left out since that was last asked (R259). */
  #isWhole = false;
  #isLess = false;
  /** The generics with something left out of the text of an argument: their entry may be of many. */
  readonly #ofLess = new Set<string>();
  readonly #behind = new Behind((declaration) => {
    const name = (declaration as TsNode & { getName?(): string | undefined }).getName?.() ?? '';
    if (isLibFile(declaration.getSourceFile().getFilePath())) return name;
    const { scope, external } = this.#scopeOf(declaration);
    return external ? `${scope}#${name}` : undefined;
  });
  readonly #growth = new Growth();
  readonly #saidStopped = new Set<string>();
  /** What was asked for from outside, and what generics lead to, until everything written is read. */
  readonly #asked = new Set<TypeRef>();
  readonly #derived = new Map<string, Derived>();
  /** Whether what generics lead to is being read, so that it is known what is written. */
  #isDeriving = false;
  /** The object being written out, for what the code says of its fields (R243). */
  #holder: WrittenValue | undefined;
  /** Type parameters whose constraint is being written, which may name them again. */
  readonly #constraining = new Set<unknown>();
  /** The declaration whose template is being written, innermost last; nothing where an entry is no template. */
  readonly #templates: Array<TsNode | undefined> = [];
  /** The declarations whose entries are being written, innermost last. */
  readonly #written: TsNode[] = [];
  /** The types without their installed fields, by where they are declared, for each two packages. */
  readonly #leftOut = new Map<string, Map<string, { file: string; line: number; name: string }>>();
  readonly #installedIn = new Map<SourceFile, string | undefined>();
  /** Whether a type parameter is written by its name alone, as a signature that is read by people has it. */
  #isNaming = false;
  /** Whether a type parameter was written since a signature was begun. */
  #hasParameter = false;
  #finalized = false;

  constructor(options: TypeCollectorOptions) {
    this.#builder = options.builder;
    this.#repo = options.repo;
    this.#repoDir = options.repoDir;
    this.#shared = new Set(options.sharedPackages ?? []);
    this.#maxDepth = options.maxDepth ?? DEFAULT_HASH_DEPTH;
    this.#readers = options.fieldMetaReaders ?? [];
    this.#report = (row) => {
      // A signature read again for its names has said before what it did not know.
      if (!this.#isNaming && !this.#isWhole) options.report?.(row);
    };
  }

  get size(): number {
    return this.#pending.size;
  }

  /** `Promise<T>` and `Observable<T>` describe delivery, not shape. */
  unwrapAsync(type: Type): Type {
    let current = type;
    for (let depth = 0; depth < 8; depth += 1) {
      const name = current.getSymbol()?.getName() ?? current.getAliasSymbol()?.getName();
      if (name === undefined || !ASYNC_WRAPPERS.has(name)) return current;
      const [argument] = current.getTypeArguments();
      if (argument === undefined) return current;
      current = argument;
    }
    return current;
  }

  /**
   * The parameter types and return type of a function, and the same parameters
   * with their names, as a `Signature` for the function's own node.
   *
   * A destructured parameter has no one name, so it is called by the pattern
   * as written, which is what a reader would look for in the source.
   *
   * The bare references say of a type parameter that it is one (`unknown&T`),
   * for whoever compares them; the signature has its name alone, as in the source.
   */
  collectSignature(fn: {
    getParameters(): Array<{
      getType(): Type;
      getName(): string;
      isOptional?(): boolean;
      isRestParameter?(): boolean;
    }>;
    getReturnType(): Type;
  } & TsNode): { params: TypeRef[]; returns: TypeRef; signature: Signature } {
    const parameters = fn.getParameters();
    const collect = (): { params: TypeRef[]; returns: TypeRef } => ({
      params: parameters.map((parameter, at) => this.#as(String(at), () => this.collectType(parameter.getType(), fn))),
      returns: this.#as('returns', () => this.collectType(this.unwrapAsync(fn.getReturnType()), fn)),
    });
    this.#hasParameter = false;
    const { params, returns } = collect();
    const named = this.#hasParameter ? this.#byName(collect) : { params, returns };
    const signature: Signature = {
      params: parameters.map((parameter, index) => {
        // A rest parameter counts as optional to the checker; saying both
        // would say the same thing twice.
        const rest = parameter.isRestParameter?.() === true;
        return {
          name: parameter.getName(),
          type: named.params[index] as TypeRef,
          ...(!rest && parameter.isOptional?.() === true ? { optional: true as const } : {}),
          ...(rest ? { rest: true as const } : {}),
        };
      }),
      returns: named.returns,
    };
    return { params, returns, signature };
  }

  /** What is collected with each type parameter by its name alone. Everything it names was registered before. */
  #byName<Collected>(collect: () => Collected): Collected {
    this.#isNaming = true;
    try {
      return collect();
    } finally {
      this.#isNaming = false;
    }
  }

  /** Collects a part of a function, which is asked for with the whole function as the place. */
  #as<Collected>(what: string, collect: () => Collected): Collected {
    this.#asWhat = what;
    try {
      return collect();
    } finally {
      this.#asWhat = undefined;
    }
  }

  /** What is written of a type, and beside it the whole, where the text leaves something out that is known. */
  #both(write: () => TypeRef): { ref: TypeRef; whole?: TypeRef } {
    if (this.#isWhole || this.#isNaming) return { ref: write() };
    const around = this.#isLess;
    this.#isLess = false;
    const ref = write();
    const isLess = this.#isLess;
    this.#isLess = around || isLess;
    if (!isLess) return { ref };
    this.#isWhole = true;
    try {
      const whole = write();
      return whole === ref ? { ref } : { ref, whole };
    } finally {
      this.#isWhole = false;
    }
  }

  collectType(type: Type, site: TsNode, depth = 0): TypeRef {
    const isAsked = depth === 0 && this.#reading.length === 0 && this.#place === undefined && this.#asking === undefined && !this.#isDeriving && !this.#isNaming;
    if (!isAsked) return this.#collected(type, site, depth);
    const behind: HashesBehind = new Map();
    this.#asking = behind;
    this.#isLess = false;
    try {
      const { ref, whole } = this.#both(() => this.#collected(type, site, depth));
      if (whole !== undefined || behind.size > 0) this.#keepUse(this.#entryInPlace(ref, site).uses, site, whole, behind);
      else if (/\bobject\b|\{/.test(ref)) this.#keepUse(this.#saidNoMore(ref, site).uses, site);
      return ref;
    } finally {
      this.#asking = undefined;
    }
  }

  /** What a call is read as, which is written at the same place as what it sends and is another type (R259). */
  collectAnswer(type: Type, call: TsNode): TypeRef {
    return this.#as('answer', () => this.collectType(type, call));
  }

  /** Keeps who writes a type that has its text for a name, and what is known of it there. */
  #keepUse(uses: UsesHere, site: TsNode, known?: TypeRef, behind: HashesBehind = new Map()): void {
    const file = this.#fileOf(site);
    const as = this.#asWhat ?? (Node.isParameterDeclaration(site) ? String(site.getChildIndex() >> 1) : Node.isTypeNode(site) ? 'type' : 'value');
    const use: Use = { at: functionAt(file, site), as, ...(known === undefined ? {} : { known }), ...(behind.size === 0 ? {} : { behind: writtenBehind(behind) }) };
    const key = JSON.stringify(use);
    const kept = uses.get(key) ?? { use, calls: new Set<string>() };
    uses.set(key, kept);
    if (this.#asWhat === undefined || as === 'answer') for (const call of callsAround(site)) kept.calls.add(call);
  }

  /** The uses of a text at places where the source says no more than it does. */
  #saidNoMore(ref: TypeRef, site: TsNode): { declaredIn: string; uses: UsesHere } {
    const kept = this.#noMore.get(ref) ?? { declaredIn: `${this.#repo}#${this.#fileOf(site)}`, uses: new Map() };
    this.#noMore.set(ref, kept);
    return kept;
  }

  /**
   * Writes those down where another place knows more of the same text, or of one
   * in it, so that nobody takes what is known there for what is sent here.
   */
  #writeNoMore(): void {
    const known = new Set([...this.#inPlace].flatMap(([ref, { uses }]) => (uses.size === 0 ? [] : [ref])));
    if (known.size === 0) return;
    for (const [ref, { declaredIn, uses }] of this.#noMore) {
      if (!textsIn(ref).some((text) => known.has(text))) continue;
      const kept = this.#inPlace.get(ref) ?? { declaredIn, behind: new Map(), uses: new Map() };
      this.#inPlace.set(ref, kept);
      for (const [key, use] of uses) kept.uses.set(key, use);
    }
  }

  #entryInPlace(ref: TypeRef, site: TsNode): { declaredIn: string; behind: HashesBehind; uses: UsesHere } {
    const kept = this.#inPlace.get(ref) ?? { declaredIn: `${this.#repo}#${this.#fileOf(site)}`, behind: new Map(), uses: new Map() };
    this.#inPlace.set(ref, kept);
    return kept;
  }

  #collected(type: Type, site: TsNode, depth: number): TypeRef {
    try {
      const ref = this.#collect((depth === 0 && type.compilerType === site.getType().compilerType ? declaredUnsettled(site) : undefined) ?? type, site, depth);
      if (this.#reading.length === 0 && !this.#isDeriving) this.#asked.add(ref);
      return ref;
    } catch {
      // A type the checker cannot describe is recorded as unknown rather than
      // allowed to abort a whole extraction.
      this.#cutHere();
      this.#keepBehind(type, site);
      this.#reportUnread(type, site);
      return 'unknown';
    }
  }

  /** Keeps the form of the keys of a record, which no reference can say, and where it is not known what is under them that as well. */
  #keepPattern(type: Type, site: TsNode): void {
    const keys = patternKeysOf(type);
    if (keys.length === 0) return;
    const isRead = valueOfPatterns(keys) !== undefined && type.getStringIndexType() === undefined && type.getNumberIndexType() === undefined;
    if (isRead) this.#at(ANY_KEY, () => this.#keepBehind(type, site, hashOf(keys.map(({ key }) => key).join('|'))));
    else this.#keepBehind(type, site);
  }

  /** Keeps what lies behind the place being read, which is not read any further. */
  #keepBehind(type: Type, site: TsNode, known?: string): void {
    const hash = this.#isNaming ? undefined : (known ?? this.#hashBehind(type, site));
    if (hash === undefined || this.#place === undefined) return;
    const { path, behind } = this.#place;
    const at = path.join('.');
    behind.set(at, (behind.get(at) ?? new Set()).add(hash));
  }

  #hashBehind(type: Type, site: TsNode): string | undefined {
    try {
      return this.#behind.of(type, site);
    } catch {
      return undefined;
    }
  }

  /** Writes a shape in place. Where it is in no entry, what lies behind it has one of its own. */
  #shape<Ref extends TypeRef | undefined>(site: TsNode, write: () => Ref): Ref {
    if (this.#place !== undefined) return write();
    const place: Place = { path: [], behind: new Map() };
    this.#place = place;
    try {
      const ref = write();
      if (ref !== undefined && place.behind.size > 0) this.#keepInPlace(ref, site, place.behind);
      return ref;
    } finally {
      this.#place = undefined;
    }
  }

  #keepInPlace(ref: TypeRef, site: TsNode, behind: HashesBehind): void {
    const written = parseTypeRef(ref);
    const shape = formatTypeRef(written.kind === 'intersection' ? (written.members.find(({ kind }) => kind === 'object') ?? written) : written);
    for (const each of [this.#asking, this.#isWhole ? undefined : this.#entryInPlace(shape, site).behind]) {
      for (const [at, hashes] of behind) each?.set(at, new Set([...(each.get(at) ?? []), ...hashes]));
    }
  }

  /** Reads what is a field of what is being read. */
  #at<T>(field: string, read: () => T): T {
    this.#place?.path.push(field);
    try {
      return read();
    } finally {
      this.#place?.path.pop();
    }
  }

  #reportUnread(type: Type, site: TsNode): void {
    let symbol: string;
    try {
      symbol = writtenAt(type, site);
    } catch {
      symbol = type.getAliasSymbol()?.getName() ?? type.getSymbol()?.getName() ?? 'a type';
    }
    this.#report({
      file: this.#fileOf(site),
      line: startLineOf(site),
      reason: 'type-unread',
      hint: 'The checker gave up on this type, so what has it is not compared. Write a simpler type, or compare it by hand.',
      symbol,
      level: 'info',
    });
  }

  #cutHere(): void {
    const id = this.#reading.at(-1)?.id;
    if (id !== undefined) this.#cut.add(id);
  }

  /** Reads what is in an entry, so that what cannot be read is known to be missing from it. */
  #within(id: string, lineage: Lineage | undefined, read: () => TypeEntry): TypeEntry {
    const around = this.#place;
    const [isWhole, isLess] = [this.#isWhole, this.#isLess];
    const place: Place = { path: [], behind: new Map() };
    this.#place = place;
    this.#isWhole = false;
    this.#reading.push({ id, lineage });
    try {
      const entry = read();
      return place.behind.size === 0 ? entry : { ...entry, meta: { ...entry.meta, [BEHIND_META]: writtenBehind(place.behind) } };
    } finally {
      this.#reading.pop();
      this.#place = around;
      this.#isWhole = isWhole;
      this.#isLess = isLess;
    }
  }

  /**
   * Reads one entry, now or, inside many others, once those are done (R259).
   *
   * One that cannot be read is there all the same, as one nothing is known of:
   * its id was given out, and whatever is compared with it has to say so.
   */
  #read(id: string, lineage: Lineage | undefined, type: Type, site: TsNode, entryOf: () => TypeEntry, unread: Pick<TypeEntry, 'name' | 'declaredIn'>): void {
    const read = (): void => {
      try {
        this.#add(id, this.#within(id, lineage, entryOf));
      } catch {
        this.#addUnread(id, unread, 'the checker gave up on it', this.#hashBehind(type, site));
        this.#reportUnread(type, site);
      }
    };
    if (this.#reading.length >= MOST_INSIDE) {
      this.#waiting.push(read);
      return;
    }
    read();
    if (this.#reading.length > 0 || this.#isDraining) return;
    this.#isDraining = true;
    try {
      for (const next of this.#waiting) next();
    } finally {
      this.#waiting.length = 0;
      this.#isDraining = false;
    }
  }

  #addUnread(id: string, { name, declaredIn }: Pick<TypeEntry, 'name' | 'declaredIn'>, why: string, behind: string | undefined): void {
    this.#add(id, { name, kind: 'unknown', declaredIn, structuralHash: '', meta: { unread: why, ...(behind === undefined ? {} : { [BEHIND_META]: { '': behind } }) } });
  }

  #collect(type: Type, site: TsNode, depth: number): TypeRef {
    if ((type.compilerType as { intrinsicName?: string }).intrinsicName === 'error') {
      const written = writtenAt(type, site);
      this.#cutHere();
      this.#report({
        file: this.#fileOf(site),
        line: startLineOf(site),
        reason: 'type-unresolved',
        hint: 'The checker could not resolve this type. Install the dependencies or fix the tsconfig paths.',
        symbol: written,
        // Which package, or which import, it could not resolve (P75).
        ...causeMeta(unresolvedTypeCause(site, written)),
      });
      return 'unknown';
    }

    if (type.isString()) return 'string';
    if (type.isNumber()) return 'number';
    if (type.isBoolean()) return 'boolean';
    if (type.isBigInt()) return 'bigint';
    if ((type.getFlags() & ts.TypeFlags.ESSymbolLike) !== 0) return 'symbol';
    if (type.isNull()) return 'null';
    if (type.isUndefined()) return 'undefined';
    if (type.isVoid()) return 'void';
    if (type.isNever()) return 'never';
    if (type.isUnknown()) return 'unknown';
    if (type.isAny()) return 'any';

    if (type.isTypeParameter()) return this.#parameter(type, site, depth);
    // `T["name"]`, `keyof T`, `T extends string ? A : B`: what it is depends on
    // what `T` will be, and only the first is of a type that is known (R239).
    if (isUnsettled(type)) {
      if ((type.getFlags() & ts.TypeFlags.StringLike) !== 0) return 'string';
      const settled = settledAs(type);
      return settled === undefined ? 'unknown' : openedRef(this.#collect(settled, site, depth));
    }

    // As the reader of these texts takes it: a quote in it does not end it.
    if (type.isStringLiteral()) return formatTypeRef({ kind: 'literal', value: String(type.getLiteralValue()) });
    if (type.isNumberLiteral()) return String(type.getLiteralValue());
    if (type.isBooleanLiteral()) return type.getText() === 'true' ? 'true' : 'false';

    if (type.isArray()) {
      const element = type.getArrayElementType();
      const inner = element === undefined ? 'unknown' : this.collectType(element, site, depth);
      // As it is written everywhere: `((A&B)[])[]` would be another id than `(A&B)[][]`, for one type.
      return inner.includes('|') || inner.includes('&') ? formatTypeRef({ kind: 'array', element: parseTypeRef(inner) }) : `${inner}[]`;
    }

    if (type.isTuple()) return `[${this.#placesOf(type, site, depth).join(',')}]`;

    const aliasSymbol = type.getAliasSymbol();
    if (aliasSymbol !== undefined && (type.isUnion() || type.isIntersection())) {
      const named = this.#registerNamed(type, aliasSymbol, site, depth);
      if (named !== undefined) return named;
    }

    if (type.isUnion()) {
      // Sorted, so that the same union always reads the same way whatever order
      // the checker happened to produce its members in.
      return type
        .getUnionTypes()
        .map((member) => this.collectType(member, site, depth))
        .sort()
        .join('|');
    }

    if (type.isIntersection()) {
      return (
        this.#shape(site, () => this.#rewritten(type, site, depth)) ??
        this.#partsOf(type)
          .map((member) => (brandOf(member) === 'maybe' ? 'object' : this.collectType(member, site, depth)))
          .join('&')
      );
    }

    const symbol = type.getSymbol() ?? aliasSymbol;
    if (symbol === undefined) return this.#inlineObject(type, site, depth);

    const name = symbol.getName();
    if (PRIMITIVE_NAMED.has(name)) return name;
    if (GENERIC_BUILTINS.has(name)) {
      const args = type.getTypeArguments().map((argument) => this.collectType(argument, site, depth));
      return args.length === 0 ? name : `${name}<${args.join(',')}>`;
    }

    const named = this.#registerNamed(type, symbol, site, depth);
    if (named !== undefined) return named;

    return this.#inlineObject(type, site, depth);
  }

  /** The places of a tuple. Which of them may be left out or repeated is only in the whole. */
  #placesOf(type: Type, site: TsNode, depth: number): TypeRef[] {
    const { elementFlags } = (type.compilerType as ts.TupleTypeReference).target;
    return type.getTupleElements().map((element, at) => {
      const ref = this.collectType(element, site, depth);
      const flags = elementFlags[at] ?? ts.ElementFlags.Required;
      if ((flags & ts.ElementFlags.Required) !== 0) return ref;
      const isRepeated = (flags & ts.ElementFlags.Variable) !== 0;
      if (!isRepeated && withoutUndefined(ref) !== ref) return ref;
      this.#isLess = true;
      if (!this.#isWhole) return ref;
      if (!isRepeated) return `${ref}|undefined`;
      // `...T`, of a type parameter: how many there are and what they are is not known.
      return `...${formatTypeRef({ kind: 'array', element: parseTypeRef((flags & ts.ElementFlags.Rest) === 0 ? 'unknown' : ref) })}`;
    });
  }

  /**
   * A type parameter (R239). In the template of a type it is its name, and the
   * entry says which names are parameters. Anywhere else nothing would tell it
   * from a type of the platform with one name alone, so it is written as what is
   * known of it: `type:web#Named&object`, `number&unknown`, or `unknown&T`.
   */
  #parameter(type: Type, site: TsNode, depth: number): TypeRef {
    const name = this.#argument(type, site, depth);
    if (this.#isNaming || isParameterOf(type, this.#templates.at(-1))) return name;
    this.#hasParameter = true;
    const constraint = this.#constraining.has(type.compilerType) ? undefined : tellingConstraint(type);
    if (constraint === undefined) return `unknown&${name}`;
    this.#constraining.add(type.compilerType);
    try {
      const ref = this.collectType(constraint, site, depth);
      if (ref.startsWith('type:') || ref.startsWith('{')) return `${ref}&object`;
      return ref === 'string' || ref === 'number' || ref === 'boolean' ? `${ref}&unknown` : `unknown&${name}`;
    } finally {
      this.#constraining.delete(type.compilerType);
    }
  }

  /** What stands in the brackets of a generic: a type parameter is its name there. */
  #argument(type: Type, site: TsNode, depth: number): TypeRef {
    if (!type.isTypeParameter()) return this.collectType(type, site, depth);
    this.#report({
      file: this.#fileOf(site),
      line: startLineOf(site),
      reason: 'type-generic-uninstantiated',
      hint: 'The type argument is not known here, so the reference names the parameter.',
      symbol: writtenAt(type, site),
      level: 'info',
    });
    return writtenAt(type, site);
  }

  /**
   * An intersection in which a later part wrote over an earlier one, as the one
   * object it is, which is how the same object is written with a spread (R239).
   */
  #rewritten(type: Type, site: TsNode, depth: number): TypeRef | undefined {
    if (depth >= this.#maxDepth) return undefined;
    const written = rewrittenFields(type, site);
    if (written === undefined) return undefined;
    const fields = [...written].map(([name, { from, isReplaceable }]) => {
      const refs = from.map((symbol) => {
        const declaration = symbol.getDeclarations()[0] ?? site;
        return withoutUndefined(this.#at(name, () => this.collectType(symbol.getTypeAtLocation(declaration), declaration, depth + 1)));
      });
      const isOptional = from.every((symbol) => symbol.hasFlags(ts.SymbolFlags.Optional) || isBrandAmongData(symbol, symbol.getTypeAtLocation(symbol.getDeclarations()[0] ?? site)));
      return `${formatFieldKey(name)}${isOptional ? '?' : ''}:${isReplaceable ? 'unknown' : [...new Set(refs)].sort().join('|')}`;
    });
    return `{${fields.join(';')}}${isOpenShape(type) ? '&object' : ''}`;
  }

  /** The parts of an intersection that are sent: of `string & { __brand: 'Id' }` the text, whose brand is nowhere but in the type (R257). */
  #partsOf(type: Type): Type[] {
    const parts = type.getIntersectionTypes();
    if (parts.some(isValuePart)) return parts.filter((part) => isValuePart(part) || isUnreadPart(part));
    const sent = parts.filter((part) => brandOf(part) !== 'sure' && !isBareFunction(part));
    if (sent.length > 0) return sent;
    const first = parts.find(isBareFunction);
    return first === undefined ? parts : [first];
  }

  #fileOf(node: TsNode): string {
    return normalizeFilePath(node.getSourceFile().getFilePath(), this.#repoDir);
  }

  /**
   * Which package a file belongs to, by the nearest manifest above it.
   *
   * Going by the path alone would be wrong wherever a package is reached
   * through a link rather than a copy, which is how a workspace resolves its own
   * packages: the file then has no `node_modules` in its path at all.
   */
  #packageOf(filePath: string): { dir: string; name: string } | undefined {
    let dir = dirname(filePath);
    const ceiling = upwardCeilingOf(dir);
    for (let up = 0; up < 12; up += 1) {
      // Never a manifest outside the checkout the file is in (P334).
      if (!mayClimbTo(dir, ceiling)) return undefined;
      const cached = this.#packages.get(dir);
      if (cached !== undefined) return cached ?? undefined;
      const manifest = join(dir, 'package.json');
      if (existsSync(manifest)) {
        try {
          const name = (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string }).name;
          const found = name === undefined ? undefined : { dir, name };
          this.#packages.set(dir, found ?? null);
          return found;
        } catch {
          this.#packages.set(dir, null);
          return undefined;
        }
      }
      const parent = dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
    return undefined;
  }

  /** Scope an id belongs to: this repository, a shared package, or a dependency. */
  #scopeOf(declaration: TsNode): { scope: string; external: boolean; declaredIn: string } {
    // One of the repository's own packages, whose types are read though nothing lists it (R256).
    const mounted = this.#mountedPackage(declaration);
    if (mounted !== undefined) return { scope: mounted.name, external: false, declaredIn: mounted.name };
    const filePath = declaration.getSourceFile().getFilePath();
    const local = {
      scope: this.#repo,
      external: false,
      declaredIn: `${this.#repo}#${normalizeFilePath(filePath, this.#repoDir)}`,
    };

    const owner = this.#packageOf(filePath);
    if (owner === undefined) {
      return packageOf(filePath) === undefined
        ? local
        : { scope: packageOf(filePath) as string, external: true, declaredIn: packageOf(filePath) as string };
    }
    if (this.#repoDir !== undefined && resolve(owner.dir) === resolve(this.#repoDir)) return local;
    // One manifest at the root for every application and library (R235): what it holds is the applications' own code,
    // in no package of its own, and `sharedPackages` still makes one type of what each application reads of it.
    const hasNoPackage = this.#repoDir !== undefined && isWithinDir(this.#repoDir, owner.dir) && this.#isInRepository(filePath);
    if (hasNoPackage && isWithinDir(filePath, this.#repoDir as string)) return local;
    if (this.#shared.has(owner.name)) {
      return { scope: owner.name, external: false, declaredIn: owner.name };
    }
    if (!hasNoPackage && isLocalPackage(declaration.getProject(), owner.dir)) return { scope: owner.name, external: false, declaredIn: owner.name };
    return hasNoPackage ? local : { scope: owner.name, external: true, declaredIn: owner.name };
  }

  /** The repository's own package a file is of, where nothing declares or installed it and it is held under the name an install would have (P78). */
  #mountedPackage(declaration: TsNode): { dir: string; name: string } | undefined {
    const project = declaration.getProject();
    const path = mountedSourceOf(project, declaration.getSourceFile().getFilePath());
    const owner = path === undefined ? undefined : this.#packageOf(path);
    // One of another service is this service's under its own id, which findings are accepted by (R262).
    return owner !== undefined && isLocalPackage(project, owner.dir) && !isOfOtherService(project, owner.dir) ? owner : undefined;
  }

  /** Whether a file is source of the repository this one is in, and nothing installed (R235). */
  #isInRepository(filePath: string): boolean {
    if (this.#repoDir === undefined || filePath.includes('/node_modules/')) return false;
    if (this.#ceilings === undefined) {
      const top = installCeilingOf(this.#repoDir);
      // A package reached through an install's link is named by its real path, the rest as the directory was given.
      this.#ceilings = [top, ...(existsSync(top) ? [realpathSync.native(top)] : [])];
    }
    return this.#ceilings.some((top) => isWithinDir(filePath, top));
  }

  #declarationOf(symbol: TsSymbol): TsNode | undefined {
    for (const declaration of symbol.getDeclarations()) {
      if (
        Node.isClassDeclaration(declaration) ||
        Node.isInterfaceDeclaration(declaration) ||
        Node.isTypeAliasDeclaration(declaration) ||
        Node.isEnumDeclaration(declaration)
      ) {
        return declaration;
      }
    }
    return undefined;
  }

  #kindOf(declaration: TsNode, type: Type): TypeKind {
    if (Node.isEnumDeclaration(declaration)) return 'enum';
    if (type.isUnion()) return 'union';
    if (type.isIntersection()) return type.getIntersectionTypes().some(isValuePart) ? 'union' : 'object';
    if (Node.isTypeAliasDeclaration(declaration) && !type.isObject()) return 'union';
    return 'object';
  }

  /**
   * Keeps what a type was declared by where another service may have read it
   * too: one of a shared package, one of the repository outside this service,
   * which each has under an id of its own (R235), and one of a service, which
   * another may take from its package (R262).
   */
  #keepDeclared(id: string, declaration: TsNode, scope: string, name: string): void {
    if (this.#declared.has(id)) return;
    const source = declaration.getSourceFile();
    const project = declaration.getProject();
    const held = source.getFilePath();
    const path = mountedSourceOf(project, held) ?? held;
    const isOwn = scope === this.#repo;
    const isOthers = isOfOtherService(project, path);
    if (isOwn && (this.#repoDir === undefined || !this.#isInRepository(path))) return;
    // What the service wrote itself is said only where there is one to take it.
    if (isOwn && !isOthers && isWithinDir(held, this.#repoDir as string) && (path !== held || !hasOtherServices(project))) return;
    if (isOthers && !isOwn) this.#ofServices.add(scope);
    const top = (isOwn || isOthers) && this.#isInRepository(path) ? this.#ceilings?.find((each) => isWithinDir(path, each)) : undefined;
    const owner = isOwn ? undefined : (this.#mountedPackage(declaration) ?? this.#packageOf(path));
    const folder = owner !== undefined && isLocalPackage(project, owner.dir) ? owner.dir : undefined;
    const called = wholeNameOf(declaration, name);
    this.#declared.set(id, {
      source,
      ...(folder === undefined ? {} : { folder }),
      text: source.isDeclarationFile() ? undefined : wordsOf(declaration),
      ...(called === name ? {} : { called }),
      ...(top === undefined ? {} : { at: normalizeFilePath(path, top) }),
    });
  }

  /**
   * The id of a declaration. Giving a second one of a name the same id would
   * silently describe one of them as the other, so the file it was declared in
   * tells it apart, and within one file its whole name (R262). The first one
   * met has the plain id. Of a package that is not read there is the name alone.
   */
  #idOf(declaration: TsNode, scope: string, name: string, isExternal: boolean): string {
    const file = normalizeFilePath(declaration.getSourceFile().getFilePath(), this.#repoDir);
    const whole = isExternal ? '' : wholeNameOf(declaration, name);
    const place = `${file}#${whole}`;
    const id = makeTypeId(scope, name);
    const isFree = (each: string): boolean => {
      const owner = this.#idOwner.get(each);
      if (owner === undefined) this.#idOwner.set(each, place);
      return owner === undefined || owner === place;
    };
    if (isFree(id)) return id;
    // The file says nothing where the first one of the name is in it as well.
    const isBesideFirst = this.#idOwner.get(id)?.startsWith(`${file}#`) === true;
    return !isBesideFirst && isFree(`${id}@${file}`) ? `${id}@${file}` : `${id}@${place}`;
  }

  #registerNamed(type: Type, symbol: TsSymbol, site: TsNode, depth: number): TypeRef | undefined {
    const declaration = this.#declarationOf(symbol);
    if (declaration === undefined) return undefined;

    const name = symbol.getName();
    if (name === '' || name === '__type') return undefined;

    // A shape the language itself provides is written by name, not registered.
    if (isLibFile(declaration.getSourceFile().getFilePath())) {
      const libArgs = type
        .getTypeArguments()
        .map((argument) => this.collectType(argument, site, depth));
      return libArgs.length === 0 ? name : `${name}<${libArgs.join(',')}>`;
    }

    const { scope, external, declaredIn } = this.#scopeOf(declaration);
    const baseId = this.#idOf(declaration, scope, name, external);

    // `type Answer<T> = T | null` has its arguments on the name it goes by.
    const typeArguments = type.getAliasSymbol() === symbol ? type.getAliasTypeArguments() : type.getTypeArguments();
    const isLessAround = this.#isLess;
    this.#isLess = false;
    // Of a package only the name is known. In the whole any other has an entry of its own, `Box<Record<string,number>>` beside the `Box<object>` of any record.
    const isWhole = this.#isWhole;
    if (external) this.#isWhole = false;
    const args = typeArguments.map((argument) => this.#argument(argument, site, depth));
    this.#isWhole = isWhole;
    const isOfLess = this.#isLess && !isWhole && !external;
    this.#isLess = isLessAround || isOfLess;

    // A generic used with nothing but type parameters substitutes nothing, so
    // there is no instantiation to register: an entry for `Paginated<T>` would
    // be the template again, spelled with whatever the site's parameter happens
    // to be called, and `Paginated<U>` a third copy of the same declaration. The
    // reference names the template, and the row each parameter already wrote
    // says that the argument was not known here (R148). Anything substituted
    // at all - `Pair<string, T>` - is still an instantiation of its own.
    if (!external && args.length > 0 && typeArguments.every((argument) => argument.isTypeParameter())) {
      this.#keepDeclared(baseId, declaration, scope, name);
      return this.#registerTemplate(baseId, symbol, declaration, declaredIn, site, depth);
    }

    const id = args.length === 0 ? baseId : `${baseId}<${args.join(',')}>`;
    if (isOfLess) this.#ofLess.add(id);

    if (this.#started.has(id)) {
      this.#keepNearest(id);
      return id;
    }
    this.#started.add(id);

    if (external) {
      this.#add(id, {
        name,
        kind: 'external',
        declaredIn,
        structuralHash: '',
        meta: { declKind: 'external', package: scope },
      });
      return id;
    }

    this.#keepDeclared(id, declaration, scope, name);

    const read = (lineage: Lineage | undefined): void => {
      // The template of a generic is worth registering too: a reader asking what
      // the type is called wants the declaration, not only one instantiation.
      if (args.length > 0) {
        this.#keepDeclared(baseId, declaration, scope, name);
        this.#registerTemplate(baseId, symbol, declaration, declaredIn, site, depth);
      }
      // How far what is in it is written out is counted from its own name, so that it is one type wherever it is met first.
      const from = args.length === 0 ? 0 : depth;
      this.#read(id, lineage, type, site, () => this.#entryIn(undefined, declaration, () => this.#buildEntry(type, declaration, name, declaredIn, site, from, args, this.#ofLess.has(id))), { name, declaredIn });
    };
    const around = this.#reading.at(-1)?.lineage;
    if (args.length === 0) read(undefined);
    else if (around === undefined) read(this.#growth.rootOf(id, declaration, args));
    else this.#derive({ id, name, declaredIn, declaration, args, type, from: around, read });
    return id;
  }

  /** Keeps a generic that another one leads to for later, counted where it is known that nobody wrote it. */
  #derive(derived: Derived): void {
    this.#derived.set(derived.id, this.#isDeriving ? { ...derived, isMix: this.#growth.ask(derived.from, derived.declaration, derived.args) } : derived);
  }

  /** Of several that lead to one, it comes out of the first by name, whichever file is read first. */
  #keepNearest(id: string): void {
    const derived = this.#derived.get(id);
    if (derived === undefined) return;
    const around = this.#reading.at(-1)?.lineage;
    if (around === undefined) {
      // Written after all, which is asked again where it is read.
      if (this.#isDeriving) return;
      this.#derived.delete(id);
      derived.read(this.#growth.rootOf(id, derived.declaration, derived.args));
    } else if (this.#isDeriving ? this.#hasRoomFor(derived, around) && !this.#hasRoomFor(derived, derived.from) : comesBefore(around, derived.from)) this.#derived.set(id, { ...derived, from: around });
  }

  #hasRoomFor({ declaration, args, isMix }: Derived, from: Lineage): boolean {
    return this.#growth.hasRoomFor(from, declaration, args, isMix === true);
  }

  /**
   * Reads what generics lead to, once everything written is read, so that it is
   * known what nobody wrote. Those nearest to what is written come first.
   */
  #readDerived(): void {
    if (this.#derived.size === 0) return;
    for (const ref of this.#asked) this.#growth.keep(ref);
    for (const { entry } of this.#pending.values()) this.#growth.keepEntry(entry);
    this.#isDeriving = true;
    const first = [...this.#derived.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    this.#derived.clear();
    for (const derived of first) this.#derive(derived);
    // What is added while it is gone through comes last.
    for (const derived of this.#derived.values()) {
      const { id, declaration, args, from, isMix, read } = derived;
      const lineage = this.#growth.next(id, from, declaration, args, isMix === true);
      if (lineage === undefined) this.#stop(derived);
      else read(lineage);
      this.#derived.delete(id);
    }
    this.#isDeriving = false;
  }

  /** A generic that is not read any further is there as one nothing is known of, with one row for its declaration. */
  #stop({ id, name, declaredIn, declaration, args, type, from }: Derived): void {
    const isMixed = this.#growth.isWritten(args);
    this.#addUnread(id, { name, declaredIn }, `the generic it is of leads to itself with ${isMixed ? 'too many mixes of the same' : 'ever larger'} type arguments`, this.#hashBehind(type, declaration));
    const [file, line] = [this.#fileOf(declaration), startLineOf(declaration)];
    const key = `${file}:${line}:${name}`;
    if (this.#saidStopped.has(key)) return;
    this.#saidStopped.add(key);
    this.#report({ file, line, reason: 'type-depth-exceeded', hint: isMixed ? mixedHint(name) : stoppedHint(name, from.largest.has(declaration)), symbol: name, level: 'info' });
  }

  /**
   * The declaration of a generic, under the id its instantiations are built on,
   * so that a second declaration of the same name in another file keeps its
   * own template rather than being answered with the first one's.
   */
  #registerTemplate(
    id: TypeRef,
    symbol: TsSymbol,
    declaration: TsNode,
    declaredIn: string,
    site: TsNode,
    depth: number,
  ): TypeRef {
    const name = symbol.getName();
    if (this.#started.has(id)) return id;
    this.#started.add(id);
    const declared = symbol.getDeclaredType();
    const typeParams = Node.isClassDeclaration(declaration) ||
      Node.isInterfaceDeclaration(declaration) ||
      Node.isTypeAliasDeclaration(declaration)
      ? declaration.getTypeParameters().map((parameter) => parameter.getName())
      : [];
    const build = (): TypeEntry => ({
      ...this.#entryIn(declaration, declaration, () => this.#buildEntry(declared, declaration, name, declaredIn, site, depth, [])),
      ...(typeParams.length > 0 ? { kind: 'generic' as const, typeParams } : {}),
    });
    this.#read(id, lineageOfTemplate(id, declaration, typeParams), declared, site, build, { name, declaredIn });
    return id;
  }

  /** An entry built as the template of a declaration, or as none, whichever is being built around it. */
  #entryIn(template: TsNode | undefined, declaration: TsNode, build: () => TypeEntry): TypeEntry {
    this.#templates.push(template);
    this.#written.push(declaration);
    try {
      return build();
    } finally {
      this.#written.pop();
      this.#templates.pop();
    }
  }

  #buildEntry(
    type: Type,
    declaration: TsNode,
    name: string,
    declaredIn: string,
    site: TsNode,
    depth: number,
    args: readonly TypeRef[],
    isOfLess = false,
  ): TypeEntry {
    const kind = this.#kindOf(declaration, type);
    const declKind = Node.isClassDeclaration(declaration)
      ? 'class'
      : Node.isInterfaceDeclaration(declaration)
        ? 'interface'
        : Node.isEnumDeclaration(declaration)
          ? 'enum'
          : 'alias';

    const meta: Record<string, unknown> = {
      declKind,
      exported: Node.isExportable(declaration) ? declaration.isExported() : false,
    };
    if (args.length > 0) meta['typeArgs'] = [...args];

    if (kind === 'enum') {
      const members = Node.isEnumDeclaration(declaration)
        ? declaration.getMembers().map((member) => String(member.getValue() ?? member.getName()))
        : [];
      return { name, kind, declaredIn, structuralHash: '', members, meta };
    }

    if (kind === 'union') {
      const written = type.isUnion()
        ? type.getUnionTypes().map((member) => this.#both(() => this.collectType(member, site, depth + 1)))
        : [this.#both(() => this.#partsOf(type).map((part) => this.collectType(part, site, depth + 1)).join('&'))];
      if (!isOfLess && written.some(({ whole }) => whole !== undefined)) meta[KNOWN_META] = { members: written.map(({ ref, whole }) => whole ?? ref) } satisfies Known;
      return { name, kind, declaredIn, structuralHash: '', members: written.map(({ ref }) => ref), meta };
    }

    const extendsRefs = this.#extendsOf(declaration, site, depth);
    if (extendsRefs.length > 0) meta['extends'] = extendsRefs;

    const unread = type.isIntersection() ? type.getIntersectionTypes().filter((part) => isUnreadPart(part) || this.#isExternal(part) || brandOf(part) === 'maybe') : [];
    const known = new Map<TsNode, { name: string; whole: TypeRef }>();
    const installed = this.#installedFields(type, declaration, unread);
    const fields = this.#fieldsOf(type, site, depth, unread, installed, known);
    // `[key: string]: unknown`: there may be more fields than it names (R239).
    if (type.getStringIndexType() !== undefined || unread.length + installed.length > 0 || (fields.length > 0 && isOpenShape(type)) || (fields.length === 0 && this.#hasOnlyMethods(type, declaration))) meta['open'] = true;
    this.#keepPattern(type, site);
    const found = this.#knownOf(type, declaration, site, depth, known, isOfLess);
    if (found !== undefined) meta[KNOWN_META] = found;
    if (unread.length + installed.length > 0) meta[UNREAD_PARTS_META] = [...unread.map((part) => this.#unreadPart(part, declaration, name, depth)), ...installed.map((each) => this.#installedPart(each, declaration))].sort();
    return { name, kind: 'object', declaredIn, structuralHash: '', fields, meta };
  }

  /**
   * What is known of an entry beside its fields (R259). Where it is a generic
   * with something left out of the text of an argument, it stands for each such
   * argument, and only what depends on none is known of all.
   */
  #knownOf(type: Type, declaration: TsNode, site: TsNode, depth: number, written: ReadonlyMap<TsNode, { name: string; whole: TypeRef }>, isOfLess: boolean): Known | undefined {
    const parameters = new Set(isOfLess && (Node.isInterfaceDeclaration(declaration) || Node.isClassDeclaration(declaration) || Node.isTypeAliasDeclaration(declaration)) ? declaration.getTypeParameters().map((each) => each.getName()) : []);
    const isOfNone = (field: TsNode): boolean => parameters.size === 0 || !field.getDescendants().some((each) => Node.isIdentifier(each) && parameters.has(each.getText()));
    const fields = [...written].filter(([field]) => isOfNone(field)).map(([, { name, whole }]) => [name, whole] as const);
    const isKeyed = isOfNone(declaration);
    const index = isKeyed ? indexOf(type) : undefined;
    const added = isKeyed ? this.#wholly(() => this.#listed(type, site, depth)) : [];
    if (fields.length === 0 && index === undefined && added.length === 0) return undefined;
    return {
      ...(fields.length === 0 ? {} : { fields: Object.fromEntries(fields) }),
      ...(added.length === 0 ? {} : { added }),
      ...(index === undefined ? {} : { index: this.#wholly(() => this.#at(ANY_KEY, () => this.collectType(index, site, depth + 1))) }),
    };
  }

  /** Writes everything that is known, where a text would leave some of it out. */
  #wholly<Written>(write: () => Written): Written {
    const isWhole = this.#isWhole;
    this.#isWhole = true;
    try {
      return write();
    } finally {
      this.#isWhole = isWhole;
    }
  }

  /** The fields that are nowhere but among the keys of a type. */
  #listed(type: Type, site: TsNode, depth: number): TypeField[] {
    return listedKeys(type).map((property) => {
      const optional = property.hasFlags(ts.SymbolFlags.Optional);
      const ref = this.#at(property.getName(), () => this.collectType(property.getTypeAtLocation(site), site, depth + 1));
      return { name: property.getName(), type: optional ? withoutUndefined(ref) : ref, optional };
    });
  }

  /** The name of the repository's own package a declaration is of, where its types are read for that and not for being listed. */
  #unlistedOf(declaration: TsNode): string | undefined {
    const { scope, external } = this.#scopeOf(declaration);
    return external || scope === this.#repo || this.#shared.has(scope) ? undefined : scope;
  }

  /** The installed package a declaration is of, where its types are not read; the language's own is the compiler's. */
  #installedOf(declaration: TsNode): string | undefined {
    const source = declaration.getSourceFile();
    if (!this.#installedIn.has(source)) {
      const path = source.getFilePath();
      const { scope, external } = this.#scopeOf(declaration);
      this.#installedIn.set(source, isLibFile(path) ? 'typescript' : external && path.includes('/node_modules/') ? scope : undefined);
    }
    return this.#installedIn.get(source);
  }

  /** The fields of installed packages that are left out of a type the repository's own unlisted package declares (R256). */
  #installedFields(type: Type, declaration: TsNode, unread: readonly Type[] = []): InstalledFields[] {
    if (this.#unlistedOf(declaration) === undefined) return [];
    // Those of a part that is not read are not written anyway.
    const read = unread.length === 0 ? undefined : type.getIntersectionTypes().filter((part) => !unread.some((each) => each.compilerType === part.compilerType));
    const properties = type.getApparentProperties().filter((property) => read?.every((part) => part.getApparentProperty(property.getName()) === undefined) !== true);
    return installedFieldsOf(properties, declaration, (each) => this.#installedOf(each));
  }

  /** Registers what stands for them. */
  #installedPart(installed: InstalledFields, declaration: TsNode): TypeRef {
    const key = `${this.#unlistedOf(declaration)}\0${installed.package}`;
    const types = this.#leftOut.get(key) ?? new Map<string, { file: string; line: number; name: string }>();
    this.#leftOut.set(key, types);
    const at = { file: this.#fileOf(declaration), line: startLineOf(declaration), name: this.#nameOf(declaration) };
    types.set(`${at.file}:${at.line}`, at);
    const id = makeTypeId(installed.package, installed.name);
    if (!this.#started.has(id)) {
      this.#started.add(id);
      this.#add(id, { name: installed.name, kind: 'external', declaredIn: installed.package, structuralHash: '', meta: { declKind: 'external', package: installed.package } });
    }
    return id;
  }

  #nameOf(declaration: TsNode): string {
    return Node.hasName(declaration) ? declaration.getName() : 'A type';
  }

  /** Says once for each two packages which types are compared without the fields of the installed one, and how many. */
  #reportLeftOut(): void {
    for (const [key, types] of [...this.#leftOut].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [own, installed] = key.split('\0') as [string, string];
      const [first, ...others] = [...types.values()].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
      if (first === undefined) continue;
      const has = others.length === 0 ? `${first.name} has` : `${first.name} and ${others.length} more ${others.length === 1 ? 'type' : 'types'} of ${own} have`;
      this.#report({
        file: first.file,
        line: first.line,
        reason: 'type-unread',
        hint: `${has} more than ${MOST_INSTALLED_FIELDS} fields of ${installed}, which are not read, so only the other fields are compared. List ${own} in sharedPackages to have them read.`,
        symbol: installed,
        level: 'info',
        sites: types.size,
      });
    }
  }

  /** Whether a type of the repository's own unlisted package has members and none that is a field, so that nothing is known of what is sent for it. */
  #hasOnlyMethods(type: Type, declaration: TsNode): boolean {
    return type.getProperties().length > 0 && this.#unlistedOf(declaration) !== undefined;
  }

  /** Whether a type is one of a package that is read by name alone. */
  #isExternal(type: Type): boolean {
    const symbol = type.getSymbol();
    const declaration = symbol === undefined ? undefined : this.#declarationOf(symbol);
    return declaration !== undefined && !isLibFile(declaration.getSourceFile().getFilePath()) && this.#scopeOf(declaration).external;
  }

  /** Says which part of an intersection gives fields nobody read, and names it (R257). */
  #unreadPart(part: Type, declaration: TsNode, name: string, depth: number): TypeRef {
    const written = writtenAt(part, declaration);
    const isBrand = brandOf(part) === 'maybe';
    const [file, line] = [this.#fileOf(declaration), startLineOf(declaration)];
    const key = `${file}:${line}:${written}`;
    if (!this.#saidUnread.has(key)) {
      this.#saidUnread.add(key);
      this.#report({
        file,
        line,
        reason: 'type-unread',
        hint: `${name} has the fields of ${written} too, which are not read, so only its other fields are compared. ${isUnreadPart(part) ? 'They depend on a type argument.' : isBrand ? 'It may be a brand, which is nowhere but in the type, or data.' : 'List its package in sharedPackages to have them read.'}`,
        symbol: written,
        level: 'info',
      });
    }
    return isUnreadPart(part) ? 'unknown' : this.collectType(part, declaration, depth + 1);
  }

  #extendsOf(declaration: TsNode, site: TsNode, depth: number): TypeRef[] {
    if (Node.isTypeAliasDeclaration(declaration)) {
      const written = declaration.getTypeNode();
      const parts = Node.isIntersectionTypeNode(written) ? written.getTypeNodes().filter(Node.isTypeReference) : [];
      return parts.map((part) => this.collectType(part.getType(), site, depth + 1)).filter((ref) => ref.startsWith('type:'));
    }
    if (Node.isInterfaceDeclaration(declaration)) {
      return declaration
        .getExtends()
        .map((clause) => this.collectType(clause.getType(), site, depth + 1));
    }
    if (Node.isClassDeclaration(declaration)) {
      const base = declaration.getExtends();
      return base === undefined ? [] : [this.collectType(base.getType(), site, depth + 1)];
    }
    return [];
  }

  /**
   * Fields as they appear on the wire.
   *
   * Apparent properties are used so that what a type inherits or intersects in
   * is flattened into one list. That is the shape the data actually has, and it
   * is the shape a comparison across a service boundary has to work with.
   */
  #fieldsOf(type: Type, site: TsNode, depth: number, unread: readonly Type[] = [], installed: readonly InstalledFields[] = [], known?: Map<TsNode, { name: string; whole: TypeRef }>): TypeField[] {
    const fields: TypeField[] = [];
    // Of an intersection with a part that is not read, only the fields another part has.
    const read = unread.length === 0 && !(type.isIntersection() && type.getIntersectionTypes().some((part) => brandOf(part) !== undefined)) ? undefined : type.getIntersectionTypes().filter((part) => !this.#isExternal(part.getConstraint() ?? part) && brandOf(part) === undefined);
    for (const property of type.getApparentProperties()) {
      if (installed.some(({ names }) => names.has(property.getName()))) continue;
      if (read?.every((part) => part.getApparentProperty(property.getName()) === undefined) === true) continue;
      const declarations = property.getDeclarations();
      const declaration = declarations[0];
      // A property written in an object literal is as much a field as one
      // declared on a type. Reading only declared ones kept whatever a spread
      // brought in and dropped every property written beside it, so
      // `{ ...stats, rate }` read as `stats` alone.
      if (declaration === undefined) continue;
      // A symbol-keyed property (`[Symbol.metadata]`) is no data field, and its
      // name carries the compiler's own numbering, which differs run to run.
      if (property.getName().startsWith(SYMBOL_KEYED)) continue;
      if (isOfFunctions(declaration, isLibFile)) continue;
      const declared = isDataProperty(declaration) ? declaration : undefined;
      if (declared === undefined && !isLiteralProperty(declaration)) continue;
      const propertyType = answeredLiteral(declaration) ?? property.getTypeAtLocation(declaration);
      const write = (): TypeRef => this.#at(property.getName(), () => this.collectType(propertyType, declaration, depth + 1));
      const collected = known === undefined ? { ref: write() } : this.#both(write);
      // A field two parts have is what both allow: it may be missing, or `null`, only where it may in each.
      const isShared = type.isIntersection() && declarations.length > 1;
      const withNull = (ref: TypeRef): TypeRef =>
        declared === undefined || (isShared && !declarations.every((each) => isDataProperty(each) && withWrittenNull('string', each, propertyType) !== 'string'))
          ? ref
          : withWrittenNull(ref, declared, propertyType);
      const ref = withNull(collected.ref);

      // A literal has no question mark to write, but a property only one branch
      // of a spread brings in, `...(on ? { a } : {})`, is optional all the same.
      // `Required<Order>` leaves the question mark in the declaration, and the
      // symbol the mapping produced is optional no more (R256).
      const questionToken = property.hasFlags(ts.SymbolFlags.Optional) && (declared === undefined || isShared || declared.hasQuestionToken());
      // `Partial<Order>` makes every property optional without touching the
      // declarations it maps over, so the question mark is not there to read;
      // the symbol the mapping produced still says so.
      const mapped = !questionToken && property.hasFlags(ts.SymbolFlags.Optional);
      const undefinedUnion = propertyType.isUnion()
        ? propertyType.getUnionTypes().some((member) => member.isUndefined())
        : false;
      const fromReaders = mergeFieldMeta(
        declared === undefined ? [] : this.#readers.map((reader) => reader.read(declared)),
      );
      for (const { at, reason, hint, symbol } of fromReaders.unread) {
        this.#report({ file: this.#fileOf(at), line: startLineOf(at), reason, hint, symbol });
      }

      const isBrand = isBrandAmongData(property, propertyType);
      const optional = questionToken || mapped || undefinedUnion || fromReaders.optional === true || isBrand;
      const optionalBy = isBrand
        ? 'brand'
        : questionToken
          ? 'question'
          : fromReaders.optional === true
            ? 'IsOptional'
            : mapped
              ? 'mapped'
              : undefinedUnion
                ? 'undefined-union'
                : undefined;

      const meta = {
        ...fromReaders.meta,
        ...(optionalBy === undefined ? {} : { optionalBy }),
        ...(declared !== undefined && this.#isUnseen(declared) ? { [UNSEEN_META]: true } : {}),
      };

      const field: TypeField = {
        name: property.getName(),
        type: optional ? withoutUndefined(ref) : ref,
        optional,
        ...(Object.keys(meta).length > 0 ? { meta } : {}),
      };
      fields.push(field);
      if (collected.whole !== undefined) known?.set(declaration, { name: field.name, whole: optional ? withoutUndefined(withNull(collected.whole)) : withNull(collected.whole) });
      if (fromReaders.optional === true) this.#optionalAsDeclared.set(field, questionToken || mapped || undefinedUnion);
    }
    return fields;
  }

  /** Whether a field is of a class of the repository's own that only its package's build shows, without what is written on it, to a reader of annotations (R256). */
  #isUnseen(declared: FieldDeclaration): boolean {
    if (this.#readers.length === 0 || !declared.getSourceFile().isDeclarationFile() || !Node.isClassDeclaration(declared.getParent())) return false;
    const owner = this.#mountedPackage(declared) ?? this.#packageOf(declared.getSourceFile().getFilePath());
    return owner !== undefined && isLocalPackage(declared.getProject(), owner.dir);
  }

  /** What comes out of a generic may nest at one place ever deeper, each time with a text twice as long: that is one row (R259). */
  #reportDepth(type: Type, site: TsNode): void {
    const [file, line] = [this.#fileOf(site), startLineOf(site)];
    if (this.#isDeriving) {
      const key = `${file}:${line}`;
      if (this.#saidStopped.has(key)) return;
      this.#saidStopped.add(key);
    }
    this.#report({
      file,
      line,
      reason: 'type-depth-exceeded',
      hint: `Nesting is written out to ${this.#maxDepth} levels. Raise types.maxDepth to see further.`,
      symbol: writtenAt(type, site),
      level: 'info',
    });
  }

  #inlineObject(type: Type, site: TsNode, depth: number): TypeRef {
    if (depth >= this.#maxDepth) {
      this.#reportDepth(type, site);
      this.#cutHere();
      this.#keepBehind(type, site);
      return 'object';
    }
    return this.#shape(site, () => this.#writtenOut(type, site, depth));
  }

  #writtenOut(type: Type, site: TsNode, depth: number): TypeRef {
    const holder = this.#holder;
    const value = new WrittenValue(type, site, holder);
    this.#holder = value;
    // Written in place, it is of whoever named it, or of the type it is in. The checker drops the name of
    // `type Some = Partial<Props>`, and then it is of `Props`.
    const owner = this.#ownerOf(type.getAliasSymbol()) ?? this.#written.at(-1) ?? type.getAliasTypeArguments().map((argument) => this.#ownerOf(argument.getAliasSymbol() ?? argument.getSymbol())).find((each) => each !== undefined);
    const installed = owner === undefined ? [] : this.#installedFields(type, owner);
    const fields = this.#fieldsOf(type, site, depth, [], installed);
    this.#keepPattern(type, site);
    this.#holder = holder;
    if (fields.length === 0 && isFunction(type)) return FUNCTION_REF;
    if (fields.length === 0 && installed.length === 0 && value.isEmpty()) return EMPTY_OBJECT_REF;
    const parts = installed.map((each) => this.#installedPart(each, owner as TsNode));
    const index = indexOf(type);
    if (index !== undefined || listedKeys(type).length > 0) this.#isLess = true;
    const listed = this.#isWhole ? this.#listed(type, site, depth) : [];
    const record = this.#isWhole && index !== undefined ? [`Record<string,${this.#at(ANY_KEY, () => this.collectType(index, site, depth + 1))}>`] : [];
    if (fields.length === 0 && listed.length === 0) return [...record, ...parts].join('&') || 'object';
    const replaced = replaceableFields(type);
    // Through the writer's own key rule rather than by writing the name out,
    // because this is the other half of the same writer: a shape assembled here
    // is parsed by everything downstream, and a key spelled two ways in one
    // release is a reference one of them cannot read (R85).
    const shape = `{${[...fields, ...listed]
      .map((field) => `${formatFieldKey(field.name)}${field.optional ? '?' : ''}:${replaced.has(field.name) ? 'unknown' : field.type}`)
      .join(';')}}`;
    // `{ ...payload, name }` has the fields of `payload` too, whatever they are (R239).
    const isOpen = record.length === 0 && isOpenShape(type) && (fields.length > 0 || type.getStringIndexType() !== undefined);
    return [shape, ...record, ...(isOpen ? ['object'] : []), ...parts].join('&');
  }

  /** The declaration of a name, where it is of the repository and not of the language or of an installed package. */
  #ownerOf(name: TsSymbol | undefined): TsNode | undefined {
    const declaration = name === undefined ? undefined : this.#declarationOf(name);
    return declaration === undefined || this.#installedOf(declaration) !== undefined ? undefined : declaration;
  }

  #add(id: string, entry: TypeEntry): void {
    this.#pending.set(id, { id, entry });
    if (this.#isDeriving) this.#growth.keepEntry(entry);
  }

  /**
   * Writes everything collected into the graph.
   *
   * Hashes are taken here, once every entry is known, because a hash reaching
   * through a reference needs whatever it points at to exist.
   */
  finalize(): void {
    if (this.#finalized) return;
    this.#finalized = true;
    this.#readDerived();
    this.#writeNoMore();
    for (const [ref, { declaredIn, behind, uses }] of this.#inPlace) {
      const name = inPlaceName(ref);
      const meta = {
        ...(behind.size === 0 ? {} : { unread: 'it is written in place and nests deeper than is read', [BEHIND_META]: writtenBehind(behind) }),
        ...(uses.size === 0 ? {} : { [USES_META]: writtenUses(uses) }),
      };
      this.#add(makeTypeId(this.#repo, name), { name, kind: 'unknown', declaredIn, structuralHash: '', meta });
    }
    this.#reportLeftOut();

    const registry: TypeRegistry = {};
    for (const { id, entry } of this.#pending.values()) registry[id] = entry;
    const wholes: TypeRegistry = Object.fromEntries(Object.entries(registry).map(([id, entry]) => [id, wholeEntry(entry)]));

    // The same with no annotation taken into account, where something of it is written down.
    const asDeclared: TypeRegistry =
      this.#declared.size === 0 || this.#optionalAsDeclared.size === 0
        ? registry
        : Object.fromEntries(
            Object.entries(registry).map(([id, entry]) => [
              id,
              entry.fields === undefined ? entry : { ...entry, fields: entry.fields.map((field) => ({ ...field, optional: this.#optionalAsDeclared.get(field) ?? field.optional })) },
            ]),
          );
    const scopes = [this.#repo, ...this.#ofServices];
    const shapeOf = shapesOf(scopes, asDeclared, (id) => this.#cut.has(id));
    const textOf = textsOf(scopes, registry, (id) => this.#declared.get(id)?.text);
    const files =
      this.#declared.size === 0 || this.#repoDir === undefined
        ? undefined
        : declaredFiles({
            repoDir: this.#repoDir,
            top: installCeilingOf(this.#repoDir),
            packageOf: (path) => this.#packageOf(path),
            isListed: (name) => this.#shared.has(name),
            isLib: isLibFile,
          });
    if (files !== undefined) this.#builder.addMeta(DECLARED_FILES_META, files.statesOf([...this.#declared.values()].map(({ source }) => source)));
    const inFile = ({ source }: { source: SourceFile }): Pick<Declared, 'file'> => {
      const file = files?.placeOf(source);
      return file === undefined ? {} : { file };
    };
    const declaredBy = (id: string): Declared | undefined => {
      const kept = this.#declared.get(id);
      if (kept === undefined) return undefined;
      return {
        ...shapeOf(id),
        ...(kept.text === undefined ? {} : { text: textOf(id) }),
        ...(kept.text === undefined || this.#readers.length === 0 ? {} : { annotated: true as const }),
        ...(kept.called === undefined ? {} : { called: kept.called }),
        ...(kept.at === undefined ? {} : { at: kept.at }),
        ...inFile(kept),
        ...(kept.folder === undefined || files === undefined ? {} : { package: files.folderOf(kept.folder) }),
        ...(kept.folder !== undefined && registry[id]?.fields?.some(({ meta }) => meta?.[UNSEEN_META] === true) === true ? { unseen: true as const } : {}),
      };
    };

    const unread = leadingToUnread(registry);
    const hashOf = structuralHashesOf(registry, { maxDepth: this.#maxDepth });
    const wholeHashOf = structuralHashesOf(wholes, { maxDepth: this.#maxDepth });
    for (const { id, entry } of this.#pending.values()) {
      const hash = hashOf(entry);
      const knownHash = wholeHashOf(wholes[id] as TypeEntry);
      const declared = declaredBy(id);
      const added = {
        ...(knownHash === hash ? {} : { [KNOWN_HASH_META]: knownHash }),
        ...(declared === undefined ? {} : { [DECLARED_META]: declared }),
        ...(unread.has(id) && entry.kind !== 'unknown' ? { [LEADS_TO_UNREAD_META]: true } : {}),
      };
      const hashed: TypeEntry = { ...entry, structuralHash: hash, ...(Object.keys(added).length === 0 ? {} : { meta: { ...entry.meta, ...added } }) };
      try {
        this.#builder.addType(id, hashed);
      } catch {
        // Two copies of one package at different versions produce one id with
        // two shapes. The first wins, and the clash is reported rather than
        // allowed to abort the build.
        this.#report({
          file: entry.declaredIn,
          line: 0,
          reason: 'type-unresolved',
          hint: 'The same type resolved to two different shapes, which usually means two versions of a shared package.',
          symbol: id,
        });
      }
    }
  }
}
