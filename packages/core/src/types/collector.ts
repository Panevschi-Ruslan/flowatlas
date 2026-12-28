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
import { DECLARED_META, shapesOf, textsOf, wordsOf, type Declared } from './declared.js';
import { DECLARED_FILES_META, declaredFiles } from './declared-files.js';
import { mergeFieldMeta, type FieldDeclaration, type FieldMetaReader } from './field-meta.js';
import { declaredUnsettled, isOpenShape, isParameterOf, isUnsettled, replaceableFields, rewrittenFields, settledAs, tellingConstraint } from './open-shape.js';
import { DEFAULT_HASH_DEPTH, structuralHash } from './structural-hash.js';
import { formatFieldKey, formatTypeRef, parseTypeRef, type TypeRef } from './type-ref.js';
import { startLineOf } from '../line-numbers.js';
import { mayClimbTo, upwardCeilingOf } from '../upward-walk.js';
import { installCeilingOf } from '../workspace.js';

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
  /** Which file each id was claimed by, so a repeated name gets its own id. */
  readonly #idOwner = new Map<string, string>();
  /** What each entry several services read was declared by (R235), and whether a field is optional with no annotation asked. */
  readonly #declared = new Map<string, { text: string | undefined; source: SourceFile; at?: string }>();
  readonly #optionalAsDeclared = new Map<TypeField, boolean>();
  /** The entries being read, the innermost last, and those with something in them that could not be read. */
  readonly #reading: string[] = [];
  readonly #cut = new Set<string>();
  /** Type parameters whose constraint is being written, which may name them again. */
  readonly #constraining = new Set<unknown>();
  /** The declaration whose template is being written, innermost last; nothing where an entry is no template. */
  readonly #templates: Array<TsNode | undefined> = [];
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
      if (!this.#isNaming) options.report?.(row);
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
      params: parameters.map((parameter) => this.collectType(parameter.getType(), fn)),
      returns: this.collectType(this.unwrapAsync(fn.getReturnType()), fn),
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

  collectType(type: Type, site: TsNode, depth = 0): TypeRef {
    try {
      return this.#collect((depth === 0 && type.compilerType === site.getType().compilerType ? declaredUnsettled(site) : undefined) ?? type, site, depth);
    } catch {
      // A type the checker cannot describe is recorded as unknown rather than
      // allowed to abort a whole extraction.
      this.#cutHere();
      return 'unknown';
    }
  }

  #cutHere(): void {
    const id = this.#reading.at(-1);
    if (id !== undefined) this.#cut.add(id);
  }

  /** Reads what is in an entry, so that what cannot be read is known to be missing from it. */
  #within<T>(id: string, read: () => T): T {
    this.#reading.push(id);
    try {
      return read();
    } finally {
      this.#reading.pop();
    }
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
      return inner.includes('|') || inner.includes('&') ? `(${inner})[]` : `${inner}[]`;
    }

    if (type.isTuple()) {
      return `[${type.getTupleElements().map((element) => this.collectType(element, site, depth)).join(',')}]`;
    }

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
        this.#rewritten(type, site, depth) ??
        type
          .getIntersectionTypes()
          .map((member) => this.collectType(member, site, depth))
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
        return withoutUndefined(this.collectType(symbol.getTypeAtLocation(declaration), declaration, depth + 1));
      });
      const isOptional = from.every((symbol) => symbol.hasFlags(ts.SymbolFlags.Optional));
      return `${formatFieldKey(name)}${isOptional ? '?' : ''}:${isReplaceable ? 'unknown' : [...new Set(refs)].sort().join('|')}`;
    });
    return `{${fields.join(';')}}${isOpenShape(type) ? '&object' : ''}`;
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
    return hasNoPackage ? local : { scope: owner.name, external: true, declaredIn: owner.name };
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
    if (Node.isTypeAliasDeclaration(declaration) && !type.isObject()) return 'union';
    return 'object';
  }

  /**
   * Keeps what a type was declared by where another service may have read it
   * too: one of a shared package, and one of the repository outside this
   * service, which each has under an id of its own (R235).
   */
  #keepDeclared(id: string, declaration: TsNode, scope: string): void {
    if (this.#declared.has(id)) return;
    const source = declaration.getSourceFile();
    const path = source.getFilePath();
    const isOwn = scope === this.#repo;
    if (isOwn && (this.#repoDir === undefined || isWithinDir(path, this.#repoDir) || !this.#isInRepository(path))) return;
    const top = isOwn ? this.#ceilings?.find((each) => isWithinDir(path, each)) : undefined;
    this.#declared.set(id, { source, text: source.isDeclarationFile() ? undefined : wordsOf(declaration), ...(top === undefined ? {} : { at: normalizeFilePath(path, top) }) });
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
    // Two declarations of one name in a single repository are two types. Giving
    // the second the same id would silently describe one of them as the other,
    // so the file it was declared in disambiguates it.
    const declarationFile = normalizeFilePath(
      declaration.getSourceFile().getFilePath(),
      this.#repoDir,
    );
    let baseId = makeTypeId(scope, name);
    const owner = this.#idOwner.get(baseId);
    if (owner === undefined) this.#idOwner.set(baseId, declarationFile);
    else if (owner !== declarationFile) baseId = `${baseId}@${declarationFile}`;

    // `type Answer<T> = T | null` has its arguments on the name it goes by.
    const typeArguments = type.getAliasSymbol() === symbol ? type.getAliasTypeArguments() : type.getTypeArguments();
    const args = typeArguments.map((argument) => this.#argument(argument, site, depth));

    // A generic used with nothing but type parameters substitutes nothing, so
    // there is no instantiation to register: an entry for `Paginated<T>` would
    // be the template again, spelled with whatever the site's parameter happens
    // to be called, and `Paginated<U>` a third copy of the same declaration. The
    // reference names the template, and the row each parameter already wrote
    // says that the argument was not known here (R148). Anything substituted
    // at all - `Pair<string, T>` - is still an instantiation of its own.
    if (!external && args.length > 0 && typeArguments.every((argument) => argument.isTypeParameter())) {
      this.#keepDeclared(baseId, declaration, scope);
      return this.#registerTemplate(baseId, symbol, declaration, declaredIn, site, depth);
    }

    const id = args.length === 0 ? baseId : `${baseId}<${args.join(',')}>`;

    if (this.#started.has(id)) return id;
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

    this.#keepDeclared(id, declaration, scope);

    // The template of a generic is worth registering too: a reader asking what
    // the type is called wants the declaration, not only one instantiation.
    if (args.length > 0) {
      this.#keepDeclared(baseId, declaration, scope);
      this.#registerTemplate(baseId, symbol, declaration, declaredIn, site, depth);
    }

    const entry = this.#within(id, () => this.#entryIn(undefined, () => this.#buildEntry(type, declaration, name, declaredIn, site, depth, args)));
    this.#add(id, entry);
    return id;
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
    const entry = this.#within(id, () => this.#entryIn(declaration, () => this.#buildEntry(declared, declaration, name, declaredIn, site, depth, [])));
    const typeParams = Node.isClassDeclaration(declaration) ||
      Node.isInterfaceDeclaration(declaration) ||
      Node.isTypeAliasDeclaration(declaration)
      ? declaration.getTypeParameters().map((parameter) => parameter.getName())
      : [];
    this.#add(id, {
      ...entry,
      ...(typeParams.length > 0 ? { kind: 'generic' as const, typeParams } : {}),
    });
    return id;
  }

  /** An entry built as the template of a declaration, or as none, whichever is being built around it. */
  #entryIn(template: TsNode | undefined, build: () => TypeEntry): TypeEntry {
    this.#templates.push(template);
    try {
      return build();
    } finally {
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
      const members = type.isUnion()
        ? type.getUnionTypes().map((member) => this.collectType(member, site, depth + 1))
        : [this.collectType(type, site, depth + 1)];
      return { name, kind, declaredIn, structuralHash: '', members, meta };
    }

    const extendsRefs = this.#extendsOf(declaration, site, depth);
    if (extendsRefs.length > 0) meta['extends'] = extendsRefs;

    const fields = this.#fieldsOf(type, site, depth);
    // `[key: string]: unknown`: there may be more fields than it names (R239).
    if (type.getStringIndexType() !== undefined || (fields.length > 0 && isOpenShape(type))) meta['open'] = true;
    return { name, kind: 'object', declaredIn, structuralHash: '', fields, meta };
  }

  #extendsOf(declaration: TsNode, site: TsNode, depth: number): TypeRef[] {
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
  #fieldsOf(type: Type, site: TsNode, depth: number): TypeField[] {
    const fields: TypeField[] = [];
    for (const property of type.getApparentProperties()) {
      const declaration = property.getDeclarations()[0];
      // A property written in an object literal is as much a field as one
      // declared on a type. Reading only declared ones kept whatever a spread
      // brought in and dropped every property written beside it, so
      // `{ ...stats, rate }` read as `stats` alone.
      if (declaration === undefined) continue;
      // A symbol-keyed property (`[Symbol.metadata]`) is no data field, and its
      // name carries the compiler's own numbering, which differs run to run.
      if (property.getName().startsWith(SYMBOL_KEYED)) continue;
      const declared = isDataProperty(declaration) ? declaration : undefined;
      if (declared === undefined && !isLiteralProperty(declaration)) continue;
      const propertyType = answeredLiteral(declaration) ?? property.getTypeAtLocation(declaration);
      const collected = this.collectType(propertyType, declaration, depth + 1);
      const ref =
        declared === undefined ? collected : withWrittenNull(collected, declared, propertyType);

      // A literal has no question mark to write, but a property only one branch
      // of a spread brings in, `...(on ? { a } : {})`, is optional all the same.
      const questionToken =
        declared === undefined
          ? property.hasFlags(ts.SymbolFlags.Optional)
          : declared.hasQuestionToken();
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

      const optional = questionToken || mapped || undefinedUnion || fromReaders.optional === true;
      const optionalBy = questionToken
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
      };

      const field: TypeField = {
        name: property.getName(),
        type: optional ? withoutUndefined(ref) : ref,
        optional,
        ...(Object.keys(meta).length > 0 ? { meta } : {}),
      };
      fields.push(field);
      if (fromReaders.optional === true) this.#optionalAsDeclared.set(field, questionToken || mapped || undefinedUnion);
    }
    return fields;
  }

  #inlineObject(type: Type, site: TsNode, depth: number): TypeRef {
    if (depth >= this.#maxDepth) {
      this.#report({
        file: this.#fileOf(site),
        line: startLineOf(site),
        reason: 'type-depth-exceeded',
        hint: `Nesting is written out to ${this.#maxDepth} levels. Raise types.maxDepth to see further.`,
        symbol: writtenAt(type, site),
        level: 'info',
      });
      this.#cutHere();
      return 'object';
    }
    const fields = this.#fieldsOf(type, site, depth);
    if (fields.length === 0) return 'object';
    const replaced = replaceableFields(type);
    // Through the writer's own key rule rather than by writing the name out,
    // because this is the other half of the same writer: a shape assembled here
    // is parsed by everything downstream, and a key spelled two ways in one
    // release is a reference one of them cannot read (R85).
    const shape = `{${fields
      .map((field) => `${formatFieldKey(field.name)}${field.optional ? '?' : ''}:${replaced.has(field.name) ? 'unknown' : field.type}`)
      .join(';')}}`;
    // `{ ...payload, name }` has the fields of `payload` too, whatever they are (R239).
    return isOpenShape(type) ? `${shape}&object` : shape;
  }

  #add(id: string, entry: TypeEntry): void {
    this.#pending.set(id, { id, entry });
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

    const registry: TypeRegistry = {};
    for (const { id, entry } of this.#pending.values()) registry[id] = entry;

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
    const shapeOf = shapesOf(this.#repo, asDeclared, (id) => this.#cut.has(id));
    const textOf = textsOf(this.#repo, registry, (id) => this.#declared.get(id)?.text);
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
        ...(kept.at === undefined ? {} : { at: kept.at }),
        ...inFile(kept),
      };
    };

    for (const { id, entry } of this.#pending.values()) {
      const hash = structuralHash(entry, registry, { maxDepth: this.#maxDepth });
      const declared = declaredBy(id);
      const hashed: TypeEntry = {
        ...entry,
        structuralHash: hash,
        ...(declared === undefined ? {} : { meta: { ...entry.meta, [DECLARED_META]: declared } }),
      };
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
