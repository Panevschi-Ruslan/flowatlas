import type {
  ArrowFunction,
  BinaryExpression,
  BindingElement,
  CallExpression,
  FunctionDeclaration,
  FunctionExpression,
  MethodDeclaration,
  Identifier,
  ObjectLiteralExpression,
  ParameterDeclaration,
  PropertyAccessExpression,
  PropertyAssignment,
  SourceFile,
  Symbol as TsSymbol,
  TemplateExpression,
  Node as TsNode,
  VariableDeclaration,
} from 'ts-morph';
import { Node, SyntaxKind, VariableDeclarationKind } from 'ts-morph';
import {
  bodyOf,
  enclosingMethod,
  functionOf,
  methodNamedOn,
  parametersOf,
  type ClassMethod,
} from './di/member-call.js';
import { classOfListing, injectedInto } from './di/injected.js';
import { HTTP_METHODS, holeIn, UNREAD_SPAN } from './ids.js';
import type { Unresolved } from './model/graph.js';
import { writtenObjectLiteral } from './origin.js';
import {
  declarationOf,
  evaluateExpression,
  literalUnionOf,
  type StaticValue,
} from './static-value.js';

/** How far back a value is followed before the answer stops being trustworthy. */
const BUDGET = 8;

/** String methods that reshape a value without changing where it came from. */
const PRESERVING = new Set([
  'replace',
  'replaceAll',
  'trim',
  'trimEnd',
  'trimStart',
  'toString',
  'concat',
  'normalize',
]);

/** Unwraps the parentheses, assertions and non-null marks around a value. */
const unwrap = (node: TsNode): TsNode => {
  let current = node;
  for (;;) {
    if (Node.isParenthesizedExpression(current)) current = current.getExpression();
    else if (Node.isAsExpression(current)) current = current.getExpression();
    else if (Node.isNonNullExpression(current)) current = current.getExpression();
    else if (Node.isTypeAssertion(current)) current = current.getExpression();
    else if (Node.isSatisfiesExpression(current)) current = current.getExpression();
    else return current;
  }
};

/**
 * Follows a local binding to what it was given, leaving anything else alone.
 *
 * Only a `const` is followed. A binding that can be reassigned may say one
 * thing where it is declared and another where it is used, and an address read
 * from the wrong one becomes an edge claiming a call that never happens.
 */
export const deref = (node: TsNode, budget = BUDGET): TsNode => {
  if (budget <= 0) return node;
  const current = unwrap(node);
  if (!Node.isIdentifier(current)) return current;
  const declaration = current.getSymbol()?.getDeclarations()[0];
  if (declaration === undefined || !Node.isVariableDeclaration(declaration)) return current;
  if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) {
    return current;
  }
  const initializer = declaration.getInitializer();
  return initializer === undefined ? current : deref(initializer, budget - 1);
};

const enclosingClass = (node: TsNode) => node.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);

type ClassNode = NonNullable<ReturnType<typeof enclosingClass>>;

/**
 * A class and the ones it extends.
 *
 * A shared base class holding the address is the ordinary way to write a set of
 * services, so a property missing from the class that uses it is usually
 * declared one level up rather than nowhere.
 */
const classChain = (declaration: ClassNode | undefined, depth = 4): ClassNode[] => {
  const chain: ClassNode[] = [];
  let current = declaration;
  while (current !== undefined && chain.length < depth) {
    chain.push(current);
    current = current.getBaseClass();
  }
  return chain;
};

/**
 * The class whose own field a property access reads, when it reads one.
 *
 * Two spellings say the same thing to anybody looking for what a class wrote
 * down: `this.base`, read from inside the class, and `ItemsService.BASE` — a
 * static field, which the syntax makes a property access on the identifier
 * naming the class. Insisting on a `this` receiver read the first and lost the
 * second entirely, so a service keeping its base address in a `static` field had
 * no address at all and none of its requests could be joined to a route (R103).
 *
 * `self` is the class the trace is standing in, which is the answer for `this`
 * when the code being read was written somewhere else. It has nothing to say
 * about a static field, whose receiver names its own class outright.
 */
const fieldOwnerOf = (
  access: PropertyAccessExpression,
  self?: ClassNode,
): ClassNode | undefined => {
  const receiver = unwrap(access.getExpression());
  if (receiver.getKind() === SyntaxKind.ThisKeyword) return self ?? enclosingClass(access);
  if (!Node.isIdentifier(receiver)) return undefined;
  // The alias is followed because the class is nearly always imported where it
  // is read, and the import is not the declaration.
  const declaration = declarationOf(receiver);
  if (declaration === undefined || !Node.isClassDeclaration(declaration)) return undefined;
  return declaration;
};

/** Everywhere `new C(...)` appears for this class. */
const instantiationsOf = (declaration: ClassNode | undefined): TsNode[] => {
  if (declaration === undefined) return [];
  const sites: TsNode[] = [];
  for (const reference of declaration.findReferencesAsNodes()) {
    const parent = reference.getParent();
    if (parent !== undefined && Node.isNewExpression(parent)) sites.push(parent);
  }
  return sites;
};

/** Assignments to `this.<name>`, in the class that declares it or one it extends. */
const assignmentsTo = (name: string, declaration: ClassNode | undefined): TsNode[] => {
  const found: TsNode[] = [];
  for (const owner of classChain(declaration)) found.push(...assignmentsIn(name, owner));
  return found;
};

const assignmentsIn = (name: string, declaration: ClassNode): TsNode[] => {
  const found: TsNode[] = [];
  const initializer = declaration.getProperty(name)?.getInitializer();
  if (initializer !== undefined) found.push(initializer);

  // `get base() { return `https://api.example.com/v2`; }` holds its one return
  // every time it is read, which is what an initializer says too. A getter that
  // decides between several is a hole, as a reassigned field is.
  const getter = declaration.getGetAccessor(name);
  if (getter !== undefined) {
    const returns = ownReturns(getter);
    const returned = returns.length === 1 ? returns[0]?.asKind(SyntaxKind.ReturnStatement)?.getExpression() : undefined;
    if (returned !== undefined) found.push(returned);
  }

  for (const constructor of declaration.getConstructors()) {
    const body = constructor.getBody();
    if (body !== undefined) found.push(...writesTo(name, body));
  }
  return found;
};

/** Every `this.<name> = value` written anywhere inside one node. */
const writesTo = (name: string, container: TsNode): TsNode[] => {
  const found: TsNode[] = [];
  for (const assignment of container.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (assignment.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
    const left = assignment.getLeft();
    if (!Node.isPropertyAccessExpression(left)) continue;
    if (left.getName() !== name) continue;
    if (left.getExpression().getKind() !== SyntaxKind.ThisKeyword) continue;
    found.push(assignment.getRight());
  }
  return found;
};

/** The constructor parameter that declares `this.<name>`, and its position. */
const parameterPropertyOf = (
  name: string,
  declaration: ClassNode | undefined,
): { classNode: ClassNode; index: number } | undefined => {
  for (const owner of classChain(declaration)) {
    for (const constructor of owner.getConstructors()) {
      const parameters = constructor.getParameters();
      for (let index = 0; index < parameters.length; index += 1) {
        const parameter = parameters[index];
        if (parameter === undefined || parameter.getName() !== name) continue;
        if (parameter.getModifiers().length === 0) continue;
        return { classNode: owner, index };
      }
    }
  }
  return undefined;
};

export interface RootSettingOptions {
  /**
   * Recognises a settings read where it stands, and names the key.
   *
   * Supplied by whoever knows how this kind of project reads its settings: a
   * settings service, the process environment, a module a build swaps out. The
   * core follows values around; it does not know what a setting looks like.
   */
  readSetting: (node: TsNode) => string | null;
  /**
   * What a settings read written with a fallback falls back to, where the read
   * itself carries one: `config.get('ORDERS_URL', 'http://orders:3000')` (P77).
   */
  settingDefault?: (node: TsNode) => string | undefined;
  budget?: number;
}

/**
 * A settings key, and the literal path already written after it.
 *
 * `private base = `${environment.apiUrl}/admin/platform`` is a key and a prefix.
 * Answering with the key alone loses `/admin/platform`, and every request the
 * service makes is then reported against a path two segments short of the one it
 * actually asks for — which reads as the other service having dropped a route.
 */
export interface SettingAddress {
  key: string;
  /** Text between the settings value and whatever the caller appends. */
  prefix: string;
  /**
   * Whether a branch nobody settled was taken to get here.
   *
   * The path can be reached this way, and the key where the branches are
   * rooted at different settings: the first branch's is the key and the
   * others' are in `also` (P302). Whoever turns this address into an edge has
   * to carry it: an address arrived at through a guess is a `heuristic` edge,
   * never a `static` one.
   */
  guessed?: boolean;
  /**
   * What the code falls back to where the setting is not set, when it writes
   * one for the whole value: `process.env.ORDERS_URL ?? 'http://orders:3000'`
   * (P77). Only ever a literal; the setting is still what the address is
   * rooted at.
   */
  otherwise?: string;
  /**
   * The module `otherwise` is written in, as the compiler names it: a chain
   * of `||` in a constants module is that module's, not the request's (P296).
   */
  otherwiseFile?: string;
  /**
   * The settings a chain of `||` or `??` reads after the one the address is
   * rooted at, in order (P296): `process.env.A || process.env.B || 'x'` is
   * rooted at `A`, and `B` is where it goes where `A` is not set. A condition
   * nobody settles whose branches read different settings,
   * `isProd ? process.env.A : process.env.B`, is rooted at `A` with `B` here
   * and the address `guessed` (P302).
   */
  also?: readonly string[];
  /**
   * The settings of a condition's branches nobody settles, each one as much
   * the address's as the others, the first branch's first (P309):
   * `isProd ? process.env.A : process.env.B` is `['A', 'B']`. Where they are
   * claimed by different services, the linker asks each claimant whether it
   * serves the request rather than taking the first's.
   */
  either?: readonly string[];
  /**
   * The settings of `also` in the tiers they are read in, where a tier holds
   * more than one (P325): `A || (isProd ? B : C)` reads `B` and `C` as one
   * tier after `A`, each as much the base as the other where `A` is not set,
   * rather than `B` before `C`. Absent, each setting of `also` outside the
   * opening tier (`either`, else the key) is a tier of its own, in order.
   */
  alsoTiers?: readonly (readonly string[])[];
}

/** The settings an address is read from first: a condition's branches nobody settles, else its key (P309, P325). */
const openingTier = (address: SettingAddress): readonly string[] => address.either ?? [address.key];

/** The tiers an address is read from after its opening one, in order (P325). */
const tiersAfter =(address: Pick<SettingAddress, 'key' | 'also' | 'either' | 'alsoTiers'>): readonly (readonly string[])[] => {
  if (address.alsoTiers !== undefined) return address.alsoTiers;
  const opening = address.either ?? [address.key];
  return (address.also ?? []).filter((key) => !opening.includes(key)).map((key) => [key]);
};

/**
 * Tiers after an opening one, each setting kept at the first tier it is read
 * in, an empty tier dropped, and written out only where a tier holds more
 * than one setting, since `also` alone says the rest (P325).
 */
const tiersWritten = (opening: readonly string[], tiers: readonly (readonly string[])[]): Pick<SettingAddress, 'alsoTiers'> => {
  const seen = new Set(opening);
  const kept: string[][] = [];
  for (const tier of tiers) {
    const fresh = [...new Set(tier)].filter((key) => !seen.has(key));
    for (const key of fresh) seen.add(key);
    if (fresh.length > 0) kept.push(fresh);
  }
  return kept.some((tier) => tier.length > 1) ? { alsoTiers: kept } : {};
};

/** Two lists of tiers read side by side, the first tier of each together, then the second (P325). */
const sideBySide = (a: readonly (readonly string[])[], b: readonly (readonly string[])[]): (readonly string[])[] =>
  Array.from({ length: Math.max(a.length, b.length) }, (_, index) => [...(a[index] ?? []), ...(b[index] ?? [])]);

/**
 * What the trace knows about where it is.
 *
 * `self` is the class the address was written in, kept as the trace descends
 * into a base class: `this.getResourcePath()` is abstract there and answered by
 * the subclass, so the class at the bottom of the stack is the one that knows.
 *
 * `bound` is what a helper's parameters were given at the call site, so
 * `buildAdminUrl(depotId, 'available')` reads as far as the argument does.
 */
interface Scope {
  /** Recognises a settings read and names the key. Supplied by the caller. */
  readSetting: (node: TsNode) => string | null;
  /** What such a read falls back to, where it carries a fallback of its own. */
  settingDefault?: (node: TsNode) => string | undefined;
  self: ClassNode | undefined;
  bound: ReadonlyMap<ParameterDeclaration, Bound>;
  /**
   * A value picked for each lookup into a fixed table, when the reader is
   * enumerating what the table can give rather than reading one answer.
   */
  choices?: ReadonlyMap<TsNode, string>;
}

/** An argument, and the scope it was written in, since it may be a name there. */
interface Bound {
  node: TsNode;
  scope: Scope;
}

const NOTHING: ReadonlyMap<ParameterDeclaration, Bound> = new Map();

/** The class the trace started in, then the one the code is written in. */
const chainFrom = (scope: Scope, node: TsNode): ClassNode[] => {
  const chain = classChain(scope.self);
  for (const owner of classChain(enclosingClass(node))) {
    if (!chain.includes(owner)) chain.push(owner);
  }
  return chain;
};

/** What a helper's parameters were given, so its body can be read with them. */
const bindings = (
  method: ClassMethod,
  call: CallExpression,
  scope: Scope,
): ReadonlyMap<ParameterDeclaration, Bound> => {
  const bound = new Map<ParameterDeclaration, Bound>();
  const args = call.getArguments();
  parametersOf(method).forEach((parameter, index) => {
    const argument = args[index];
    if (argument !== undefined) bound.set(parameter, { node: argument, scope });
    else {
      // Nothing was passed, so the parameter holds its default, which is written
      // in the helper rather than at the call site.
      const fallback = parameter.getInitializer();
      if (fallback !== undefined) {
        bound.set(parameter, { node: fallback, scope: { ...scope, bound: NOTHING } });
      }
    }
  });
  return bound;
};

/**
 * The object literal a value stands for, and the scope that literal was written
 * in.
 *
 * A wrapper that cannot act on what it was given keeps it: `this.params = {
 * url, key }`, and later `this.open(this.params)`. Following the address
 * through that means following the object, which is one parameter, one field
 * and one literal away.
 *
 * A field written in more than one place is refused. Two writers mean two
 * possible objects and nothing here says which one a call reads, and a reader
 * that picked the first would be inventing an address rather than reading one.
 */
/**
 * One hop towards where a name's value was written, with the scope to read it in.
 *
 * A parameter is answered by whoever called the method that declared it, and a
 * `const` by its initializer. Both are a step of the same kind — a different
 * node, read in a possibly different scope — which is what `Bound` is.
 */
const substituted = (name: Identifier, scope: Scope): Bound | null => {
  const symbol = symbolBehind(name);
  let declaration = symbol?.getDeclarations()[0];
  // An object imported from another module of the repository is the `const` it declares (P406), as a constant
  // is (P275): `settings.shippingBase`, with `export const settings = { shippingBase: process.env.SHIPPING_URL ?? … }`
  // in `settings.ts`, is rooted at SHIPPING_URL. Only a `const` of the repository: a `let` may be given another.
  if (declaration !== undefined && (Node.isImportSpecifier(declaration) || Node.isImportClause(declaration))) {
    const aliased = symbol?.getAliasedSymbol()?.getDeclarations()[0];
    declaration =
      aliased !== undefined &&
      Node.isVariableDeclaration(aliased) &&
      aliased.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const &&
      !aliased.getSourceFile().isInNodeModules() &&
      !aliased.getSourceFile().isDeclarationFile()
        ? aliased
        : undefined;
  }
  if (declaration === undefined) return null;
  if (Node.isParameterDeclaration(declaration)) return scope.bound.get(declaration) ?? null;
  if (Node.isVariableDeclaration(declaration)) {
    const initializer = declaration.getInitializer();
    return initializer === undefined ? null : { node: initializer, scope };
  }
  return null;
};

const objectHolding = (
  value: TsNode,
  scope: Scope,
  budget: number,
): { node: ObjectLiteralExpression; scope: Scope } | null => {
  if (budget <= 0) return null;
  const node = unwrap(value);
  if (Node.isObjectLiteralExpression(node)) return { node, scope };

  if (Node.isIdentifier(node)) {
    const next = substituted(node, scope);
    return next === null ? null : objectHolding(next.node, next.scope, budget - 1);
  }

  if (
    Node.isPropertyAccessExpression(node) &&
    node.getExpression().getKind() === SyntaxKind.ThisKeyword
  ) {
    const only = objectWrittenTo(node.getName(), scope.self ?? enclosingClass(node));
    return only === undefined ? null : objectHolding(only, scope, budget - 1);
  }
  return null;
};

/**
 * The one object a field is ever given, or nothing when that is not one object.
 *
 * Unlike the constant trace, this looks inside every method: a field a wrapper
 * remembers something in is assigned where the wrapper was called, not where it
 * was declared. `= null` is not a competing answer — it is the field saying it
 * holds nothing yet — so it is passed over; anything else that is not the one
 * literal makes this refuse, because two writers mean the reader cannot say
 * which object a later read sees.
 */
const objectWrittenTo = (
  name: string,
  declaration: ClassNode | undefined,
): ObjectLiteralExpression | undefined => {
  const written: TsNode[] = [];
  for (const owner of classChain(declaration)) {
    const initializer = owner.getProperty(name)?.getInitializer();
    if (initializer !== undefined) written.push(initializer);
    // The whole class, not only its constructors: a field a wrapper remembers
    // something in is written where the wrapper was called, which is a method.
    written.push(...writesTo(name, owner));
  }
  const values = written.map(unwrap).filter((value) => !isEmptyValue(value));
  const only = values.length === 1 ? values[0] : undefined;
  return only !== undefined && Node.isObjectLiteralExpression(only) ? only : undefined;
};

/** `null` and `undefined`: a field saying it holds nothing, rather than what it holds. */
const isEmptyValue = (node: TsNode): boolean => {
  const value = unwrap(node);
  return (
    value.getKind() === SyntaxKind.NullKeyword ||
    (Node.isIdentifier(value) && value.getText() === 'undefined')
  );
};

/**
 * What one property of a remembered object holds, with the scope to read it in.
 *
 * The scope is the one the literal was written in, not the one it is read in:
 * `{ url, key }` written inside `connect` names `connect`'s parameters, and
 * those are answered by whoever called `connect`.
 */
const rememberedProperty = (value: TsNode, scope: Scope, budget: number): Bound | null => {
  if (budget <= 0) return null;
  const access = unwrap(value);
  if (!Node.isPropertyAccessExpression(access)) return null;
  if (access.getExpression().getKind() === SyntaxKind.ThisKeyword) return null;

  const holder = objectHolding(access.getExpression(), scope, budget - 1);
  if (holder === null) return null;
  const property = holder.node.getProperty(access.getName());
  if (property === undefined) return null;
  if (Node.isPropertyAssignment(property)) {
    const initializer = property.getInitializer();
    return initializer === undefined ? null : { node: initializer, scope: holder.scope };
  }
  // `{ url }` names a value rather than writing one, so the step from it is the
  // same step any other name takes.
  if (Node.isShorthandPropertyAssignment(property)) {
    return substituted(property.getNameNode(), holder.scope);
  }
  return null;
};

/**
 * The constant a method answers with, looked for in a named class first.
 *
 * `constantMethodResult` asks the class the call is written in. That is the base
 * class when the trace has descended into one, where the method is abstract and
 * has no answer; the subclass at the top of the stack is the one that overrode
 * it.
 */
const constantIn = (node: TsNode, scope: Scope): string | null => {
  const call = unwrap(node);
  if (!Node.isCallExpression(call) || call.getArguments().length > 0) return null;
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return null;
  if (callee.getExpression().getKind() !== SyntaxKind.ThisKeyword) return null;

  for (const owner of chainFrom(scope, call)) {
    const answer = constantReturnOf(methodNamedOn(owner, callee.getName()));
    if (answer !== null) return answer;
  }
  return null;
};

/** The one string every return of a method gives, when they all give the same. */
const constantReturnOf = (method: ClassMethod | undefined): string | null => {
  if (method === undefined) return null;
  const answers = answersOf(method, true);
  if (answers.length === 0) return null;
  const values = new Set<string>();
  for (const expression of answers) {
    const value = evaluateExpression(expression);
    if (!value.resolved || typeof value.value !== 'string') return null;
    values.add(value.value);
  }
  return values.size === 1 ? (([...values][0] as string) ?? null) : null;
};

/**
 * A string read outright, following names and arguments but never guessing.
 *
 * Used for the parts of an address that are not its root: a segment, a suffix, a
 * condition. Answers null when the value is only known at run time, which the
 * caller turns into a hole rather than filling in.
 */
const readString = (value: TsNode, scope: Scope, budget: number): string | null => {
  if (budget <= 0) return null;
  const node = unwrap(value);

  const direct = evaluateExpression(node);
  if (direct.resolved && typeof direct.value === 'string') return direct.value;

  const chosen = scope.choices?.get(node);
  if (chosen !== undefined) return chosen;

  // `'/orders/' + id`, every piece read (P280).
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.PlusToken) {
    const left = readString(node.getLeft(), scope, budget - 1);
    const right = left === null ? null : readString(node.getRight(), scope, budget - 1);
    return left === null || right === null ? null : left + right;
  }

  if (Node.isTemplateExpression(node)) {
    let text = node.getHead().getLiteralText();
    for (const span of node.getTemplateSpans()) {
      const piece = readString(span.getExpression(), scope, budget - 1);
      if (piece === null) return null;
      text += piece + span.getLiteral().getLiteralText();
    }
    return text;
  }

  if (Node.isIdentifier(node)) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined) return null;
    if (Node.isParameterDeclaration(declaration)) {
      const bound = scope.bound.get(declaration);
      return bound === undefined ? null : readString(bound.node, bound.scope, budget - 1);
    }
    if (Node.isVariableDeclaration(declaration)) {
      const initializer = declaration.getInitializer();
      return initializer === undefined ? null : readString(initializer, scope, budget - 1);
    }
    return null;
  }

  // `private uploadPath = '/admin/upload'` — a piece of the path kept in a
  // property, which is a constant wearing a field's clothes, whether the field
  // belongs to the instance or to the class. Only when every assignment agrees:
  // one that is decided at run time is a hole.
  if (Node.isPropertyAccessExpression(node)) {
    const owner = fieldOwnerOf(node, scope.self);
    if (owner !== undefined) {
      const values = new Set<string>();
      for (const assigned of assignmentsTo(node.getName(), owner)) {
        const value = readString(assigned, scope, budget - 1);
        if (value === null || ABSOLUTE.test(value)) return null;
        values.add(value);
      }
      return values.size === 1 ? (([...values][0] as string) ?? null) : null;
    }
  }

  const remembered = rememberedProperty(node, scope, budget);
  if (remembered !== null) return readString(remembered.node, remembered.scope, budget - 1);

  return constantIn(node, scope);
};

/** An address that names a host outright, which is never a piece of a path. */
const ABSOLUTE = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * What an expression is worth when nothing overrides it.
 *
 * `options.baseUrl || '/api'` is a value with a default written beside it, and
 * the default is what every caller who passed nothing gets. Read the left where
 * it can be read — a truthy left is the whole answer — and the right where it
 * cannot, which is exactly the order {@link addressOf} takes those two operators
 * in. Anything else is itself.
 */
const defaulted = (node: TsNode): StaticValue => {
  const direct = evaluateExpression(node);
  if (direct.resolved) return direct;
  if (!Node.isBinaryExpression(node)) return direct;
  const operator = node.getOperatorToken().getKind();
  if (operator !== SyntaxKind.BarBarToken && operator !== SyntaxKind.QuestionQuestionToken) {
    return direct;
  }
  const fallback = defaulted(node.getRight());
  // An empty fallback is not a value: `accountId() ?? ''` says there is no id,
  // not that the id is empty, and folding it into an address wrote
  // `/accounts//settings` where the source has `/accounts/${id}/settings` - an
  // address nothing serves, joined to a catch-all instead of its route. The
  // expression stays unread, which is the hole it was before.
  return fallback.resolved && fallback.value === '' ? direct : fallback;
};

/**
 * The constant a property always holds, when it always holds the same.
 *
 * `private uploadPath = '/admin/upload'` is a piece of every address the service
 * writes, kept in a field because it is written in several methods. Reading it
 * is the difference between a path and a hole where its middle should be. A
 * `static` field is the same fact about the class rather than the instance, and
 * is read the same way.
 *
 * A value naming a host is refused. That is a base address rather than a piece
 * of a path, and where it came from is a question for the settings trace.
 *
 * `this.baseUrl = options.baseUrl || '/api'` is read as `/api`. That is the same
 * fold {@link addressOf} already makes over `??` and `||` — the left where it can
 * be read, the right where it cannot — and the two disagreeing about the same
 * expression was the whole of the difference between a field holding a path and a
 * field holding a hole (R114).
 */
export const constantPropertyValue = (
  node: TsNode,
  options: { allowHost?: boolean } = {},
): string | null => {
  const value = constantPropertyOf(node, 'string');
  // A caller reading the opening of an address may ask for the host too:
  // where there is no setting behind it, the host written down is the answer.
  return typeof value === 'string' && (options.allowHost === true || !ABSOLUTE.test(value)) ? value : null;
};

/**
 * The one value of a kind a property always holds - its initializer, a
 * getter's one return, each `this.<name> =` a constructor writes - where
 * every one of them is that value: the string a field keeps, or the number
 * (P324).
 */
const constantPropertyOf = (node: TsNode, kind: 'string' | 'number'): string | number | null => {
  const access = unwrap(node);
  if (!Node.isPropertyAccessExpression(access)) return null;
  const owner = fieldOwnerOf(access);
  if (owner === undefined) return null;
  const values = new Set<string | number>();
  for (const assigned of assignmentsTo(access.getName(), owner)) {
    const value = defaulted(assigned);
    if (!value.resolved || typeof value.value !== kind) return null;
    values.add(value.value as string | number);
  }
  return values.size === 1 ? ([...values][0] ?? null) : null;
};

/**
 * Whether a hole picks a name rather than carrying a value.
 *
 * `ENTITY_PATH[entityType]` and the abstract `this.getResourcePath()` are not
 * values filling a route parameter. Each is one of a handful of segments the
 * project spells out somewhere, chosen by something only known here at run time.
 * A route declares a hole for values, not for a choice between the names it
 * writes down itself, so calling one of these `:param` matches routes it never
 * reaches.
 *
 * Nothing else qualifies. `this.auth.getCurrentDepotId()` asks a
 * collaborator for a value, `encodeURIComponent(id)` and `id.toString()` are the
 * value `id` wearing different spelling, and a route parameter is exactly what
 * all three fill.
 */
export const choosesASegment = (node: TsNode): boolean => {
  const value = deref(node);
  if (Node.isElementAccessExpression(value)) return true;
  if (!Node.isCallExpression(value) || value.getArguments().length > 0) return false;
  const callee = value.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return false;
  if (callee.getExpression().getKind() !== SyntaxKind.ThisKeyword) return false;
  // A method the class declares but does not answer. Every subclass answers it
  // with its own name, and which subclass this is cannot be told from here.
  for (const owner of classChain(enclosingClass(value))) {
    const method = methodNamedOn(owner, callee.getName());
    if (method === undefined) continue;
    // A method written as a field always has its body with it; only a declared
    // one can be abstract or left to a subclass.
    return Node.isMethodDeclaration(method) && (method.isAbstract() || method.getBody() === undefined);
  }
  return false;
};

/**
 * What is known about a condition: settled either way, or one of two kinds of
 * unsettled.
 *
 * `given` is the kind somebody decided and nobody here can read: the caller
 * wrote an argument, and whether it is empty is settled further out than this
 * goes. `undefined` is the kind nobody decided at all, which includes a
 * parameter nothing was ever passed for.
 */
type Truth = boolean | 'given' | undefined;

/**
 * Whether a condition is settled by what the caller passed, when it is.
 *
 * `path ? `${base}/${path}` : base` is how a helper takes an optional tail. The
 * caller usually settles it: nothing passed means the empty default and the bare
 * base, and a piece of a path passed means the longer branch — including a piece
 * whose middle is a hole, since a string with any literal text in it is never
 * empty whatever the hole turns out to be.
 *
 * `url(rid, id)` is the one it cannot settle, and it is not the same as saying
 * nothing is known: a caller who wrote an argument is not asking for the default
 * the guard exists for. That answers `given`, and whoever acts on it owes the
 * reader a guess rather than a fact.
 */
const truthOf = (condition: TsNode, scope: Scope, budget: number): Truth => {
  if (budget <= 0) return undefined;
  const node = unwrap(condition);

  // A value that can be read where it stands settles the condition by being
  // empty or not, whatever its type: `''`, `null`, `0` and `false` all mean the
  // branch for nothing passed.
  const direct = evaluateExpression(node);
  if (direct.resolved) return Boolean(direct.value);

  const read = readString(condition, scope, budget);
  if (read !== null) return read !== '';

  // `!url`: the other way round, where it is settled at all (P296).
  if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.ExclamationToken) {
    const inner = truthOf(node.getOperand(), scope, budget - 1);
    return typeof inner === 'boolean' ? !inner : inner;
  }

  if (Node.isTemplateExpression(node)) {
    const literals = [
      node.getHead().getLiteralText(),
      ...node.getTemplateSpans().map((span) => span.getLiteral().getLiteralText()),
    ];
    return literals.some((text) => text !== '') ? true : undefined;
  }
  if (Node.isIdentifier(node)) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration !== undefined && Node.isParameterDeclaration(declaration)) {
      const bound = scope.bound.get(declaration);
      // Nobody wrote anything here to go on: either the trace never descended
      // through a call, or it did and this parameter was left out. Which of the
      // two cannot be told apart from here, so neither is claimed.
      if (bound === undefined) return undefined;
      return truthOf(bound.node, bound.scope, budget - 1) ?? 'given';
    }
  }
  return undefined;
};

/**
 * A piece of a path, read as far as it can be and holed where it cannot.
 *
 * Unlike `readString` this always answers. A caller passing `` `${id}/adjust` ``
 * to a helper is passing two segments, one of them a value: reading it as one
 * hole would lose the second, and refusing to read it would lose both.
 */
const pathOf = (
  value: TsNode,
  scope: Scope,
  budget: number,
  before: string,
  after: string,
  last: boolean,
): string => {
  const exact = readString(value, scope, budget);
  if (exact !== null) return exact;
  // The tail of an address that is only ever a query string adds nothing to the
  // route it reaches.
  if (last && after === '' && queryOnly(value, scope, budget)) return '';
  const hole = (node: TsNode): string =>
    choosesASegment(node) ? UNREAD_SPAN : holeIn(before, after, last);
  if (budget <= 0) return hole(value);

  const node = unwrap(value);
  if (Node.isTemplateExpression(node)) {
    const spans = node.getTemplateSpans().slice(0, spansThatCount(node, scope, budget));
    let text = node.getHead().getLiteralText();
    spans.forEach((span, index) => {
      const literal = span.getLiteral().getLiteralText();
      const isLast = index === spans.length - 1;
      text +=
        pathOf(
          span.getExpression(),
          scope,
          budget - 1,
          before + text,
          isLast ? after : literal,
          isLast && last,
        ) + literal;
    });
    return text;
  }
  // `'/orders/' + id + '/items'`: the pieces of a join read as a template's
  // text and holes are (P280).
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.PlusToken) {
    const pieces = joinedPieces(node);
    let text = '';
    pieces.forEach((piece, index) => {
      const isLast = index === pieces.length - 1;
      const next = pieces[index + 1];
      const following = next === undefined ? null : readString(next, scope, budget - 1);
      text += pathOf(piece, scope, budget - 1, before + text, isLast ? after : (following ?? ''), isLast && last);
    });
    return text;
  }
  if (Node.isIdentifier(node)) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration !== undefined && Node.isParameterDeclaration(declaration)) {
      const bound = scope.bound.get(declaration);
      if (bound !== undefined) {
        return pathOf(bound.node, bound.scope, budget - 1, before, after, last);
      }
    }
  }
  const remembered = rememberedProperty(node, scope, budget);
  if (remembered !== null) {
    return pathOf(remembered.node, remembered.scope, budget - 1, before, after, last);
  }
  return hole(node);
};

/** The pieces of `a + b + c`, left to right. */
const joinedPieces = (node: TsNode): TsNode[] => {
  const value = unwrap(node);
  return Node.isBinaryExpression(value) && value.getOperatorToken().getKind() === SyntaxKind.PlusToken
    ? [...joinedPieces(value.getLeft()), ...joinedPieces(value.getRight())]
    : [value];
};

/**
 * How many of a template's holes add to the route, counted from the front.
 *
 * Trailing holes that are only ever a query string or nothing, with no text
 * after them, are not counted: `/deals/${id}${query}` ends at `id` as far as the
 * route is concerned, and `id` fills a segment of its own.
 */
const spansThatCount = (template: TemplateExpression, scope: Scope, budget: number): number => {
  const spans = template.getTemplateSpans();
  let end = spans.length;
  while (end > 0) {
    const span = spans[end - 1];
    if (span === undefined || span.getLiteral().getLiteralText() !== '') break;
    if (evaluateExpression(span.getExpression()).resolved) break;
    if (!queryOnly(span.getExpression(), scope, budget - 1)) break;
    end -= 1;
  }
  return end;
};

/** The literal text a template writes after the hole at `from`, holes included. */
const tailFrom = (
  template: TemplateExpression,
  from: number,
  scope: Scope,
  budget: number,
): string => {
  const spans = template.getTemplateSpans();
  const end = spansThatCount(template, scope, budget);
  let text = spans[from]?.getLiteral().getLiteralText() ?? '';
  for (let index = from + 1; index < end; index += 1) {
    const span = spans[index];
    if (span === undefined) continue;
    const literal = span.getLiteral().getLiteralText();
    const last = index === end - 1;
    text += pathOf(span.getExpression(), scope, budget - 1, text, literal, last) + literal;
  }
  return text;
};

/**
 * The part two paths agree on, cut at a separator.
 *
 * `/admin/:id/tables` and `/admin/:id/tables/:param` agree on a whole path and
 * differ only in what follows it, so all of it is kept. `/orders` and `/ordered`
 * agree on six characters in the middle of a segment, which is not agreement
 * about anything, so that is cut back.
 */
const sharedStart = (a: string, b: string): string => {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1;
  const boundary = (text: string): boolean => index >= text.length || text[index] === '/';
  if (boundary(a) && boundary(b)) return a.slice(0, index);
  const cut = a.slice(0, index).lastIndexOf('/');
  return cut < 0 ? '' : a.slice(0, cut + 1);
};

/**
 * Two addresses a value may be where nobody settled which, as one: the two
 * branches of a condition written in place, or two returns of a helper the
 * call does not choose between (P302). Where a caller wrote an argument
 * nobody can read, the branch it would take is the answer and the address
 * says it was guessed. Otherwise the two agree on the path as far as they
 * agree and the rest is a hole: picking one there would be inventing a path.
 *
 * Where the two are rooted at different settings, `isProd ? process.env.A :
 * process.env.B`, the value is one of the two: the first is the key, the
 * second is where it may go instead (`also`, looked up after the first), and
 * the address is `guessed`, since which one a deployment reads is not
 * written. The first fallback either writes is the fallback. Every branch's
 * setting is kept in `either` as well, as an equal candidate (P309), where
 * no caller's argument chose the first.
 */
const eitherAddress = (a: SettingAddress, b: SettingAddress, settled?: Truth): SettingAddress => {
  if (a.key === b.key) {
    if (a.prefix === b.prefix) return a;
    if (settled === 'given') return { ...a, guessed: true };
    return { key: a.key, prefix: sharedStart(a.prefix, b.prefix) + UNREAD_SPAN };
  }
  const also = [...new Set([...(a.also ?? []), b.key, ...(b.also ?? [])])].filter((key) => key !== a.key);
  const either = [...new Set([...(a.either ?? [a.key]), ...(b.either ?? [b.key])])];
  const prefix = a.prefix === b.prefix || settled === 'given' ? a.prefix : sharedStart(a.prefix, b.prefix) + UNREAD_SPAN;
  const fallback =
    a.otherwise !== undefined
      ? { otherwise: a.otherwise, ...(a.otherwiseFile === undefined ? {} : { otherwiseFile: a.otherwiseFile }) }
      : b.otherwise !== undefined
        ? { otherwise: b.otherwise, ...(b.otherwiseFile === undefined ? {} : { otherwiseFile: b.otherwiseFile }) }
        : {};
  // The tiers after the opening one (P325): where nobody chose a branch, each
  // branch's later tiers side by side, `c ? (A || B) : (C || D)` reading `B`
  // and `D` as one tier after `A` and `C`; where a caller's argument chose
  // the first, the other branch is a tier after it, its own settings together.
  const after =
    settled === 'given'
      ? tiersWritten([a.key], [...tiersAfter(a), openingTier(b), ...tiersAfter(b)])
      : tiersWritten(either, sideBySide(tiersAfter(a), tiersAfter(b)));
  return { key: a.key, prefix, guessed: true, ...fallback, also, ...(settled === 'given' ? {} : { either }), ...after };
};

/**
 * Why this reads strings at all, when `evaluateExpression` already does.
 *
 * The two are not the same question and both have to exist. `evaluateExpression`
 * asks what an expression's value is where it stands, and answers only where
 * there is one whole answer. This asks what address a request reaches, which is
 * a settings key nothing here can know the value of, followed by a path that may
 * have holes in it — and it answers by walking out through parameters, call
 * frames and the class a `this` turns out to be. Neither can be written in terms
 * of the other.
 *
 * What they must not do is disagree about the same expression, which is what
 * happened with `+`: this folded it and the evaluator did not, so `'/api/' + V`
 * was an address here and nothing at all one call away (R102). Anything either
 * of them learns about what a string says belongs in the evaluator, which this
 * calls, rather than beside it.
 */
const addressOf = (value: TsNode, scope: Scope, budget: number): SettingAddress | null => {
  if (budget <= 0) return null;
  const node = unwrap(value);

  const direct = scope.readSetting(node);
  if (direct !== null) {
    const otherwise = scope.settingDefault?.(node);
    return { key: direct, prefix: '', ...(otherwise === undefined ? {} : { otherwise, otherwiseFile: node.getSourceFile().getFilePath() }) };
  }

  if (Node.isTemplateExpression(node)) {
    const [first] = node.getTemplateSpans();
    if (node.getHead().getLiteralText() !== '' || first === undefined) return null;
    const root = addressOf(first.getExpression(), scope, budget - 1);
    return root === null ? null : { ...root, prefix: root.prefix + tailFrom(node, 0, scope, budget) };
  }

  if (Node.isCallExpression(node)) {
    const callee = node.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return throughFunction(node, scope, budget);
    // `base.replace(...)` and friends reshape the base, which is the half being
    // dropped anyway, so nothing is added to what follows it.
    if (PRESERVING.has(callee.getName())) return addressOf(callee.getExpression(), scope, budget - 1);
    if (callee.getExpression().getKind() !== SyntaxKind.ThisKeyword) {
      // `this.crate.exportUrl(id)` — a helper on another object of this
      // repository assembles the address, and its own class answers `this`.
      const declared = callee.getExpression().getType().getSymbol()?.getDeclarations()[0];
      // A function an object of the repository holds, `urls.withScheme(x)` (P296).
      if (declared === undefined || !Node.isClassDeclaration(declared)) return throughMember(node, callee, scope, budget);
      if (declared.getSourceFile().isInNodeModules() || declared.getSourceFile().isDeclarationFile()) {
        return null;
      }
      for (const owner of classChain(declared)) {
        const method = methodNamedOn(owner, callee.getName());
        const fn = method === undefined ? undefined : functionOf(method);
        if (method === undefined || fn === undefined) continue;
        // Every return of the method's own that the call reaches, and they
        // have to agree: a helper on another object that answers differently
        // per branch nobody settles is a hole, not whichever branch happens to
        // read first. A branch the arguments settle is the one taken (P296).
        const inside: Scope = { ...scope, self: declared, bound: bindings(method, node, scope) };
        const answer = helperAddress(fn, inside, budget);
        // Nothing to read here is not an answer: a base class further along the
        // chain may declare the method this one only names.
        if (answer === undefined) continue;
        return answer;
      }
      return null;
    }
    for (const owner of chainFrom(scope, node)) {
      const method = methodNamedOn(owner, callee.getName());
      if (method === undefined) continue;
      const inside: Scope = { ...scope, bound: bindings(method, node, scope) };
      for (const returned of answersOf(method, true)) {
        const found = addressOf(returned, inside, budget - 1);
        if (found !== null) return found;
      }
    }
    return null;
  }

  // `a ? b : c`. Where the caller settled the condition, that branch is the
  // answer; where nobody did, both branches are, as {@link eitherAddress} says.
  if (Node.isConditionalExpression(node)) {
    const settled = truthOf(node.getCondition(), scope, budget);
    if (settled === true) return addressOf(node.getWhenTrue(), scope, budget - 1);
    if (settled === false) return addressOf(node.getWhenFalse(), scope, budget - 1);
    const whenTrue = addressOf(node.getWhenTrue(), scope, budget - 1);
    const whenFalse = addressOf(node.getWhenFalse(), scope, budget - 1);
    if (whenTrue === null) return whenFalse;
    if (whenFalse === null) return whenTrue;
    return eitherAddress(whenTrue, whenFalse, settled);
  }

  if (Node.isBinaryExpression(node)) {
    const operator = node.getOperatorToken().getKind();
    if (operator === SyntaxKind.QuestionQuestionToken || operator === SyntaxKind.BarBarToken) return chainAddress(node, scope, budget);
    if (operator === SyntaxKind.PlusToken) {
      const left = addressOf(node.getLeft(), scope, budget - 1);
      if (left === null) return null;
      // `base + path` is a wrapper's whole address, and the path is read as far
      // as it can be, holes and all, rather than dropped whole at the first one.
      const right = node.getRight();
      const tail = queryOnly(right, scope, budget - 1)
        ? ''
        : pathOf(right, scope, budget - 1, left.prefix, '', true);
      return { ...left, prefix: left.prefix + tail };
    }
    return null;
  }

  // `this.baseUrl` or `OrdersService.BASE` — a field of the class, either
  // assigned somewhere in it or handed to the constructor, in which case the
  // answer is at every `new C(...)`. Only an instance field can come from a
  // constructor parameter, and asking for one where there is none costs a lookup
  // that finds nothing.
  if (Node.isPropertyAccessExpression(node)) {
    const owner = fieldOwnerOf(node, scope.self);
    if (owner !== undefined) {
      const name = node.getName();
      for (const assigned of assignmentsTo(name, owner)) {
        const found = addressOf(assigned, scope, budget - 1);
        if (found !== null) return found;
      }
      const parameter = parameterPropertyOf(name, owner);
      if (parameter === undefined) return null;
      for (const site of instantiationsOf(parameter.classNode)) {
        const argument = site.asKind(SyntaxKind.NewExpression)?.getArguments()[parameter.index];
        if (argument === undefined) continue;
        const found = addressOf(argument, scope, budget - 1);
        if (found !== null) return found;
      }
      return null;
    }
  }

  if (Node.isIdentifier(node)) {
    const symbol = node.getSymbol();
    let declaration = symbol?.getDeclarations()[0];
    // A constant imported from another module of the repository is the one it declares (P275).
    if (declaration !== undefined && (Node.isImportSpecifier(declaration) || Node.isImportClause(declaration))) {
      declaration = symbol?.getAliasedSymbol()?.getDeclarations()[0];
    }
    if (declaration === undefined) return null;
    if (Node.isParameterDeclaration(declaration)) {
      const bound = scope.bound.get(declaration);
      return bound === undefined ? null : addressOf(bound.node, bound.scope, budget - 1);
    }
    if (!Node.isVariableDeclaration(declaration)) return null;
    const initializer = declaration.getInitializer();
    return initializer === undefined ? null : addressOf(initializer, scope, budget - 1);
  }

  // `p.url`, where `p` is the object a wrapper remembered what it was given in.
  const remembered = rememberedProperty(node, scope, budget);
  if (remembered !== null) return addressOf(remembered.node, remembered.scope, budget - 1);

  return null;
};

/** `https://${url}`: a scheme put in front of a value and nothing after it. */
const SCHEME_ONLY = /^[a-z][a-z0-9+.-]*:\/\/$/i;

/**
 * The function of the repository a plain call reaches, `function f() {}` or a
 * `const` holding one, imported or not; nothing for one a package declares.
 */
const plainFunctionOf = (call: CallExpression): FunctionDeclaration | ArrowFunction | FunctionExpression | undefined => {
  const callee = unwrap(call.getExpression());
  if (!Node.isIdentifier(callee)) return undefined;
  const symbol = callee.getSymbol();
  let declaration = symbol?.getDeclarations()[0];
  if (declaration !== undefined && (Node.isImportSpecifier(declaration) || Node.isImportClause(declaration))) {
    declaration = symbol?.getAliasedSymbol()?.getDeclarations()[0];
  }
  if (declaration === undefined) return undefined;
  const file = declaration.getSourceFile();
  if (file.isInNodeModules() || file.isDeclarationFile()) return undefined;
  if (Node.isFunctionDeclaration(declaration)) return declaration;
  if (!Node.isVariableDeclaration(declaration) || declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;
  const initializer = declaration.getInitializer();
  return initializer !== undefined && (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer)) ? initializer : undefined;
};

/** A function a helper is written as, whichever way. */
type HelperFunction = FunctionDeclaration | ArrowFunction | FunctionExpression | MethodDeclaration;

/** Whether a statement always leaves the function it is in: a return or a throw, or a block ending in one. */
const alwaysLeaves = (statement: TsNode | undefined): boolean => {
  if (statement === undefined) return false;
  if (Node.isReturnStatement(statement) || Node.isThrowStatement(statement)) return true;
  if (!Node.isBlock(statement)) return false;
  const statements = statement.getStatements();
  return alwaysLeaves(statements[statements.length - 1]);
};

/**
 * Whether a statement of a helper is reached, as far as its arguments settle
 * it (P296): one inside a branch the arguments rule out is not, nor one after
 * a branch they take that always returns. A condition nobody settles rules
 * nothing out.
 */
const reachedUnder = (statement: TsNode, fn: TsNode, scope: Scope, budget: number): boolean => {
  let child: TsNode = statement;
  let parent = statement.getParent();
  while (parent !== undefined && child !== fn) {
    if (Node.isIfStatement(parent)) {
      const inThen = parent.getThenStatement() === child;
      const inElse = parent.getElseStatement() === child;
      if (inThen || inElse) {
        const truth = truthOf(parent.getExpression(), scope, budget - 1);
        if ((inThen && truth === false) || (inElse && truth === true)) return false;
      }
    }
    if (Node.isBlock(parent)) {
      for (const earlier of parent.getStatements()) {
        if (earlier === child) break;
        if (!Node.isIfStatement(earlier)) continue;
        const truth = truthOf(earlier.getExpression(), scope, budget - 1);
        if (truth === true && alwaysLeaves(earlier.getThenStatement())) return false;
        if (truth === false && alwaysLeaves(earlier.getElseStatement())) return false;
      }
    }
    if (parent === fn) break;
    child = parent;
    parent = parent.getParent();
  }
  return true;
};

/** What one value a helper answers with, or one operand of a chain of `||`, says of an address. */
type Answered =
  | { readonly kind: 'none' }
  | { readonly kind: 'text'; readonly value: string; readonly file: string }
  | { readonly kind: 'address'; readonly address: SettingAddress };

/** `https://${url}`: the value with a scheme put in front of it and nothing after, or nothing. */
const schemedValue = (value: TsNode): TsNode | undefined => {
  if (!Node.isTemplateExpression(value)) return undefined;
  const [span, ...more] = value.getTemplateSpans();
  return span !== undefined && more.length === 0 && SCHEME_ONLY.test(value.getHead().getLiteralText()) && span.getLiteral().getLiteralText() === ''
    ? span.getExpression()
    : undefined;
};

/**
 * One value read as an address or its absence (P292, P296): the empty text,
 * `null` and `undefined` are no value; other text written out is a fallback;
 * a value with a scheme put in front of it is the value; a condition the
 * arguments settle is the branch taken, and one nobody settles is both
 * branches, which must agree. Anything else is the address it is rooted at,
 * or nothing that can be read (`null`).
 */
const answeredBy = (value: TsNode, scope: Scope, budget: number): Answered | null => {
  if (budget <= 0) return null;
  const node = unwrap(value);
  if (Node.isNullLiteral(node) || (Node.isIdentifier(node) && node.getText() === 'undefined')) return { kind: 'none' };
  // A settings read is the setting, whatever value a build's file gives it.
  if (scope.readSetting(node) !== null) {
    const address = addressOf(node, scope, budget);
    return address === null ? null : { kind: 'address', address };
  }
  const written = evaluateExpression(node);
  if (written.resolved && typeof written.value === 'string') {
    return written.value === '' ? { kind: 'none' } : { kind: 'text', value: written.value, file: node.getSourceFile().getFilePath() };
  }
  if (Node.isConditionalExpression(node)) {
    const settled = truthOf(node.getCondition(), scope, budget);
    if (settled === true) return answeredBy(node.getWhenTrue(), scope, budget - 1);
    if (settled === false) return answeredBy(node.getWhenFalse(), scope, budget - 1);
    return agreeing([answeredBy(node.getWhenTrue(), scope, budget - 1), answeredBy(node.getWhenFalse(), scope, budget - 1)], settled);
  }
  // A constant holding such a condition: `const PREVIEW = process.env.HOST ? `https://${…}` : ''`.
  if (Node.isIdentifier(node)) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration !== undefined && Node.isVariableDeclaration(declaration)) {
      const initializer = declaration.getInitializer();
      if (initializer !== undefined && Node.isConditionalExpression(unwrap(initializer))) return answeredBy(initializer, scope, budget - 1);
    }
  }
  const address = addressOf(schemedValue(node) ?? node, scope, budget);
  return address === null ? null : { kind: 'address', address };
};

/**
 * What several answers say together, where nothing settles which is given:
 * the addresses those with a value are rooted at, read together as the two
 * branches of a condition in place are ({@link eitherAddress}, P302), with the
 * first text one writes out as their fallback; nothing where one cannot be
 * read; the text alone, or no value, where none is rooted at a setting.
 */
const agreeing = (answers: readonly (Answered | null)[], settled?: Truth): Answered | null => {
  let found: SettingAddress | undefined;
  let text: { readonly value: string; readonly file: string } | undefined;
  for (const answer of answers) {
    if (answer === null) return null;
    if (answer.kind === 'none') continue;
    if (answer.kind === 'text') {
      text ??= answer;
      continue;
    }
    found = found === undefined ? answer.address : eitherAddress(found, answer.address, settled);
  }
  if (found === undefined) return text === undefined ? { kind: 'none' } : { kind: 'text', value: text.value, file: text.file };
  const address = found.otherwise === undefined && text !== undefined ? { ...found, otherwise: text.value, otherwiseFile: text.file } : found;
  return { kind: 'address', address };
};

/**
 * What a helper answers with, read with its parameters bound to what the call
 * hands it (P292): every return the call reaches (P296) must say the same.
 * `undefined` where it has nothing to read at all.
 */
const helperAddress = (fn: HelperFunction, inside: Scope, budget: number): SettingAddress | null | undefined => {
  const body = fn.getBody();
  if (body === undefined) return undefined;
  const returns = !Node.isBlock(body)
    ? [body]
    : ownReturns(fn).flatMap((statement) => {
        const returned = statement.asKind(SyntaxKind.ReturnStatement)?.getExpression();
        return returned === undefined || !reachedUnder(statement, fn, inside, budget) ? [] : [returned];
      });
  if (returns.length === 0) return undefined;
  const agreed = agreeing(returns.map((returned) => answeredBy(returned, inside, budget - 1)));
  return agreed?.kind === 'address' ? agreed.address : null;
};

/** What a call hands a function's parameters, by parameter. */
const boundArguments = (fn: HelperFunction, call: CallExpression, scope: Scope): Map<ParameterDeclaration, Bound> => {
  const bound = new Map<ParameterDeclaration, Bound>();
  const args = call.getArguments();
  fn.getParameters().forEach((parameter, index) => {
    const argument = args[index];
    if (argument !== undefined) bound.set(parameter, { node: argument, scope });
    else {
      // Nothing handed: the parameter holds its default, as a method's does (P302).
      const fallback = parameter.getInitializer();
      if (fallback !== undefined) bound.set(parameter, { node: fallback, scope: { ...scope, bound: NOTHING } });
    }
  });
  return bound;
};

/**
 * `withScheme(process.env.APP_URL)`: a function of the repository
 * handed a value, read with its parameters bound to what the call hands it
 * (P292). Every return the call reaches must say the same: the setting a
 * parameter holds, with what the function writes after it (`${url}/api`), or
 * reshaped (`url.trim()`, a scheme put in front where the value lacks one,
 * `https://${url}`). A return of the empty text, `null` or `undefined` is no
 * value, which a `||` after the call falls through; another text written out
 * is what the function falls back to. A branch the arguments settle is the
 * one taken (P296); returns nothing settles between are read together as the
 * branches of a condition in place are (P302). A function handed nothing,
 * `apiBase()` returning `process.env.API_URL ?? 'http://localhost:4000'`, is
 * read the same way: what it returns is the setting, a parameter it is not
 * handed unbound (P302). Anything else is no address.
 */
const throughFunction = (call: CallExpression, scope: Scope, budget: number): SettingAddress | null => {
  const fn = plainFunctionOf(call);
  if (fn === undefined) return null;
  return helperAddress(fn, { ...scope, self: enclosingClass(fn), bound: boundArguments(fn, call, scope) }, budget) ?? null;
};

/**
 * `urls.withScheme(process.env.APP_URL)`: a function an object of the
 * repository holds - a method of an object literal, or a property holding an
 * arrow or a function - read as a plain function is (P296).
 */
const throughMember = (call: CallExpression, callee: PropertyAccessExpression, scope: Scope, budget: number): SettingAddress | null => {
  const declaration = callee.getNameNode().getSymbol()?.getDeclarations()[0];
  if (declaration === undefined) return null;
  const file = declaration.getSourceFile();
  if (file.isInNodeModules() || file.isDeclarationFile()) return null;
  const initializer = Node.isPropertyAssignment(declaration) ? declaration.getInitializer() : undefined;
  const fn: HelperFunction | undefined = Node.isMethodDeclaration(declaration)
    ? declaration
    : initializer !== undefined && (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer))
      ? initializer
      : undefined;
  if (fn === undefined) return null;
  return helperAddress(fn, { ...scope, self: enclosingClass(fn), bound: boundArguments(fn, call, scope) }, budget) ?? null;
};

/** The operands of a chain of one operator, `a || b || c`, left to right. */
const chainOperands = (node: TsNode, operator: SyntaxKind): TsNode[] => {
  const inner = unwrap(node);
  return Node.isBinaryExpression(inner) && inner.getOperatorToken().getKind() === operator
    ? [...chainOperands(inner.getLeft(), operator), inner.getRight()]
    : [node];
};

/**
 * `ensure(process.env.A) || PREVIEW_URL || process.env.B || 'http://localhost:3000'`
 * (P292, P296): rooted at the first operand that roots at a setting, the
 * chain read as one step however long it is. Each later operand rooted at
 * another setting is where the value goes where the ones before it are not
 * set (`also`), and the first text written out after the setting is what the
 * chain falls back to, with the module it is written in. An operand nothing
 * here can read is passed over, as the value passes over an empty one.
 */
const chainAddress = (node: BinaryExpression, scope: Scope, budget: number): SettingAddress | null => {
  let first: SettingAddress | undefined;
  const also: string[] = [];
  // Each later operand is a tier, a condition's branches one tier together (P325).
  const tiers: (readonly string[])[] = [];
  let otherwise: { readonly value: string; readonly file: string } | undefined;
  for (const operand of chainOperands(node, node.getOperatorToken().getKind())) {
    const answer = answeredBy(operand, scope, budget - 1);
    if (answer === null || answer.kind === 'none') continue;
    if (answer.kind === 'text') {
      // Text before any setting is the value whatever follows it; text after
      // one ends the chain, since nothing after a value is ever read.
      if (first === undefined) return null;
      otherwise ??= answer;
      break;
    }
    if (first === undefined) {
      first = answer.address;
      // A setting with a path written after it is not one a fallback stands in for.
      if (first.prefix !== '') return first;
      continue;
    }
    if (answer.address.prefix !== '') continue;
    for (const key of [answer.address.key, ...(answer.address.also ?? [])]) {
      if (key !== first.key && !also.includes(key)) also.push(key);
    }
    tiers.push(openingTier(answer.address), ...tiersAfter(answer.address));
    if (answer.address.otherwise !== undefined) {
      otherwise ??= { value: answer.address.otherwise, file: answer.address.otherwiseFile ?? operand.getSourceFile().getFilePath() };
      break;
    }
  }
  if (first === undefined) return null;
  const root = first;
  const allAlso = [...new Set([...(root.also ?? []), ...also])].filter((key) => key !== root.key);
  const fallback = root.otherwise === undefined && otherwise !== undefined ? { otherwise: otherwise.value, otherwiseFile: otherwise.file } : {};
  const { alsoTiers: _rootTiers, ...rest } = root;
  return { ...rest, ...(allAlso.length === 0 ? {} : { also: allAlso }), ...tiersWritten(openingTier(root), [...tiersAfter(root), ...tiers]), ...fallback };
};

/**
 * Follows a string value back to the settings key it is rooted at, and to
 * whatever literal path it has already written after it.
 *
 * The address a service calls is rarely written where the request is made. It
 * arrives as a constructor argument, is kept in a property, is passed through a
 * helper that appends a resource name, is reshaped by a `replace` and a ternary,
 * and is only then interpolated into a template. None of that changes where it
 * came from, so all of it is followed through — and the path written along the
 * way is kept, because a request reported two segments short of the one it makes
 * reads as the other service having dropped a route.
 *
 * Where the path stops being readable the rest is a hole, and a hole makes the
 * whole address unmatchable rather than approximately right. The exceptions are
 * a branch a caller's own argument decides, which is answered with the branch
 * that argument takes, and branches nobody settles that read different
 * settings, answered with the first and the others in `also` (P302); both are
 * marked `guessed`, and nothing else here guesses.
 */
export const rootSettingAddress = (
  value: TsNode,
  options: RootSettingOptions & { frames?: readonly CallFrame[] },
): SettingAddress | null =>
  addressOf(
    value,
    scopeOf(value, options.readSetting, options.frames, undefined, options.settingDefault),
    options.budget ?? BUDGET,
  );

/**
 * One step outward from where an address is written: a call, and the method it
 * calls.
 *
 * A shared client writes its request once, inside a method that takes the path
 * as a parameter, and the address only exists once somebody calls it. A list of
 * these, innermost first, is how a reader stands at the call site and reads the
 * request as that caller makes it: every parameter bound to what was passed, and
 * an abstract method answered by the class the caller actually is.
 */
export interface CallFrame {
  call: CallExpression;
  method: ClassMethod;
}

/** The class a call reaches, which is the class that answers `this` inside it. */
const selfAcross = (
  call: CallExpression,
  method: ClassMethod,
  caller: Scope,
): ClassNode | undefined => {
  const callee = unwrap(call.getExpression());
  // `this.get(...)` stays in the object that made the call. When that object is
  // a subclass, the subclass is the one that overrides whatever the base leaves
  // abstract, so it has to stay at the bottom of the stack.
  if (
    Node.isPropertyAccessExpression(callee) &&
    callee.getExpression().getKind() === SyntaxKind.ThisKeyword
  ) {
    return caller.self ?? enclosingClass(call);
  }
  // `this.api.get(...)` reaches another object, whose own class answers.
  const receiver = Node.isPropertyAccessExpression(callee) ? callee.getExpression() : undefined;
  const declared = receiver?.getType().getSymbol()?.getDeclarations()[0];
  if (declared !== undefined && Node.isClassDeclaration(declared)) return declared;
  return enclosingClass(method);
};

/** The scope an address is read in, standing at the outermost of the frames. */
const scopeOf = (
  value: TsNode,
  readSetting: Scope['readSetting'],
  frames: readonly CallFrame[] | undefined,
  choices?: ReadonlyMap<TsNode, string>,
  settingDefault?: Scope['settingDefault'],
): Scope => {
  const picked = {
    ...(choices === undefined ? {} : { choices }),
    ...(settingDefault === undefined ? {} : { settingDefault }),
  };
  if (frames === undefined || frames.length === 0) {
    return { readSetting, self: enclosingClass(value), bound: NOTHING, ...picked };
  }
  const outermost = frames[frames.length - 1] as CallFrame;
  let scope: Scope = {
    readSetting,
    self: enclosingClass(outermost.call),
    bound: NOTHING,
    ...picked,
  };
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index] as CallFrame;
    scope = {
      readSetting,
      self: selfAcross(frame.call, frame.method, scope),
      bound: bindings(frame.method, frame.call, scope),
      ...picked,
    };
  }
  return scope;
};

/**
 * What an address is, read at the call site the frames lead out to.
 *
 * The settings key comes back when the address is rooted at one, and `null`
 * when it is not; the path is read either way, holed where nothing can read it.
 * Unlike `rootSettingAddress` this answers for an address that names no setting
 * at all — a relative path, or one naming its host outright — because a request
 * made through a wrapper is still a request when the wrapper hard-codes its base.
 */
export const addressAt = (
  value: TsNode,
  options: RootSettingOptions & {
    frames?: readonly CallFrame[];
    choices?: ReadonlyMap<TsNode, string>;
  },
): { key: string | null; text: string; guessed?: boolean } => {
  // Reading from a call site walks back through every wrapper on the way before
  // it reaches the wrapper's own helpers, so it is given the room those take.
  const budget = options.budget ?? BUDGET + 4;
  const scope = scopeOf(value, options.readSetting, options.frames, options.choices);
  const rooted = addressOf(value, scope, budget);
  if (rooted !== null) {
    return {
      key: rooted.key,
      text: rooted.prefix,
      ...(rooted.guessed === true ? { guessed: true } : {}),
    };
  }
  return { key: null, text: pathOf(value, scope, budget, '', '', true) };
};

/**
 * The most call sites a body is read across before it is read as declared.
 *
 * One number for every question this asks about a body, stated once here the
 * way `MOST_CHOICES` is stated once for a hole. It is two things at once.
 *
 * It is a claim about meaning. The keys of several writers are unioned, and the
 * finding built on the union says "what any of its callers may send". Past a
 * handful of callers that sentence describes nothing a reader can act on: a
 * helper every screen in a repository posts through carries the keys of the
 * whole repository, and a union that wide decides which findings survive while
 * standing for no call in particular. The declared type is then the honest
 * answer, and the finding phrased from it already says it is the weaker claim.
 *
 * It is also a bound on work. `callSitesOf` is `findReferencesAsNodes`, asked
 * up to four times per body argument of every POST, PUT and PATCH; a shared
 * helper with two hundred callers then had two hundred literals' types read and
 * unioned. The 0.4.0 review measured the cold build on a real project at the
 * same time with and without the walk, so the cap is a guard against a
 * repository shaped differently rather than a saving here (R43).
 *
 * Twelve, the same dozen `MOST_CHOICES` draws the line at, and for the same
 * reason: a set that size is a domain rather than an enumeration of what some
 * particular call does.
 */
const MOST_BODY_WRITERS = 12;

/**
 * The object a body argument turns out to be, followed out to where it is written.
 *
 * A request's address and its body are not decided in the same place. A service
 * method writes the address — `this.url(id, 'zones')` — and takes the body as a
 * parameter, so the address stops travelling at that method and the body does
 * not: the object is written by whoever called it. Reading the body where the
 * request is made finds a parameter typed `Partial<Item>`, which says every
 * key of `Item` is *permitted* and none is present, and reporting the
 * permission as the act said the call sends fields no call there writes (R34).
 *
 * Followed through a `const` it was parked in, and out to the callers that
 * write it. Several callers answer with several objects: what the boundary
 * carries is what any of them may send, which is their keys together. Every
 * one of them has to be written in place for that to mean anything. Two callers may write two
 * different objects, and there is one shape per boundary to record; the declared
 * type is then the honest answer, and the finding built on it says so.
 *
 * Four steps, because the ordinary shape costs three of them: a parameter of
 * the service method, the caller's argument, the `const` it was parked in, and
 * the literal itself.
 */
export const writtenBodyOutward = (argument: TsNode | undefined, depth = 4): TsNode[] => {
  let value = argument;
  for (let left = depth; left > 0; left -= 1) {
    if (value === undefined) return [];
    if (writtenObjectLiteral(value) !== undefined) return [value];
    const node = unwrap(value);
    if (!Node.isIdentifier(node)) return [];
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined) return [];
    // `const body = { … }` a line above the call, which is how a form's value
    // is nearly always assembled before it is sent. `const` because a `let`
    // the reader has not followed may hold something else by the time the call
    // is made.
    if (Node.isVariableDeclaration(declaration)) {
      const statement = declaration.getVariableStatement();
      if (statement?.getDeclarationKind() !== VariableDeclarationKind.Const) return [];
      value = declaration.getInitializer();
      continue;
    }
    if (!Node.isParameterDeclaration(declaration)) return [];
    const holder = forwarderOf(declaration);
    const index = positionOf(declaration);
    if (holder === undefined || index < 0) return [];
    const sites = callSitesOf(holder);
    if (sites.length === 0) return [];
    // A crowd of callers is not a set of writers, so nothing is read across
    // them and the body is left to its declared type.
    if (sites.length > MOST_BODY_WRITERS) return [];
    const written = sites.map((site) => site.getArguments()[index]);
    // One caller is followed further out: it may itself have parked the object
    // in a `const`, or be a wrapper of its own. Several are read where they
    // are, because a chain that forks is a chain with nothing at the end of it.
    if (sites.length === 1) {
      value = written[0];
      continue;
    }
    // `updateStaff(id, { role })`, `updateStaff(id, { isActive })`,
    // `updateStaff(id, { permissions })` — three callers, three objects, and
    // what the boundary carries is what any of them may send. Every one of
    // them has to be an object written in place: one caller passing a name is
    // a caller whose keys are unknown, and an unknown set is not a set (R34).
    return written.every((each) => writtenObjectLiteral(each) !== undefined)
      ? (written as TsNode[])
      : [];
  }
  return [];
};

/**
 * What callers name to hand a function its parameters: a method of a class, or
 * a function with a name of its own.
 *
 * `export const start = (arn) => …` called as `start(arn)` hands its caller's
 * value on as surely as a method does, and is how a helper is written wherever
 * there is no class to put it on (R175).
 */
export type Forwarder = ClassMethod | FunctionDeclaration | VariableDeclaration;

const isClassMethod = (holder: Forwarder): holder is ClassMethod =>
  Node.isMethodDeclaration(holder) || Node.isPropertyDeclaration(holder);

/**
 * What a parameter's callers name, however the function it belongs to was written.
 *
 * `handle(url: string) {}` keeps its parameters on itself; `handle = (url) =>
 * {}` keeps them on the arrow, and the thing callers name is the property the
 * arrow was assigned to. Asking only for a `MethodDeclaration` answers nothing
 * for the second, so a request forwarded through a wrapper written that way
 * stopped at the wrapper (R29). A function is the same two spellings,
 * `function start(arn) {}` and `const start = (arn) => {}`; only a `const`,
 * because a name assigned twice is called with whichever function it holds.
 */
const forwarderOf = (parameter: ParameterDeclaration): Forwarder | undefined => {
  const owner = parameter.getParent();
  if (owner === undefined) return undefined;
  if (Node.isMethodDeclaration(owner)) return owner;
  if (Node.isFunctionDeclaration(owner)) return owner.getName() === undefined ? undefined : owner;
  if (!Node.isArrowFunction(owner) && !Node.isFunctionExpression(owner)) return undefined;
  const holder = owner.getParent();
  if (holder === undefined) return undefined;
  if (Node.isPropertyDeclaration(holder)) return holder;
  return Node.isVariableDeclaration(holder) &&
    holder.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    ? holder
    : undefined;
};

/** Where a parameter stands in its function's list, which is where a caller's argument for it is. */
const positionOf = (parameter: ParameterDeclaration): number => {
  const owner = parameter.getParent();
  return Node.isParametered(owner) ? owner.getParameters().indexOf(parameter) : -1;
};

/**
 * Where a call written against a method's name lands, as far as the source says.
 *
 * - `runs`: the name resolves to this method and nothing else - `this.m()` in
 *   its own class, `super.m()` in a subclass that does not override it, a
 *   receiver typed as the class itself.
 * - `undecided`: the name resolves to something this method implements or
 *   overrides - an interface member, a member of a type literal, a method of a
 *   class it extends, called on a receiver that may be of this class - or to a
 *   union holding it. One of the implementations runs, and which one is
 *   decided at run time.
 * - `elsewhere`: the name resolves to another method altogether: the same
 *   method of a sibling that implements the same interface, a subclass's
 *   override of it, the method it overrides called through `super`, or one it
 *   overrides called on a receiver whose class is not this one's lineage.
 */
export type Dispatch = 'runs' | 'undecided' | 'elsewhere';

/** The holders a member of which a method may be answering for. */
const isAbstractHolder = (node: TsNode | undefined): boolean =>
  node !== undefined && (Node.isInterfaceDeclaration(node) || Node.isTypeLiteral(node));

/**
 * Which method a call runs, asked of the one the reference was found from.
 *
 * `findReferences` of a method that implements an interface takes in the
 * interface member, and through it every other implementation of that member
 * and every call written against any of them. Each of those is a reference in
 * the compiler's sense and none of them is a call of this method: a request
 * forwarded along them was attributed to a sibling's `this.deleteEvent(...)`,
 * and the implementation's own request went missing (R158). What the name at
 * the call resolves to is the answer, because that is what the language
 * dispatches through.
 */
export const dispatchOf = (call: CallExpression, method: ClassMethod): Dispatch => {
  const callee = unwrap(call.getExpression());
  // A method named bare, not through a receiver, is the method it names.
  if (!Node.isPropertyAccessExpression(callee)) return 'runs';
  const declarations = callee.getNameNode().getSymbol()?.getDeclarations() ?? [];
  // A receiver the checker types as nothing: what the program hands it says (P336).
  if (declarations.length === 0) {
    const holder = method.getParent();
    return holder === undefined || !(Node.isClassDeclaration(holder) || Node.isObjectLiteralExpression(holder)) ? 'undecided' : untypedDispatch(call, holder, method.getName());
  }

  const owner = method.getParent();
  const name = method.getName();
  // An overloaded method is several declarations of one method.
  const isOwn = (declaration: TsNode): boolean =>
    declaration === method ||
    (Node.isMethodDeclaration(declaration) &&
      declaration.getParent() === owner &&
      declaration.getName() === name);
  if (declarations.every(isOwn)) return 'runs';
  // `super.m()` is bound where it is written: it runs the method it names and
  // never an override of it.
  if (callee.getExpression().getKind() === SyntaxKind.SuperKeyword) return 'elsewhere';

  const lineage = Node.isClassDeclaration(owner) ? classChain(owner, BUDGET) : [];
  const ancestors = lineage.slice(1);
  // A receiver whose class is written down, and is neither this method's class
  // nor one it extends, holds an instance that cannot be of this class: a
  // sibling calling the method both inherit runs the inherited one, not this
  // override of it.
  const receiverClass = callee
    .getExpression()
    .getType()
    .getSymbol()
    ?.getDeclarations()
    .find((declaration) => Node.isClassDeclaration(declaration));
  const couldBeThisClass =
    receiverClass === undefined || lineage.some((member) => member === receiverClass);
  const above = (declaration: TsNode): boolean => {
    const holder = declaration.getParent();
    if (isAbstractHolder(holder)) return true;
    return (
      couldBeThisClass &&
      holder !== undefined &&
      Node.isClassDeclaration(holder) &&
      ancestors.includes(holder)
    );
  };
  return declarations.some((declaration) => isOwn(declaration) || above(declaration))
    ? 'undecided'
    : 'elsewhere';
};

/**
 * How a call reaches what it names: a function named is the function it names,
 * and a method is asked `dispatchOf`.
 */
const dispatchAt = (call: CallExpression, holder: Forwarder): Dispatch =>
  isClassMethod(holder) ? dispatchOf(call, holder) : 'runs';

/** The call a reference is the callee of: `start(…)`, `this.start(…)` or `workflows.start(…)`. */
const callOf = (reference: TsNode): CallExpression | undefined => {
  const parent = reference.getParent();
  const callee =
    parent !== undefined && Node.isPropertyAccessExpression(parent) && parent.getNameNode() === reference
      ? parent
      : reference;
  const call = callee.getParent();
  return call !== undefined && Node.isCallExpression(call) && call.getExpression() === callee ? call : undefined;
};

/**
 * Everywhere a method or a named function may be called, as a call expression.
 *
 * A reference that is not the callee — the function passed as a value, or named
 * in a type or an import — is not a call and is left out. A function is called
 * by its name, by a name it was imported as, or through the namespace of its
 * module; a method through a receiver. Neither is a call that dispatches to
 * another method altogether (R158); a call that may land here and may land in
 * a sibling stays, and `dispatchOf` tells the two apart for a caller that needs
 * to.
 */
export const callSitesOf = (holder: Forwarder): CallExpression[] => callSitesThrough(holder, new Set());

/**
 * The functions of a library that compose functions into one, by which of
 * the functions handed in is the one called with what the composition is
 * called with (P285): `flow(f, g)` and Ramda's `pipe(f, g)` call `f` first,
 * `compose(g, f)` and `flowRight(g, f)` call it last; Remeda's `piped(f, g)`
 * (`createPipe` before it) calls `f` first (P297).
 */
const COMPOSERS: Readonly<Record<string, 'first' | 'last'>> = { flow: 'first', pipe: 'first', piped: 'first', createPipe: 'first', compose: 'last', flowRight: 'last' };

/** The libraries those functions are taken from. */
const COMPOSING_MODULES = /^(fp-ts|effect|lodash|lodash-es|lodash\.flow|lodash\.flowright|ramda|rambda|remeda)(\/|$)/;

/** Libraries whose `pipe` hands a value first, not a function: `pipe(x, f)` is `f(x)`, no composition. */
const VALUE_FIRST_PIPE = /^(fp-ts|effect|remeda)(\/|$)/;

/** The module an imported name, or a namespace it is a member of, is taken from, and the name it has there. */
const importedFrom = (callee: TsNode): { module: string; name: string } | undefined => {
  const target = unwrap(callee);
  const local = Node.isPropertyAccessExpression(target) ? target.getExpression() : target;
  if (!Node.isIdentifier(local)) return undefined;
  for (const declaration of local.getSymbol()?.getDeclarations() ?? []) {
    const holder = declaration.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
    if (holder === undefined) continue;
    const module = holder.getModuleSpecifierValue();
    if (Node.isPropertyAccessExpression(target)) {
      // `F.flow`, `R.pipe`, `_.flow`: a member of the namespace or default import.
      return Node.isNamespaceImport(declaration) || Node.isImportClause(declaration) ? { module, name: target.getName() } : undefined;
    }
    if (Node.isImportSpecifier(declaration)) return { module, name: declaration.getName() };
    // `import flow from 'lodash/flow'`: the module is the function.
    if (Node.isImportClause(declaration)) return { module, name: module.split('/').pop()?.replace(/^lodash\./, '') ?? '' };
  }
  return undefined;
};

/**
 * The composition of a library a value is handed to as the function called
 * first with what the composition is called with, where it is one.
 */
const compositionHanded = (value: TsNode): CallExpression | undefined => {
  const composition = value.getParent();
  if (composition === undefined || !Node.isCallExpression(composition) || composition.getExpression() === value) return undefined;
  const handed = composition.getArguments();
  const from = importedFrom(composition.getExpression());
  const order = from === undefined ? undefined : COMPOSERS[from.name];
  if (from === undefined || order === undefined || !COMPOSING_MODULES.test(from.module)) return undefined;
  if (from.name === 'pipe' && VALUE_FIRST_PIPE.test(from.module)) return undefined;
  return (order === 'first' ? handed[0] : handed[handed.length - 1]) === value ? composition : undefined;
};

/** What a composition is held by, called by in place, or exported as the default of a module: what its callers name. */
type Composed = { readonly holder: Forwarder | PropertyAssignment } | { readonly call: CallExpression } | { readonly defaultOf: SourceFile };

/**
 * The calls of what a module exports as its default (P297): each module
 * that imports it (`import runQuiet from './run-quiet'`) calls it by the name
 * it imports it under.
 */
const defaultCallSites = (module: SourceFile): CallExpression[] => {
  const sites: CallExpression[] = [];
  for (const source of module.getProject().getSourceFiles()) {
    if (source.isDeclarationFile() || source.isInNodeModules()) continue;
    for (const imported of source.getImportDeclarations()) {
      const named = imported.getDefaultImport();
      if (named === undefined || imported.getModuleSpecifierSourceFile() !== module) continue;
      for (const reference of named.findReferencesAsNodes()) {
        if (reference.getSourceFile() !== source) continue;
        const call = callOf(reference);
        if (call !== undefined) sites.push(call);
      }
    }
  }
  return sites;
};

/** How many compositions, each handed to the next, are followed out. */
const COMPOSED_DEPTH = 4;

/**
 * Where a composition a function is the first one called in is called from
 * (P285, P293): `const runQuiet = flow(runQuery, silence)` is called with what
 * `runQuery` is called with, so each call of `runQuiet` is a call of it. The
 * composition may be held by a `let` as by a `const`, by a field of a class
 * (`run = flow(...)`, or `this.run = flow(...)` where the class declares
 * it), or by a member of an object (`{ run: flow(...) }`); called where it is
 * made, `flow(runQuery, silence)(variables)`; handed on, first again, to
 * another composition; or exported as a module's default, called by each
 * module importing it (P297).
 */
const composedInto = (reference: TsNode): Composed | undefined => {
  const parent = reference.getParent();
  let value: TsNode = parent !== undefined && Node.isPropertyAccessExpression(parent) && parent.getNameNode() === reference ? parent : reference;
  for (let depth = 0; depth < COMPOSED_DEPTH; depth += 1) {
    const composition = compositionHanded(value);
    if (composition === undefined) return undefined;
    let outer: TsNode = composition;
    let holder: TsNode | undefined = composition.getParent();
    while (holder !== undefined && (Node.isParenthesizedExpression(holder) || Node.isAsExpression(holder) || Node.isSatisfiesExpression(holder) || Node.isNonNullExpression(holder))) {
      outer = holder;
      holder = holder.getParent();
    }
    if (holder === undefined) return undefined;
    if (Node.isCallExpression(holder) && holder.getExpression() === outer) return { call: holder };
    if (Node.isVariableDeclaration(holder) && Node.isIdentifier(holder.getNameNode())) return { holder };
    if (Node.isPropertyDeclaration(holder) || Node.isPropertyAssignment(holder)) return { holder };
    // `export default flow(runQuery, silence)`: called by every module importing it (P297).
    if (Node.isExportAssignment(holder) && !holder.isExportEquals()) return { defaultOf: holder.getSourceFile() };
    if (Node.isBinaryExpression(holder) && holder.getOperatorToken().getKind() === SyntaxKind.EqualsToken && holder.getRight() === outer) {
      // `this.run = flow(...)`, in a class that declares the field.
      const left = holder.getLeft();
      if (!Node.isPropertyAccessExpression(left) || !Node.isThisExpression(left.getExpression())) return undefined;
      const declared = left.getSymbol()?.getDeclarations().find((declaration) => Node.isPropertyDeclaration(declaration));
      return declared !== undefined && Node.isPropertyDeclaration(declared) ? { holder: declared } : undefined;
    }
    // Handed on to another composition: `flow(flow(runQuery, silence), log)`.
    value = outer;
  }
  return undefined;
};

/** How many values a receiver the checker types as nothing is followed through to what it holds (P336). */
const MOST_UNTYPED_STEPS = 24;

/** How many calls through such a receiver one method's search looks at (P336). */
const MOST_UNTYPED_CALLS = 256;

/** The calls made through a member of a receiver in each file met, by the member's name, found once per file (P336). */
const MEMBER_CALLS = new WeakMap<SourceFile, Map<string, CallExpression[]>>();

/** Each call `x.name(...)` in a file, where `x` is neither `this` nor `super`, by the name. */
const memberCallsIn = (file: SourceFile): Map<string, CallExpression[]> => {
  const known = MEMBER_CALLS.get(file);
  if (known !== undefined) return known;
  const byName = new Map<string, CallExpression[]>();
  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = unwrap(call.getExpression());
    if (!Node.isPropertyAccessExpression(callee)) continue;
    const kind = unwrap(callee.getExpression()).getKind();
    if (kind === SyntaxKind.ThisKeyword || kind === SyntaxKind.SuperKeyword) continue;
    const name = callee.getName();
    const list = byName.get(name) ?? [];
    list.push(call);
    byName.set(name, list);
  }
  MEMBER_CALLS.set(file, byName);
  return byName;
};

/** The class or the object written in place a method is a member of, and its name. */
const untypedOwner = (holder: Forwarder | PropertyAssignment): { owner: TsNode; name: string } | undefined => {
  if (!Node.isMethodDeclaration(holder) && !Node.isPropertyDeclaration(holder)) return undefined;
  const owner = holder.getParent();
  if (owner === undefined || !(Node.isClassDeclaration(owner) || Node.isObjectLiteralExpression(owner))) return undefined;
  if (Node.isPropertyDeclaration(holder) && holder.isStatic()) return undefined;
  if (Node.isMethodDeclaration(holder) && Node.isClassDeclaration(owner) && holder.isStatic()) return undefined;
  const nameNode = holder.getNameNode();
  return Node.isIdentifier(nameNode) || Node.isPrivateIdentifier(nameNode) ? { owner, name: holder.getName() } : undefined;
};

/**
 * How many parts deep - a member, an element of a list, what a call returns -
 * a value is followed into what holds it (P342): `options.reader`,
 * `readers[0]`, `makeReader()`, `this.deps.client`.
 */
const MOST_UNTYPED_PARTS = 4;

/** The part of a value that is an element of a list (P342). */
const ELEMENT = '[]';

/** The part of a value that is what calling it returns (P342). */
const RETURNED = '()';

/** The methods of a list that answer one of its elements (P342). */
const ELEMENT_PICKS: ReadonlySet<string> = new Set(['find', 'findLast', 'at', 'pop', 'shift']);

/** The methods of a list that call the function they are handed with each element, as its first parameter (P342). */
const ELEMENT_WALKS: ReadonlySet<string> = new Set(['forEach', 'map', 'flatMap', 'filter', 'some', 'every', 'find', 'findLast', 'findIndex', 'findLastIndex']);

/** What a function, an arrow or a method returns, as written: each `return`'s value of its own, or the arrow's body. Nothing where it is no function. */
export const returnedBy = (fn: TsNode): TsNode[] | undefined => {
  if (Node.isArrowFunction(fn)) {
    const body = fn.getBody();
    if (!Node.isBlock(body)) return [body];
  }
  if (!Node.isArrowFunction(fn) && !Node.isFunctionDeclaration(fn) && !Node.isFunctionExpression(fn) && !Node.isMethodDeclaration(fn)) return undefined;
  const body = fn.getBody();
  if (body === undefined) return undefined;
  return body.getDescendantsOfKind(SyntaxKind.ReturnStatement).flatMap((each) => {
    const value = each.getExpression();
    return value === undefined || each.getFirstAncestor((at) => Node.isFunctionLikeDeclaration(at)) !== fn ? [] : [value];
  });
};

/**
 * Whether a value is a rest that surely lacks a member (P353): `rest` of
 * `({ client, ...rest })` is the props less `client`, so `rest.client`, a
 * `client` taken out of it and what `<Feed {...rest} />` hands `client` are
 * nothing, not what the props hold. A rest is what it is taken from less the
 * members named beside it; one beside it by a key not read may be any, so
 * the rest is not said to lack it.
 */
export const restLacks = (value: TsNode, member: string): boolean => {
  const target = unwrap(value);
  if (!Node.isIdentifier(target)) return false;
  const declaration = target.getSymbol()?.getDeclarations()[0];
  if (declaration === undefined || !Node.isBindingElement(declaration) || declaration.getDotDotDotToken() === undefined) return false;
  const pattern = declaration.getParent();
  if (!Node.isObjectBindingPattern(pattern)) return false;
  return pattern.getElements().some((element) => {
    if (element === declaration) return false;
    const key = element.getPropertyNameNode() ?? element.getNameNode();
    if (Node.isIdentifier(key)) return key.getText() === member;
    return (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key)) && key.getLiteralText() === member;
  });
};

/**
 * Where a destructured name is taken from (P342): the parameter or the
 * variable whose pattern it is written in, and the members and elements down
 * to it - `{ deps: { client } }` is `client` of `deps` of the parameter. A
 * rest, `{ title, ...rest }` or `[first, ...others]`, is what it is taken
 * from, the rest of its members and elements (P349). Nothing where a key is
 * computed.
 */
export const destructuredFrom = (binding: BindingElement): { root: ParameterDeclaration | VariableDeclaration; parts: string[] } | undefined => {
  const parts: string[] = [];
  let at: TsNode = binding;
  for (let depth = 0; depth < MOST_UNTYPED_PARTS * 2 && Node.isBindingElement(at); depth += 1) {
    const pattern = at.getParent();
    if (at.getDotDotDotToken() !== undefined) {
      at = pattern.getParent();
      continue;
    }
    if (Node.isArrayBindingPattern(pattern)) parts.unshift(ELEMENT);
    else {
      const key = at.getPropertyNameNode() ?? at.getNameNode();
      if (Node.isIdentifier(key) || Node.isStringLiteral(key)) parts.unshift(Node.isStringLiteral(key) ? key.getLiteralText() : key.getText());
      else return undefined;
    }
    at = pattern.getParent();
  }
  return Node.isParameterDeclaration(at) || Node.isVariableDeclaration(at) ? { root: at, parts } : undefined;
};

/** The class a `new` makes, where this program declares it. */
const classOfNew = (made: TsNode): ClassNode | undefined => {
  if (!Node.isNewExpression(made)) return undefined;
  const callee = unwrap(made.getExpression());
  const symbol = Node.isIdentifier(callee) ? callee.getSymbol() : undefined;
  const declared = (symbol?.isAlias() === true ? symbol.getAliasedSymbol() : symbol)?.getDeclarations()[0];
  return declared !== undefined && Node.isClassDeclaration(declared) ? declared : undefined;
};

/** The class an instance is of: one a `new` makes, or one the injector makes where a module lists it as a provider (P349). */
const classOfMade = (made: TsNode): ClassNode | undefined => classOfNew(made) ?? classOfListing(made);

/** Each `this.<field> = value` the members of a class write, the value. */
const thisWritesIn = (cls: ClassNode, field: string): TsNode[] =>
  cls.getDescendantsOfKind(SyntaxKind.BinaryExpression).flatMap((binary) => {
    if (binary.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return [];
    const left = unwrap(binary.getLeft());
    return Node.isPropertyAccessExpression(left) && left.getExpression().getKind() === SyntaxKind.ThisKeyword && left.getName() === field && enclosingClass(left) === cls ? [binary.getRight()] : [];
  });

/**
 * What a member of an instance holds (P342): the method of its name - the
 * class's or one it extends - or the field's values, a parameter property
 * being what this `new` hands it. Nothing where no class read declares it.
 */
const memberOfMade = (made: TsNode, member: string): TsNode[] | undefined => {
  const cls = classOfMade(made);
  if (cls === undefined) return undefined;
  for (const each of classChain(cls, BUDGET)) {
    const values: TsNode[] = [];
    const method = each.getMethod(member);
    if (method !== undefined && !method.isStatic()) return [method];
    const declared = each.getProperty(member);
    const initializer = declared?.isStatic() === true ? undefined : declared?.getInitializer();
    if (initializer !== undefined) values.push(initializer);
    for (const constructor of each.getConstructors()) {
      for (const parameter of constructor.getParameters()) {
        if (!parameter.isParameterProperty() || parameter.getName() !== member) continue;
        // Handed by this `new` where it makes this class, or by the injector
        // where a module lists it (P349); otherwise by what the subclass hands `super`, not read here.
        if (each === cls && !Node.isNewExpression(made)) {
          const injected = injectedInto(parameter);
          if (injected.length === 0) return undefined;
          values.push(...injected);
          continue;
        }
        const argument = each === cls && Node.isNewExpression(made) ? (made.getArguments()[positionOf(parameter)] ?? parameter.getInitializer()) : undefined;
        if (argument === undefined) return undefined;
        values.push(argument);
      }
    }
    values.push(...thisWritesIn(each, member));
    if (values.length > 0) return values;
  }
  return undefined;
};

/**
 * What a member of an object written in place holds (P342): a property's
 * value, a shorthand's name, a method; a member it does not write is one a
 * spread may carry. Nothing where neither says.
 */
const memberOfObject = (object: ObjectLiteralExpression, member: string): { values: TsNode[]; carried: TsNode[] } | undefined => {
  const property = object.getProperty(member);
  if (property !== undefined && Node.isPropertyAssignment(property)) {
    const written = property.getInitializer();
    return written === undefined ? undefined : { values: [written], carried: [] };
  }
  if (property !== undefined && Node.isShorthandPropertyAssignment(property)) return { values: [property.getNameNode()], carried: [] };
  if (property !== undefined && Node.isMethodDeclaration(property)) return { values: [property], carried: [] };
  if (property !== undefined) return undefined;
  const spreads = object.getProperties().flatMap((each) => (Node.isSpreadAssignment(each) ? [each.getExpression()] : []));
  return spreads.length === 0 ? undefined : { values: [], carried: spreads };
};

/**
 * What an element written as a tag hands a component (P342): its attributes,
 * an object the component takes as its props - `<Feed client={api} />`
 * hands `client` the value `api`. A spread attribute may carry any member.
 */
const memberOfAttributes = (attributes: TsNode, member: string): { values: TsNode[]; carried: TsNode[] } | undefined => {
  const values: TsNode[] = [];
  const carried: TsNode[] = [];
  for (const each of attributes.getChildrenOfKind(SyntaxKind.JsxAttribute)) {
    if (each.getNameNode().getText() !== member) continue;
    const initializer = each.getInitializer();
    const value = initializer !== undefined && Node.isJsxExpression(initializer) ? initializer.getExpression() : initializer;
    if (value === undefined) return undefined;
    values.push(value);
  }
  for (const each of attributes.getChildrenOfKind(SyntaxKind.JsxSpreadAttribute)) carried.push(each.getExpression());
  return values.length === 0 && carried.length === 0 ? undefined : { values, carried };
};

/**
 * The attributes of each element written with a component as its tag (P342):
 * `<Feed client={api} />` for `function Feed(props)` or a class whose
 * instances read `this.props`. Bounded by the references to its name.
 */
export const elementsOfTag = (component: TsNode): TsNode[] => {
  const name = Node.isClassDeclaration(component) || Node.isFunctionDeclaration(component) ? component.getNameNode() : Node.isVariableDeclaration(component) ? component.getNameNode() : undefined;
  if (name === undefined || !Node.isIdentifier(name)) return [];
  // Asked of every parameter followed: a name no file writes as a tag is looked up no further.
  const tag = name.getText();
  if (!component.getProject().getSourceFiles().some((file) => !file.isDeclarationFile() && tagsWrittenIn(file).has(tag))) return [];
  const known = TAG_ELEMENTS.get(component);
  if (known !== undefined) return known;
  const found = name.findReferencesAsNodes().flatMap((reference) => {
    const element = reference.getParent();
    if (element === undefined || (!Node.isJsxSelfClosingElement(element) && !Node.isJsxOpeningElement(element)) || element.getTagNameNode() !== reference) return [];
    const attributes = element.getFirstChildByKind(SyntaxKind.JsxAttributes);
    return attributes === undefined ? [] : [attributes];
  });
  TAG_ELEMENTS.set(component, found);
  return found;
};

/** The elements written with each component met as their tag, found once. */
const TAG_ELEMENTS = new WeakMap<TsNode, TsNode[]>();

/** The names each file met writes after a `<`, which every tag it writes is among, found once per file. */
const TAGS_WRITTEN = new WeakMap<SourceFile, ReadonlySet<string>>();

/** The names a file writes after a `<`: a superset of the tags it writes, read off its text. */
const tagsWrittenIn = (file: SourceFile): ReadonlySet<string> => {
  const known = TAGS_WRITTEN.get(file);
  if (known !== undefined) return known;
  const names = new Set<string>();
  for (const match of file.getFullText().matchAll(/<\s*([A-Za-z_$][\w$]*)/g)) if (match[1] !== undefined) names.add(match[1]);
  TAGS_WRITTEN.set(file, names);
  return names;
};

/** How many calls a component written in place is wrapped in and still read as the one a `const` holds (P349): `memo(forwardRef(...))`. */
const MOST_WRAPPERS = 4;

/**
 * The function written in place a value is or wraps (P349, P353): the value
 * itself, or - through up to {@link MOST_WRAPPERS} calls - the first
 * argument of each call that is such a function or a call wrapping one:
 * `memo(function Feed(props) {...})`, `memo(forwardRef((props, ref) => ...))`,
 * and a wrapper taking its options first, `withOptions({ name }, (props) =>
 * ...)`. A function written after the one found - `memo`'s comparator - is
 * never it.
 */
export const componentWrittenIn = (value: TsNode, depth = 0): TsNode | undefined => {
  let at = value;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isSatisfiesExpression(at)) at = at.getExpression();
  if (Node.isArrowFunction(at) || Node.isFunctionExpression(at)) return at;
  if (depth >= MOST_WRAPPERS || !Node.isCallExpression(at)) return undefined;
  for (const argument of at.getArguments()) {
    const found = componentWrittenIn(argument, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * The `const` holding a function written in place, directly or through the
 * calls it is written in (P349, P353): `const Feed = (props) => ...`,
 * `const Feed = memo(function Feed(props) {...})`, `ui.memo(...)`,
 * `memo(forwardRef((props, ref) => ...))`, `withOptions({ name }, (props) =>
 * ...)` - what a tag names the component by, where the function is the one
 * {@link componentWrittenIn} finds in what the `const` holds. Nothing where
 * it is held some other way.
 */
export const componentHeldBy = (fn: TsNode): VariableDeclaration | undefined => {
  let at: TsNode = fn;
  for (let depth = 0; depth <= MOST_WRAPPERS; depth += 1) {
    const holder = at.getParent();
    if (holder === undefined) return undefined;
    if (Node.isVariableDeclaration(holder)) {
      const held = holder.getInitializer();
      return held === at && componentWrittenIn(held) === fn ? holder : undefined;
    }
    if (Node.isParenthesizedExpression(holder) || Node.isAsExpression(holder) || Node.isSatisfiesExpression(holder)) {
      at = holder;
      continue;
    }
    if (!Node.isCallExpression(holder) || !holder.getArguments().some((each) => each === at)) return undefined;
    at = holder;
  }
  return undefined;
};

/** The component a function's first parameter is the props of: the function or the `const` holding it, wrapped or not, where it is one a tag may name. */
const componentOfProps = (parameter: ParameterDeclaration): TsNode | undefined => {
  const fn = parameter.getParent();
  if (positionOf(parameter) !== 0) return undefined;
  if (Node.isFunctionDeclaration(fn)) return fn;
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) return undefined;
  return componentHeldBy(fn);
};

/** The list a function handed to a walk over it is called with the elements of, at the parameter the element comes in (P342): `readers.forEach((r) => ...)`. */
const walkedList = (parameter: ParameterDeclaration): TsNode | undefined => {
  const fn = parameter.getParent();
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) return undefined;
  const call = fn.getParent();
  if (call === undefined || !Node.isCallExpression(call) || call.getArguments()[0] !== fn) return undefined;
  const callee = unwrap(call.getExpression());
  if (!Node.isPropertyAccessExpression(callee)) return undefined;
  const index = positionOf(parameter);
  const walks = (ELEMENT_WALKS.has(callee.getName()) && index === 0) || (callee.getName() === 'reduce' && index === 1);
  return walks ? callee.getExpression() : undefined;
};

/**
 * What a receiver the checker types as nothing may hold, as far as the
 * program says (P336, P342): a `new` of a class or an object written in
 * place, followed through a name's initializer, what each caller hands a
 * parameter - each `new` of its class for a constructor's, each element
 * written with a component as its tag for its props - and what a class gives
 * a field of `this` (its initializer, each `this.<field> = ...`, a parameter
 * property); and into what holds it, a part at a time: a member of an object
 * or an instance (`options.reader`, `this.deps.client`, a destructured
 * name), an element of a list (`readers[0]`, `for (const r of readers)`,
 * `readers.forEach((r) => ...)`, one `push`ed), and what a function returns
 * (`makeReader()`, `const r = getReader()`). `undefined` stands for a value
 * nothing here follows; the walk is bounded in the values met and the parts
 * deep, and a value past the bound is one of those.
 */
const untypedValues = (receiver: TsNode): (TsNode | undefined)[] => {
  // The same call is asked of by each class declaring a method of its name.
  const known = UNTYPED_VALUES.get(receiver);
  if (known !== undefined) return known;
  const out: (TsNode | undefined)[] = [];
  UNTYPED_VALUES.set(receiver, out);
  const seen = new Map<TsNode, Set<string>>();
  const queue: { node: TsNode; parts: readonly string[] }[] = [{ node: receiver, parts: [] }];
  const push = (node: TsNode, parts: readonly string[]): void => {
    if (parts.length > MOST_UNTYPED_PARTS) out.push(undefined);
    else queue.push({ node, parts });
  };
  let steps = 0;
  while (queue.length > 0) {
    const { node, parts } = queue.shift() as { node: TsNode; parts: readonly string[] };
    let value = unwrap(node);
    while (Node.isAwaitExpression(value)) value = unwrap(value.getExpression());
    const key = parts.join('\u0000');
    const met = seen.get(value) ?? new Set<string>();
    if (met.has(key)) continue;
    met.add(key);
    seen.set(value, met);
    steps += 1;
    if (steps > MOST_UNTYPED_STEPS) {
      out.push(undefined);
      break;
    }
    const [part, ...rest] = parts;
    if (part === undefined && (Node.isNewExpression(value) || Node.isObjectLiteralExpression(value) || classOfListing(value) !== undefined)) {
      out.push(value);
      continue;
    }
    // A part of a value written here: the member of an object or an instance, an element of a list, what a function returns.
    if (part !== undefined && Node.isObjectLiteralExpression(value) && part !== ELEMENT && part !== RETURNED) {
      const member = memberOfObject(value, part);
      if (member === undefined) out.push(undefined);
      for (const each of member?.values ?? []) push(each, rest);
      for (const each of member?.carried ?? []) push(each, parts);
      continue;
    }
    if (part !== undefined && value.getKind() === SyntaxKind.JsxAttributes && part !== ELEMENT && part !== RETURNED) {
      const member = memberOfAttributes(value, part);
      if (member === undefined) out.push(undefined);
      for (const each of member?.values ?? []) push(each, rest);
      for (const each of member?.carried ?? []) push(each, parts);
      continue;
    }
    // A member of an instance a `new` makes, or the injector makes of a class a module lists (P349).
    if (part !== undefined && (Node.isNewExpression(value) || classOfListing(value) !== undefined)) {
      const member = part === ELEMENT || part === RETURNED ? undefined : memberOfMade(value, part);
      if (member === undefined) out.push(undefined);
      for (const each of member ?? []) push(each, rest);
      continue;
    }
    if (part === ELEMENT && Node.isArrayLiteralExpression(value)) {
      for (const element of value.getElements()) {
        if (Node.isSpreadElement(element)) push(element.getExpression(), parts);
        else push(element, rest);
      }
      continue;
    }
    if (part === RETURNED && (Node.isArrowFunction(value) || Node.isFunctionExpression(value) || Node.isFunctionDeclaration(value) || Node.isMethodDeclaration(value))) {
      const returned = returnedBy(value);
      if (returned === undefined || returned.length === 0) out.push(undefined);
      for (const each of returned ?? []) push(each, rest);
      continue;
    }
    if (Node.isConditionalExpression(value)) {
      push(value.getWhenTrue(), parts);
      push(value.getWhenFalse(), parts);
      continue;
    }
    if (Node.isBinaryExpression(value) && [SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken].includes(value.getOperatorToken().getKind())) {
      push(value.getLeft(), parts);
      push(value.getRight(), parts);
      continue;
    }
    if (Node.isPropertyAccessExpression(value) && value.getExpression().getKind() === SyntaxKind.ThisKeyword) {
      const cls = enclosingClass(value);
      const field = value.getName();
      if (cls === undefined) {
        out.push(undefined);
        continue;
      }
      // A method of the class, called through `this.make()`.
      const method = cls.getMethod(field);
      if (method !== undefined) {
        push(method, parts);
        continue;
      }
      // A component's props: what each element written with it as its tag hands it.
      if (field === 'props') for (const attributes of elementsOfTag(cls)) push(attributes, parts);
      const declared = cls.getProperty(field)?.getInitializer();
      if (declared !== undefined) push(declared, parts);
      for (const parameter of cls.getConstructors().flatMap((each) => each.getParameters())) {
        if (parameter.isParameterProperty() && parameter.getName() === field) push(parameter.getNameNode(), parts);
      }
      for (const written of thisWritesIn(cls, field)) push(written, parts);
      continue;
    }
    // `options.reader`, `readers[0]`, `makeReader()`, `readers.find(...)`: the part of what the expression holds.
    if (Node.isPropertyAccessExpression(value)) {
      push(value.getExpression(), [value.getName(), ...parts]);
      continue;
    }
    if (Node.isElementAccessExpression(value)) {
      const index = value.getArgumentExpression();
      const named = index !== undefined && (Node.isStringLiteral(index) || Node.isNoSubstitutionTemplateLiteral(index)) ? index.getLiteralText() : ELEMENT;
      push(value.getExpression(), [named, ...parts]);
      continue;
    }
    if (Node.isCallExpression(value)) {
      const callee = unwrap(value.getExpression());
      if (Node.isPropertyAccessExpression(callee) && ELEMENT_PICKS.has(callee.getName())) push(callee.getExpression(), [ELEMENT, ...parts]);
      else push(callee, [RETURNED, ...parts]);
      continue;
    }
    if (!Node.isIdentifier(value)) {
      out.push(undefined);
      continue;
    }
    // A member a rest surely lacks, named beside it, is nothing the rest holds (P353).
    if (part !== undefined && restLacks(value, part)) continue;
    const symbol = value.getSymbol();
    const declaration = (symbol?.isAlias() === true ? symbol.getAliasedSymbol() : symbol)?.getDeclarations()[0];
    if (declaration !== undefined && Node.isFunctionDeclaration(declaration)) {
      push(declaration, parts);
      continue;
    }
    // A destructured name: the member of what the pattern takes apart.
    let root: TsNode | undefined = declaration;
    let along = parts;
    if (declaration !== undefined && Node.isBindingElement(declaration)) {
      const from = destructuredFrom(declaration);
      if (from === undefined) {
        out.push(undefined);
        continue;
      }
      root = from.root;
      along = [...from.parts, ...parts];
      if (along.length > MOST_UNTYPED_PARTS) {
        out.push(undefined);
        continue;
      }
    }
    if (root !== undefined && Node.isVariableDeclaration(root)) {
      // `for (const reader of readers)`: an element of the list.
      const list = root.getParent()?.getParent();
      if (list !== undefined && Node.isForOfStatement(list)) {
        push(list.getExpression(), [ELEMENT, ...along]);
        continue;
      }
      const written = root.getInitializer();
      if (written === undefined) out.push(undefined);
      else push(written, along);
      // A list filled after it is made: each `push`ed element.
      const name = root.getNameNode();
      if (along[0] === ELEMENT && Node.isIdentifier(name)) {
        for (const reference of name.findReferencesAsNodes()) {
          const access = reference.getParent();
          const call = access?.getParent();
          if (access === undefined || !Node.isPropertyAccessExpression(access) || access.getName() !== 'push' || call === undefined || !Node.isCallExpression(call) || call.getExpression() !== access) continue;
          for (const each of call.getArguments()) push(each, along.slice(1));
        }
      }
      continue;
    }
    if (root === undefined || !Node.isParameterDeclaration(root) || root.isRestParameter()) {
      out.push(undefined);
      continue;
    }
    const owner = root.getParent();
    const index = positionOf(root);
    if (Node.isConstructorDeclaration(owner)) {
      const cls = owner.getParent();
      const name = Node.isClassDeclaration(cls) ? cls.getNameNode() : undefined;
      const made = (name?.findReferencesAsNodes() ?? []).flatMap((reference) => {
        const parent = reference.getParent();
        return parent !== undefined && Node.isNewExpression(parent) && parent.getExpression() === reference ? [parent] : [];
      });
      // A component class's first parameter is its props: what each element written with it as its tag hands it.
      const elements = index === 0 && Node.isClassDeclaration(cls) ? elementsOfTag(cls) : [];
      // What the injector hands it, where a module lists the class or a package's decorator marks it (P349).
      const injected = injectedInto(root);
      if (made.length === 0 && elements.length === 0 && injected.length === 0) out.push(undefined);
      for (const each of injected) push(each, along);
      for (const each of made) {
        const argument = each.getArguments()[index] ?? root.getInitializer();
        if (argument === undefined) out.push(undefined);
        else push(argument, along);
      }
      for (const attributes of elements) push(attributes, along);
      continue;
    }
    // A function handed to a walk over a list is called with its elements.
    const walked = walkedList(root);
    if (walked !== undefined) {
      push(walked, [ELEMENT, ...along]);
      continue;
    }
    // A component's props: what each element written with it as its tag hands it.
    const component = componentOfProps(root);
    const elements = component === undefined ? [] : elementsOfTag(component);
    const handed = handedByEachCall(root);
    if (handed.length === 0 && elements.length === 0) out.push(undefined);
    for (const { argument } of handed) push(argument, along);
    for (const attributes of elements) push(attributes, along);
  }
  return out;
};

/** What each untyped receiver met may hold, found once. */
const UNTYPED_VALUES = new WeakMap<TsNode, (TsNode | undefined)[]>();

/**
 * Whether a value the checker types as nothing may hold an instance of a
 * class or of one extending it (P342): `m` in `function setup(m) {
 * Object.assign(m, { base }) }` called as `setup(client)` with `client` a
 * `new ApiClient()`, followed as a receiver is (see {@link untypedValues}).
 * A value typed as anything is not asked here.
 */
export const untypedHoldsInstanceOf = (value: TsNode, owner: TsNode): boolean => {
  const target = unwrap(value);
  const type = target.getType();
  if (!type.isAny() && !type.isUnknown()) return false;
  return untypedValues(target).some((each) => {
    const cls = each === undefined ? undefined : classOfMade(each);
    return cls !== undefined && classChain(cls, BUDGET).includes(owner as ClassNode);
  });
};

/** Whether a value is an instance of a method's class, or of one extending it that does not declare the method again, or the object it is written in (P336). */
const holdsMethodOf = (value: TsNode, owner: TsNode, name: string): boolean => {
  if (Node.isObjectLiteralExpression(owner)) return value === owner;
  // An instance a `new` makes, or the injector makes of a class a module lists (P349).
  const declared = classOfMade(value);
  if (declared === undefined || !Node.isClassDeclaration(declared)) return false;
  for (const cls of classChain(declared, BUDGET)) {
    if (cls === owner) return true;
    if (cls.getMembers().some((member) => (Node.isMethodDeclaration(member) || Node.isPropertyDeclaration(member)) && member.getName() === name)) return false;
  }
  return false;
};

/**
 * How a call through a receiver the checker types as nothing reaches a
 * method (P336): it runs the method where every value the receiver may hold
 * is an instance of its class (or the object it is written in), is
 * undecided where some are, and calls it nowhere where none is.
 */
const untypedDispatch = (call: CallExpression, owner: TsNode, name: string): Dispatch => {
  const callee = unwrap(call.getExpression());
  if (!Node.isPropertyAccessExpression(callee)) return 'undecided';
  const values = untypedValues(callee.getExpression());
  const holding = values.filter((value) => value !== undefined && holdsMethodOf(value, owner, name)).length;
  if (holding === 0) return 'elsewhere';
  return holding === values.length ? 'runs' : 'undecided';
};

/** The methods whose calls through untyped receivers are being looked for, so a parameter followed on the way is not searched again. */
const UNTYPED_SEARCHING = new Set<TsNode>();

/** What each method met is called by through untyped receivers, found once. */
const UNTYPED_SITES = new WeakMap<TsNode, CallExpression[]>();

/**
 * The calls of a method made through a receiver the checker types as
 * nothing (P336): in plain JavaScript `function check(reader) {
 * reader.health(); }` names no symbol, so no reference search finds it. A
 * call `x.<name>(...)` whose member the checker does not resolve is taken
 * where something the receiver may hold - followed back through names,
 * callers' arguments and fields (see {@link untypedValues}) - is an instance
 * of the method's class or the object it is written in. Bounded in the calls
 * looked at and the values followed.
 */
const untypedCallSites = (holder: Forwarder | PropertyAssignment): CallExpression[] => {
  const member = untypedOwner(holder);
  if (member === undefined || UNTYPED_SEARCHING.has(holder)) return [];
  const known = UNTYPED_SITES.get(holder);
  if (known !== undefined) return known;
  UNTYPED_SEARCHING.add(holder);
  const found: CallExpression[] = [];
  try {
    let looked = 0;
    for (const file of holder.getProject().getSourceFiles()) {
      if (file.isDeclarationFile() || file.isInNodeModules()) continue;
      for (const call of memberCallsIn(file).get(member.name) ?? []) {
        const callee = unwrap(call.getExpression()) as PropertyAccessExpression;
        if (callee.getNameNode().getSymbol() !== undefined) continue;
        looked += 1;
        if (looked > MOST_UNTYPED_CALLS) break;
        if (untypedDispatch(call, member.owner, member.name) !== 'elsewhere') found.push(call);
      }
      if (looked > MOST_UNTYPED_CALLS) break;
    }
  } finally {
    UNTYPED_SEARCHING.delete(holder);
  }
  UNTYPED_SITES.set(holder, found);
  return found;
};

const callSitesThrough = (holder: Forwarder | PropertyAssignment, composed: Set<TsNode>): CallExpression[] => {
  const sites: CallExpression[] = [];
  const seen = new Set<string>();
  const add = (call: CallExpression): void => {
    const key = `${call.getSourceFile().getFilePath()}:${call.getStart()}`;
    if (seen.has(key)) return;
    seen.add(key);
    sites.push(call);
  };
  for (const reference of holder.findReferencesAsNodes()) {
    const call = callOf(reference);
    if (call === undefined) {
      // A function handed to a library's composition is called by each call of what it makes (P285).
      const made = (!Node.isPropertyAssignment(holder) && isClassMethod(holder)) || composed.size > 4 ? undefined : composedInto(reference);
      if (made !== undefined && 'call' in made) add(made.call);
      else if (made !== undefined && 'defaultOf' in made) {
        if (!composed.has(made.defaultOf)) {
          composed.add(made.defaultOf);
          for (const each of defaultCallSites(made.defaultOf)) add(each);
        }
      } else if (made !== undefined && !composed.has(made.holder)) {
        composed.add(made.holder);
        for (const each of callSitesThrough(made.holder, composed)) add(each);
      }
      continue;
    }
    if (!Node.isPropertyAssignment(holder) && dispatchAt(call, holder) === 'elsewhere') continue;
    add(call);
  }
  // A call through a receiver the checker types as nothing, which no reference names (P336).
  for (const call of untypedCallSites(holder)) add(call);
  return sites;
};

/**
 * The symbol an identifier stands for, which is not always the one it declares.
 *
 * `{ url }` both declares a property and names a value, and only the second is
 * the parameter an address came in on. Everywhere else the two are the same.
 */
const symbolBehind = (identifier: Identifier): TsSymbol | undefined => {
  const parent = identifier.getParent();
  if (Node.isShorthandPropertyAssignment(parent)) return parent.getValueSymbol();
  return identifier.getSymbol();
};

/**
 * Whether an argument is the object a method remembered its own parameters in.
 *
 * `connect(url, key) { this.params = { url, key }; this.open(this.params); }`
 * hands its caller's address on as surely as `this.open(url)` would, one field
 * and one literal further round. A wrapper doing that is still a wrapper, and
 * the address is still decided by whoever called it, so the trace has to keep
 * going out rather than stop at the object.
 */
export const remembersParametersOf = (argument: TsNode, method: ClassMethod): boolean => {
  const access = unwrap(argument);
  if (!Node.isPropertyAccessExpression(access)) return false;
  if (access.getExpression().getKind() !== SyntaxKind.ThisKeyword) return false;
  const object = objectWrittenTo(access.getName(), enclosingClass(access));
  return object !== undefined && readsParameterOf(object, method);
};

/**
 * Whether a value depends on what a method was called with.
 *
 * Looked for in the value and in the local bindings it names, since
 * `const url = this.url(path)` and then `http.get(url)` depends on `path` just as
 * much as writing it in place does. A shorthand property names a value rather
 * than declaring one, so it is asked for the value's symbol: `{ url }` depends
 * on `url` exactly as `{ url: url }` does.
 */
export const readsParameterOf = (value: TsNode, method: ClassMethod, budget = 4): boolean => {
  if (budget <= 0) return false;
  const parameters = new Set<TsNode>(parametersOf(method));
  const identifiers = Node.isIdentifier(value)
    ? [value]
    : value.getDescendantsOfKind(SyntaxKind.Identifier);
  for (const identifier of identifiers) {
    const declaration = symbolBehind(identifier)?.getDeclarations()[0];
    if (declaration === undefined) continue;
    if (parameters.has(declaration)) return true;
    if (Node.isVariableDeclaration(declaration) && enclosingMethod(declaration) === method) {
      const initializer = declaration.getInitializer();
      if (initializer !== undefined && readsParameterOf(initializer, method, budget - 1)) {
        return true;
      }
    }
  }
  return false;
};

/**
 * The expressions a method answers with, however it was written.
 *
 * Three shapes, one question. A method and a block-bodied arrow answer with
 * their `return` statements; an arrow with no braces —
 * `url = (id) => `${base}/orders/${id}`` — answers with the expression it is,
 * and has no `return` anywhere to find. Asking for `ReturnStatement`
 * descendants of a field would find the ones inside the arrow when the filter
 * allows it and nothing at all when it does not, which reads as a method that
 * answers with nothing rather than one written differently.
 *
 * `nested` says whether returns written inside a function *inside* this one
 * count, which is the difference between "what does this answer with" and
 * "what values appear in it".
 */
const answersOf = (method: ClassMethod, nested = false): TsNode[] => {
  const fn = functionOf(method);
  if (fn === undefined) return [];
  const body = fn.getBody();
  if (body !== undefined && !Node.isBlock(body)) return [body];
  const statements = nested ? fn.getDescendantsOfKind(SyntaxKind.ReturnStatement) : ownReturns(fn);
  const answers: TsNode[] = [];
  for (const statement of statements) {
    const returned = statement.asKind(SyntaxKind.ReturnStatement)?.getExpression();
    if (returned !== undefined) answers.push(returned);
  }
  return answers;
};

/** The returns that belong to a function itself, not to one nested inside it. */
const ownReturns = (owner: TsNode): TsNode[] =>
  owner.getDescendantsOfKind(SyntaxKind.ReturnStatement).filter((statement) => {
    const nearest = statement.getFirstAncestor(
      (ancestor) =>
        Node.isFunctionDeclaration(ancestor) ||
        Node.isMethodDeclaration(ancestor) ||
        Node.isArrowFunction(ancestor) ||
        Node.isFunctionExpression(ancestor) ||
        Node.isGetAccessorDeclaration(ancestor),
    );
    return nearest === owner;
  });

/**
 * Whether every value a piece of an address can take is a query string or
 * nothing.
 *
 * `/reviews${qs}` is the route `/reviews` whether `qs` is `''` or `?page=2`: a
 * query string is an argument to a route, not part of it. Where that is
 * provable — each branch a literal that is empty or opens with `?`, or a helper
 * whose every return is — the hole is dropped rather than left to make the whole
 * address unreadable. Anything the reader cannot prove stays a hole.
 */
const queryOnly = (value: TsNode, scope: Scope, budget: number): boolean => {
  if (budget <= 0) return false;
  const node = unwrap(value);

  const direct = evaluateExpression(node);
  if (direct.resolved) {
    return typeof direct.value === 'string' && (direct.value === '' || direct.value.startsWith('?'));
  }
  if (Node.isTemplateExpression(node)) return node.getHead().getLiteralText().startsWith('?');
  if (Node.isConditionalExpression(node)) {
    return (
      queryOnly(node.getWhenTrue(), scope, budget - 1) &&
      queryOnly(node.getWhenFalse(), scope, budget - 1)
    );
  }
  if (Node.isIdentifier(node)) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined) return false;
    if (Node.isParameterDeclaration(declaration)) {
      const bound = scope.bound.get(declaration);
      return bound !== undefined && queryOnly(bound.node, bound.scope, budget - 1);
    }
    if (
      Node.isVariableDeclaration(declaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    ) {
      const initializer = declaration.getInitializer();
      return initializer !== undefined && queryOnly(initializer, scope, budget - 1);
    }
    return false;
  }
  if (Node.isCallExpression(node)) {
    const callee = unwrap(node.getExpression());
    let answers: TsNode[] | undefined;
    let inside = scope;
    if (
      Node.isPropertyAccessExpression(callee) &&
      callee.getExpression().getKind() === SyntaxKind.ThisKeyword
    ) {
      for (const owner of chainFrom(scope, node)) {
        const method = methodNamedOn(owner, callee.getName());
        if (method === undefined || bodyOf(method) === undefined) continue;
        answers = answersOf(method);
        inside = { ...scope, bound: bindings(method, node, scope) };
        break;
      }
    } else if (Node.isIdentifier(callee)) {
      const declaration = callee.getSymbol()?.getDeclarations()[0];
      if (declaration !== undefined && Node.isFunctionDeclaration(declaration)) {
        answers = [];
        for (const statement of ownReturns(declaration)) {
          const returned = statement.asKind(SyntaxKind.ReturnStatement)?.getExpression();
          if (returned !== undefined) answers.push(returned);
        }
        inside = { ...scope, bound: NOTHING };
      }
    }
    if (answers === undefined) return false;
    return answers.length > 0 && answers.every((returned) => queryOnly(returned, inside, budget - 1));
  }
  return false;
};

/**
 * Whether the tail of an address is only ever a query string or nothing, read
 * where it is written with nothing bound.
 */
export const isQueryTail = (value: TsNode): boolean =>
  queryOnly(value, { readSetting: () => null, self: enclosingClass(value), bound: NOTHING }, BUDGET);

/** The parameter a value ultimately comes from, when it comes from one. */
export const parameterBehind = (value: TsNode, budget = BUDGET): ParameterDeclaration | undefined => {
  if (budget <= 0) return undefined;
  const node = unwrap(value);

  if (Node.isConditionalExpression(node)) {
    return (
      parameterBehind(node.getWhenTrue(), budget - 1) ??
      parameterBehind(node.getWhenFalse(), budget - 1)
    );
  }
  if (Node.isBinaryExpression(node)) {
    return (
      parameterBehind(node.getLeft(), budget - 1) ?? parameterBehind(node.getRight(), budget - 1)
    );
  }
  if (Node.isCallExpression(node)) {
    const callee = node.getExpression();
    return Node.isPropertyAccessExpression(callee) && PRESERVING.has(callee.getName())
      ? parameterBehind(callee.getExpression(), budget - 1)
      : undefined;
  }
  if (Node.isTemplateExpression(node)) {
    const spans = node.getTemplateSpans();
    if (node.getHead().getLiteralText() !== '' || spans.length !== 1) return undefined;
    return parameterBehind(spans[0]?.getExpression() ?? node, budget - 1);
  }
  if (!Node.isIdentifier(node)) return undefined;

  const declaration = node.getSymbol()?.getDeclarations()[0];
  if (declaration === undefined) return undefined;
  if (Node.isParameterDeclaration(declaration)) return declaration;
  if (Node.isVariableDeclaration(declaration)) {
    const initializer = declaration.getInitializer();
    return initializer === undefined ? undefined : parameterBehind(initializer, budget - 1);
  }
  return undefined;
};

/**
 * A member a function takes out of one of its parameters where the parameter is
 * written: `({ url = '', method = 'GET' }: Options) => fetch(url, { method })`
 * (P269). What a caller hands it is the member of the object it hands, or the
 * default where that object writes none.
 */
export interface ParameterMember {
  readonly parameter: ParameterDeclaration;
  /** The member of the object handed in. */
  readonly key: string;
  /** What it holds where the object writes no such member, when the pattern writes one. */
  readonly fallback?: TsNode;
}

/** The parameter member a value is, when it is a name taken out of a parameter's object where it is written. */
export const memberBehind = (value: TsNode): ParameterMember | undefined => {
  const node = unwrap(value);
  if (!Node.isIdentifier(node)) return undefined;
  const element = node.getSymbol()?.getDeclarations()[0];
  if (element === undefined || !Node.isBindingElement(element) || element.getDotDotDotToken() !== undefined) return undefined;
  const pattern = element.getParent();
  const parameter = pattern?.getParent();
  if (!Node.isObjectBindingPattern(pattern) || parameter === undefined || !Node.isParameterDeclaration(parameter)) return undefined;
  const fallback = element.getInitializer();
  return {
    parameter,
    key: element.getPropertyNameNode()?.getText() ?? element.getName(),
    ...(fallback === undefined ? {} : { fallback }),
  };
};

/** A parameter a value is, or a member taken out of one: what a caller decides it by. */
const handedBy = (value: TsNode, budget: number): { parameter: ParameterDeclaration; member?: ParameterMember } | undefined => {
  const parameter = parameterBehind(value, budget);
  if (parameter !== undefined) return { parameter };
  const member = memberBehind(value);
  return member === undefined ? undefined : { parameter: member.parameter, member };
};

/**
 * An address whose middle is filled in by whoever makes the request.
 *
 * A shared client writes `${this.baseUrl}${path}` once: the base is settled
 * where the client was built, and the path only exists at the call sites. The
 * two halves have to be put back together, so both are carried here.
 */
export interface SplitAddress {
  parameter: ParameterDeclaration;
  /** The member of the parameter the caller decides, where the function takes it out of an object (P269). */
  member?: ParameterMember;
  /** Settings key the fixed half is rooted at, when it is rooted at one. */
  baseUrlEnv: string | null;
  /** What the code falls back to where that setting is not set, when it writes one (P77). */
  otherwise?: string;
  /** The module that fallback is written in (P296). */
  otherwiseFile?: string;
  /** The settings a chain of `||` reads after that key, in order (P296). */
  also?: readonly string[];
  /** The settings of a condition's branches nobody settles, as equal candidates (P309). */
  either?: readonly string[];
  /** The settings of `also` in the tiers they are read in, where a tier holds more than one (P325). */
  alsoTiers?: readonly (readonly string[])[];
  /** Literal text before and after the part the caller supplies. */
  before: string;
  after: string;
}

/** An address as text written out and the values between: a template's head and spans, or a `+` chain's. */
interface AddressPieces {
  readonly head: string;
  readonly spans: readonly { readonly expression: TsNode; readonly literal: string }[];
}

const templatePieces = (node: TemplateExpression): AddressPieces => ({
  head: node.getHead().getLiteralText(),
  spans: node.getTemplateSpans().map((span) => ({ expression: span.getExpression(), literal: span.getLiteral().getLiteralText() })),
});

/**
 * `'https://shop.example' + path + '/items'` as a template's pieces (P308):
 * each operand read as text where it is text, a value between where it is
 * not. Only a chain holding some text or a value no parameter hands in -
 * `this.baseUrl + path` - is read so: `a + b` of two parameters is no address
 * written here.
 */
const concatenatedPieces = (node: TsNode, handed: (expression: TsNode) => boolean): AddressPieces | undefined => {
  const operands = joinedPieces(node);
  if (operands.length < 2) return undefined;
  let head = '';
  const spans: { expression: TsNode; literal: string }[] = [];
  let texts = 0;
  for (const operand of operands) {
    const value = evaluateExpression(operand);
    const text = value.resolved && (typeof value.value === 'string' || typeof value.value === 'number') ? String(value.value) : undefined;
    if (text === undefined) {
      spans.push({ expression: operand, literal: '' });
      continue;
    }
    texts += 1;
    const last = spans.at(-1);
    if (last === undefined) head += text;
    else spans[spans.length - 1] = { ...last, literal: last.literal + text };
  }
  if (spans.length === 0 || (texts === 0 && spans.every((span) => handed(span.expression)))) return undefined;
  return { head, spans };
};

/** `scheme://host`, and nothing after it: no path, no value nobody read. */
const AUTHORITY_ONLY = /^[a-z][a-z0-9+.-]*:\/\/[^/?#$]+$/i;

/**
 * Whether text is an address's host and nothing after it, ending where a
 * value written next could only follow it (P312): not at a `:` (a port's
 * place) nor in the middle of a name (`.`, `-`: `https://calendar.example.${region}`),
 * nor at the `@` of a user name, after which the host is still to come (R247).
 */
export const endsAtHost = (text: string): boolean => AUTHORITY_ONLY.test(text) && !/[:.@-]$/.test(text);

/** A port as it is written after a host, `:3000`, or the rest of a host's name, `.example`. */
const HOST_TEXT = /^(:\d*|[.-][a-z0-9.-]*)$/i;

/**
 * The value written straight after an address's host, with a path written
 * after it: `x` in `` `https://shop.example${x}/orders` `` and in
 * `'https://shop.example' + x + '/orders'` (P312). Nothing where the value
 * follows a `:` (a port's place), a `/` (a segment's), a `.` or a `-` (part
 * of the name), or where no such value is written.
 */
export const valueAfterHost = (value: TsNode, read: SpanReader = writtenSpan): TsNode | undefined =>
  valueWhere(value, read, (text, literal) => endsAtHost(text) && literal.startsWith('/'));

/**
 * The value written in a host's port place, `port` in
 * `` `http://localhost:${port}/health` `` (P318): what a number handed in
 * fills, as `localhost:3000`, where anywhere else in an address a number is a
 * value of the path's.
 */
export const valueAtPort = (value: TsNode, read: SpanReader = writtenSpan): TsNode | undefined =>
  valueWhere(value, read, (text) => PORT_PLACE.test(text));

/** `scheme://host:`, and nothing after it: where a port is written next. */
const PORT_PLACE = /^[a-z][a-z0-9+.-]*:\/\/[^/?#$]+:$/i;

/** Whether text is an address up to its host's port place, `http://localhost:` (P324). */
export const atPortPlace = (text: string): boolean => PORT_PLACE.test(text);

/** A number written straight after a whole host with no colon before it, and what it is read as (P324). */
export interface NumberAfterHost {
  /** The piece of the address that holds it. */
  readonly piece: TsNode;
  /** The number, as the address spells it. */
  readonly number: string;
  /** The host it is glued to: `localhost` in `localhost4600`. */
  readonly host: string;
}

/**
 * Whether a host a number is written straight after, with no colon, cannot
 * be the host the address means (P324, P330): `localhost` or an address of
 * numbers, so `localhost4600` is a host no service is reached at. Any other
 * name may be one ending in digits (`worker3`).
 */
export const gluedHostUnmeant = (host: string): boolean => /^(localhost|\d+(\.\d+){3})$/i.test(host);

/**
 * The row said of a request whose address writes a number straight after its
 * host with no colon (P324), the same from the browser's reader and the
 * server's. Read as spelled, the address names another host; after
 * `localhost` or an address of numbers that host cannot be meant, so the row
 * asks for action, and after any other name it may be a name ending in
 * digits (`worker3`), so it informs. The request is handed in as it is quoted,
 * by `quoteOfRequest` where it is one.
 */
export const portWithoutColonRow = (glued: Pick<NumberAfterHost, 'number' | 'host'>, file: string, line: number, quoted: string): Unresolved => {
  const meant = gluedHostUnmeant(glued.host);
  return {
    file,
    line,
    reason: 'address-port-without-colon',
    ...(meant ? {} : { level: 'info' as const }),
    message: `The address writes ${glued.number} straight after the host ${glued.host} with no colon before it: it is read as spelled, the host ${glued.host}${glued.number}, which is no port.`,
    hint: `Write a colon before the port, ${glued.host}:${glued.number}, or hand the port with its colon (':${glued.number}'). If ${glued.host}${glued.number} is the host's name, nothing is wrong.`,
    symbol: quoted,
    meta: { number: glued.number, host: glued.host },
  };
};

/**
 * A number written straight after a whole host with no colon before it
 * (P324): `port` in `` `http://localhost${port}/health` `` holding 4600, or
 * `Ports.catalog` there holding one. The address spells `localhost4600`, a
 * host of another name, and no port: what is read is what the code spells,
 * and this says so. `numberOf` reads what a piece holds where it holds a
 * number - what the callers hand, for a reader that follows them; `read`
 * reads every other piece as the address itself is read. Nothing where the
 * value is text (`':4600'`, P312), follows a `:`, a `.` or a `-`, or is
 * followed by more of the host's name.
 */
export const numberAfterHost = (
  value: TsNode,
  numberOf: (piece: TsNode) => string | null = writtenNumber,
  read: SpanReader = writtenSpan,
): NumberAfterHost | undefined => {
  const node = deref(value);
  // Every operand of a `+` chain is a piece of its own here, a number the
  // evaluator reads too: `'http://localhost' + PORT + '/health'`.
  const operands = Node.isTemplateExpression(node) ? [] : joinedPieces(node);
  const items: readonly (string | TsNode)[] = Node.isTemplateExpression(node)
    ? [node.getHead().getLiteralText(), ...node.getTemplateSpans().flatMap((span) => [span.getExpression(), span.getLiteral().getLiteralText()])]
    : operands.length < 2 ? [] : operands;
  const textOf = (item: string | TsNode, before: string): string | undefined =>
    typeof item === 'string' ? item : spanText(item, read, before === '');
  let text = '';
  for (const [index, item] of items.entries()) {
    if (typeof item !== 'string' && endsAtHost(text)) {
      const next = items[index + 1];
      const after = next === undefined ? '' : (textOf(next, text) ?? UNREAD_SPAN);
      const number = /^($|[/?#])/.test(after) ? numberOf(item) : null;
      if (number !== null) return { piece: item, number, host: text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '') };
    }
    text += textOf(item, text) ?? UNREAD_SPAN;
  }
  return undefined;
};

/**
 * How a piece of an address the evaluator does not read is read as text:
 * nothing, or the text. `atStart` says the piece opens the address, where a
 * host may be what it holds.
 */
export type SpanReader = (piece: TsNode, atStart: boolean) => string | null;

/**
 * A piece of an address the evaluator does not read but a class writes down
 * (P318): a method that always answers one string, `this.origin()`, or a field
 * that always holds one, `this.prefix`, `Ports.catalog` - at the opening of
 * the address with the host it may hold. What the browser reader and the
 * server reader each read a span with, so a value after a host is located and
 * told apart under the same reading the address itself is read with.
 */
export const writtenSpan: SpanReader = (piece, atStart) =>
  constantMethodResult(piece) ?? constantPropertyValue(piece, { allowHost: atStart });

/** The text a piece of an address is: what the evaluator reads, or `read` where it does not. */
const spanText = (piece: TsNode, read: SpanReader, atStart: boolean): string | undefined => {
  const value = evaluateExpression(piece);
  if (value.resolved && (typeof value.value === 'string' || typeof value.value === 'number')) return String(value.value);
  return read(piece, atStart) ?? undefined;
};

/** The first value nobody read in an address, where `at` says so of the text before it and the text after it. */
const valueWhere = (value: TsNode, read: SpanReader, at: (text: string, literal: string) => boolean): TsNode | undefined => {
  const node = deref(value);
  const pieces = Node.isTemplateExpression(node) ? templatePieces(node) : concatenatedPieces(node, () => false);
  if (pieces === undefined) return undefined;
  let text = pieces.head;
  for (const span of pieces.spans) {
    const known = spanText(span.expression, read, text === '');
    if (known !== undefined) {
      text += known + span.literal;
      continue;
    }
    if (at(text, span.literal)) return span.expression;
    text += UNREAD_SPAN + span.literal;
  }
  return undefined;
};

/** What a value after a host is: the host's own (a port, the rest of its name), a path, nothing, or unknown. */
type AfterHost = 'host' | 'path' | 'empty' | 'unknown';

/** What several values written in one place are together: one kind where all agree, an empty string agreeing with any. */
const togetherAfterHost = (kinds: readonly AfterHost[]): AfterHost => {
  const said = new Set(kinds.filter((kind) => kind !== 'empty'));
  if (said.size === 0) return kinds.length === 0 ? 'unknown' : 'empty';
  const [only] = said;
  return said.size === 1 && only !== undefined ? only : 'unknown';
};

/** What text written after a host is: the host's, a path, or neither. */
const afterHostText = (text: string): AfterHost =>
  text === '' ? 'empty' : HOST_TEXT.test(text) ? 'host' : text.startsWith('/') ? 'path' : 'unknown';

/**
 * What a value written straight after a host is (P312): the host's own - a
 * port (`:3000`, a number) or the rest of its name (`.example`) - or a path
 * (`/orders`), by every value it is followed to - each caller's argument for
 * a parameter, a constant's value, each side of a condition - or unknown
 * where they disagree or nothing says.
 */
const afterHostOf = (value: TsNode, budget: number): AfterHost => {
  if (budget <= 0) return 'unknown';
  const node = unwrap(value);
  if (Node.isConditionalExpression(node)) return togetherAfterHost([afterHostOf(node.getWhenTrue(), budget - 1), afterHostOf(node.getWhenFalse(), budget - 1)]);
  if (Node.isBinaryExpression(node)) {
    const operator = node.getOperatorToken().getKind();
    if (operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken) {
      return togetherAfterHost([afterHostOf(node.getLeft(), budget - 1), afterHostOf(node.getRight(), budget - 1)]);
    }
  }
  const read = evaluateExpression(node);
  if (read.resolved && typeof read.value === 'number') return 'host';
  if (read.resolved && typeof read.value === 'string') return afterHostText(read.value);
  // A constant a class writes down, read as the address reads it (P318).
  const written = writtenSpan(node, false);
  if (written !== null) return afterHostText(written);
  const type = node.getType();
  if (type.isNumber() || type.isNumberLiteral()) return 'host';
  // `:${port}`, `/${path}`, `':' + port`: the text it opens with says.
  const pieces = Node.isTemplateExpression(node) ? templatePieces(node) : concatenatedPieces(node, () => false);
  if (pieces !== undefined && pieces.head !== '') return /^[:.-]/.test(pieces.head) ? 'host' : pieces.head.startsWith('/') ? 'path' : 'unknown';
  if (!Node.isIdentifier(node)) return 'unknown';
  const declaration = node.getSymbol()?.getDeclarations()[0];
  if (declaration !== undefined && Node.isParameterDeclaration(declaration)) {
    const fallback = declaration.getInitializer();
    const handed = forwardedFrom(declaration).calls.map((call) => call.argument);
    return togetherAfterHost([...handed, ...(fallback === undefined ? [] : [fallback])].map((each) => afterHostOf(each, budget - 1)));
  }
  const held = deref(node, budget);
  return held === node ? 'unknown' : afterHostOf(held, budget - 1);
};

/**
 * Whether a value written straight after a host is the host's own (P312):
 * every value it is followed to is a port or the rest of its name. A path,
 * or a value nothing reads, is not, and the host is the text before it.
 */
export const continuesHost = (value: TsNode): boolean => afterHostOf(value, BUDGET) === 'host';

/**
 * Splits an address at the one piece the caller decides.
 *
 * Exactly one hole is allowed. Two would mean guessing which caller argument
 * fills which, and a guess here becomes an edge claiming one service calls
 * another, which is precisely the claim that has to be right.
 */
export const splitAtParameter = (
  value: TsNode,
  options: RootSettingOptions,
): SplitAddress | undefined => {
  const budget = options.budget ?? BUDGET;
  const node = deref(value, budget);

  // `'https://shop.example' + path` is written as a template would be, and
  // read as one (P308): the whole address is not the parameter, only the
  // piece after the text.
  const joined = concatenatedPieces(node, (expression) => handedBy(expression, budget) !== undefined);

  // The whole address is the parameter, or a member of it.
  const whole = joined === undefined ? handedBy(node, budget) : undefined;
  if (whole !== undefined) return { ...whole, baseUrlEnv: null, before: '', after: '' };

  const pieces = joined ?? (Node.isTemplateExpression(node) ? templatePieces(node) : undefined);
  if (pieces === undefined) return undefined;

  const spans = pieces.spans;
  let baseUrlEnv: string | null = null;
  let otherwise: string | undefined;
  let rootedAt: SettingAddress | null = null;
  let text = pieces.head;
  let start = 0;

  // An address that opens with an interpolation opens with its base. Whether
  // the base can be named or not, it is not part of the path: writing an
  // unreadable base in as a path segment would invent a route.
  const first = spans[0];
  if (
    text === '' &&
    first !== undefined &&
    handedBy(first.expression, budget) === undefined
  ) {
    const literal = evaluateExpression(first.expression);
    if (!(literal.resolved && typeof literal.value === 'string')) {
      const rooted = rootSettingAddress(first.expression, options);
      baseUrlEnv = rooted?.key ?? null;
      otherwise = rooted?.otherwise;
      rootedAt = rooted;
      text = first.literal;
      start = 1;
    }
  }

  let split: SplitAddress | undefined;
  for (let index = start; index < spans.length; index += 1) {
    const span = spans[index];
    if (span === undefined) continue;
    const literal = span.literal;
    const handed = handedBy(span.expression, budget);

    if (handed !== undefined) {
      if (split !== undefined) return undefined;
      split = {
        ...handed,
        baseUrlEnv,
        ...(otherwise === undefined ? {} : { otherwise }),
        ...(otherwise === undefined || rootedAt?.otherwiseFile === undefined ? {} : { otherwiseFile: rootedAt.otherwiseFile }),
        ...(rootedAt?.also === undefined ? {} : { also: rootedAt.also }),
        ...(rootedAt?.either === undefined ? {} : { either: rootedAt.either }),
        ...(rootedAt?.alsoTiers === undefined ? {} : { alsoTiers: rootedAt.alsoTiers }),
        before: text,
        after: literal,
      };
      text = '';
      continue;
    }
    // What the evaluator reads, or a constant a class writes down (P318).
    const value = evaluateExpression(span.expression);
    // A number in the host's port place, or straight after the host, is read
    // as the address spells it there (P324): never one in the path's place.
    const written =
      value.resolved && typeof value.value === 'string'
        ? value.value
        : (writtenSpan(span.expression, split === undefined && text === '') ??
          (split === undefined && (atPortPlace(text) || endsAtHost(text)) ? writtenNumber(span.expression) : null));
    // A value nobody read straight after the host, a path after it, is the
    // opening of the path unless it is the host's port or the rest of its
    // name (P312): the host is the text before it.
    const opensPath = written === null && split === undefined && endsAtHost(text) && literal.startsWith('/') && !continuesHost(span.expression);
    const hole = opensPath ? `/${UNREAD_SPAN}` : holeIn(split === undefined ? text : split.after, literal, index === spans.length - 1);
    const piece = written ?? hole;
    if (split === undefined) text += piece + literal;
    else split.after += piece + literal;
  }
  return split;
};

export interface ForwardedCall {
  /** The call that supplies the value, one hop out from where it was needed. */
  site: TsNode;
  /**
   * What was passed there, or the parameter's default where nothing was
   * (P91): `url(suffix = '')` called as `url()` is called with `''`.
   */
  argument: TsNode;
  /**
   * Every call the value was handed through on its way out, innermost first,
   * ending with `site` (P91). What else those calls hand on - the verb a
   * wrapper is given beside the address - is read along the same calls.
   */
  hops: readonly CallExpression[];
}

/** Who supplies a parameter, and whether anybody else may. */
export interface Forwarded {
  /** The calls known to run the method, each with what it passed. */
  calls: ForwardedCall[];
  /**
   * True when some call may run the method and may run another implementation
   * of it instead. What such a call passes cannot be attributed, so the value
   * is also decided somewhere nobody can name, and the method's own reading of
   * it is still an answer.
   */
  undecided: boolean;
}

/**
 * Finds who supplies what reaches a function as a parameter.
 *
 * A request made inside a shared client is written once and made from many
 * places, so the address only exists at the call sites. Following the parameter
 * outward is what turns one unreadable request into one readable request per
 * caller, which is the difference between a wrapper and a dead end. A caller
 * that is itself forwarding is followed further, so a client layered on a
 * transport still lands on the service that wanted the data.
 *
 * Only a call that runs this method is a caller of it (R158). A sibling's
 * `this.deleteEvent(...)` is a call of the sibling's method, and is not
 * followed; a call through the interface both implement may run either, and is
 * not followed either, but it is said to be there.
 */
export const forwardedFrom = (parameter: ParameterDeclaration, budget = 4, member?: ParameterMember): Forwarded => {
  const out: Forwarded = { calls: [], undecided: false };
  if (budget <= 0) return out;
  const holder = forwarderOf(parameter);
  if (holder === undefined) return out;
  const index = positionOf(parameter);
  if (index < 0) return out;

  for (const call of callSitesOf(holder)) {
    // A caller that leaves the argument out hands the parameter its default,
    // which is written in the helper and read there (P91). One that leaves
    // out a parameter with no default hands it nothing worth following.
    const handed = call.getArguments()[index] ?? parameter.getInitializer();
    if (dispatchAt(call, holder) === 'undecided') {
      if (handed !== undefined || member?.fallback !== undefined) out.undecided = true;
      continue;
    }
    if (member !== undefined && handed !== undefined) {
      // The caller hands on an options object of its own: its callers decide the member.
      const passed = parameterBehind(handed, budget);
      if (passed !== undefined && passed !== parameter) {
        const outer = forwardedFrom(passed, budget - 1, { ...member, parameter: passed });
        out.calls.push(...outer.calls.map((each) => ({ ...each, hops: [call, ...each.hops] })));
        out.undecided ||= outer.undecided;
        continue;
      }
    }
    const argument = member === undefined ? handed : memberHanded(handed, member);
    if (argument === undefined) continue;

    // A caller that is itself forwarding is not where the address is decided.
    // If nothing calls it either, the whole chain is unused and this hop stands
    // for nobody, so it is dropped rather than recorded as a request.
    const further = parameterBehind(argument, budget);
    if (further !== undefined && further !== parameter) {
      const outer = forwardedFrom(further, budget - 1);
      out.calls.push(...outer.calls.map((each) => ({ ...each, hops: [call, ...each.hops] })));
      out.undecided ||= outer.undecided;
      continue;
    }
    out.calls.push({ site: call, argument, hops: [call] });
  }
  return out;
};

/**
 * What each call of a function hands a parameter, one call out (P312): the
 * argument as the caller writes it, its default where it writes none - a
 * name the caller was itself handed included, which {@link forwardedFrom}
 * walks past to the outermost caller. A call that may run another
 * implementation instead is passed over.
 */
export const handedByEachCall = (parameter: ParameterDeclaration): { readonly call: CallExpression; readonly argument: TsNode }[] => {
  const holder = forwarderOf(parameter);
  const index = positionOf(parameter);
  if (holder === undefined || index < 0) return [];
  return callSitesOf(holder).flatMap((call) => {
    if (dispatchAt(call, holder) === 'undecided') return [];
    const argument = call.getArguments()[index] ?? parameter.getInitializer();
    return argument === undefined ? [] : [{ call, argument }];
  });
};

/**
 * What one caller hands a parameter member (P269): the member of the object it
 * writes, or the member's default where it hands nothing or an object without
 * it. An object that spreads another may carry it, and one not written where
 * it is handed carries what nobody here wrote: neither is followed.
 */
const memberHanded = (handed: TsNode | undefined, member: ParameterMember): TsNode | undefined => {
  if (handed === undefined) return member.fallback;
  const object = objectWrittenAs(unwrap(handed));
  if (object === undefined) return undefined;
  const property = object.getProperty(member.key);
  if (property === undefined) {
    return object.getProperties().some((each) => Node.isSpreadAssignment(each)) ? undefined : member.fallback;
  }
  if (Node.isPropertyAssignment(property)) return property.getInitializer();
  return Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : undefined;
};

/**
 * The verb a value spells, where it spells one outright: a literal, a
 * `const`, an enum member (`HttpVerb.Delete`), a member of an `as const`
 * object (`VERBS.patch`). Upper-cased; `null` for anything else, including
 * a string that is no verb at all.
 */
export const verbSpelledBy = (value: TsNode): string | null => {
  const read = evaluateExpression(value);
  if (!read.resolved || typeof read.value !== 'string') return null;
  const verb = read.value.toUpperCase();
  return (HTTP_METHODS as readonly string[]).includes(verb) ? verb : null;
};

/**
 * The parameter a request's verb comes from, where it comes from one: the
 * expression a client reads its verb from - `{ method }`, `request(method,
 * url)` - followed to the parameter of the enclosing function it names.
 *
 * `{ method }` names a binding in scope rather than pointing at one, so a
 * shorthand property is asked for the value it names.
 */
export const verbParameterOf = (written: TsNode | undefined): ParameterDeclaration | undefined => {
  if (written === undefined) return undefined;
  if (Node.isShorthandPropertyAssignment(written)) {
    const declaration = written.getValueSymbol()?.getDeclarations()[0];
    return declaration !== undefined && Node.isParameterDeclaration(declaration) ? declaration : undefined;
  }
  const value = Node.isPropertyAssignment(written) ? written.getInitializer() : written;
  return value === undefined ? undefined : parameterBehind(value);
};

/** One caller's verb, and the calls it was handed through to reach the request. */
export interface VerbAtCaller {
  /** The call that decides it: the outermost one a constant is written at. */
  site: CallExpression;
  /** The verb, or `null` where the caller hands on something unread. */
  verb: string | null;
  /** Every call between the request and `site`, innermost first, ending with `site`. */
  hops: readonly CallExpression[];
}

export interface VerbsAtCallers {
  calls: VerbAtCaller[];
  /** True when a call may run this function or another implementation of it (R158). */
  undecided: boolean;
}

/** The argument a call hands a parameter, or the parameter's default where it hands nothing. */
const handedTo = (call: CallExpression, parameter: ParameterDeclaration): TsNode | undefined =>
  call.getArguments()[positionOf(parameter)] ?? parameter.getInitializer();

/**
 * Every verb a request whose verb is a parameter is sent with, one per caller
 * (P91).
 *
 * A client that takes the verb as an argument - `this.req('PATCH', path,
 * body)` into `fetch(base + path, { method })` - writes one request for every
 * verb it will ever send, so the verb is only real at the call sites, exactly
 * as an address forwarded through a wrapper is. The same walk the address
 * takes (`callSitesOf`), out through further wrappers that hand the verb on as
 * one of their own parameters, to the call that writes it as a constant. A
 * caller handing on something nothing can read is kept, with `verb: null`:
 * the request is still made there, and its verb is the row.
 */
export const verbsAtCallers = (parameter: ParameterDeclaration, budget = 4): VerbsAtCallers => {
  const out: VerbsAtCallers = { calls: [], undecided: false };
  if (budget <= 0) return out;
  const holder = forwarderOf(parameter);
  if (holder === undefined || positionOf(parameter) < 0) return out;
  for (const call of callSitesOf(holder)) {
    if (dispatchAt(call, holder) === 'undecided') {
      out.undecided = true;
      continue;
    }
    const argument = handedTo(call, parameter);
    const verb = argument === undefined ? null : verbSpelledBy(argument);
    const further = argument === undefined || verb !== null ? undefined : parameterBehind(argument);
    if (further !== undefined && further !== parameter && budget > 1) {
      const outer = verbsAtCallers(further, budget - 1);
      out.calls.push(...outer.calls.map((each) => ({ ...each, hops: [call, ...each.hops] })));
      out.undecided ||= outer.undecided;
      continue;
    }
    out.calls.push({ site: call, verb, hops: [call] });
  }
  return out;
};

/** The name a call is made by: `this.req(…)` and `req(…)` are both `req`. */
const calledName = (call: CallExpression): string => {
  const callee = unwrap(call.getExpression());
  return Node.isPropertyAccessExpression(callee) ? callee.getName() : callee.getText();
};

/** The name callers call a forwarder by. */
const nameOf = (holder: Forwarder): string | undefined =>
  Node.isMethodDeclaration(holder) || Node.isFunctionDeclaration(holder) || Node.isPropertyDeclaration(holder) || Node.isVariableDeclaration(holder)
    ? holder.getName()
    : undefined;

/**
 * The value a parameter is handed by one caller, read along the calls a
 * request was already followed out through (P128): the general form of
 * {@link verbAlong}, for whatever else a wrapper is handed beside the address -
 * its body, `req(method, path, body)`.
 *
 * Walked outward, innermost first. A call on the way that does not call the
 * function holding the parameter is passed over (the address may go through a
 * wrapper that settled this value before). Where the argument a call hands is
 * itself a parameter of a function further out, the walk goes on; the answer
 * is the argument at the outermost call it reached, which may still be a
 * parameter of the function the request is credited to (`issue(invoice)` into
 * `this.req('POST', '/invoices', invoice)` hands `invoice`). `undefined` when
 * no call on the way calls the holder, `null` where one hands on nothing
 * worth following - an argument left out with no default, a parameter of a
 * function nothing can be followed out of, or a loop.
 */
export const argumentAlong = (
  parameter: ParameterDeclaration,
  hops: readonly CallExpression[],
): TsNode | null | undefined => {
  const handed = handedAlong(parameter, hops);
  return handed === LEFT_OUT ? null : handed;
};

/** An argument a caller leaves out, where the parameter has no default to stand in. */
const LEFT_OUT = Symbol('left out');

/** {@link argumentAlong}, telling an argument left out from one nothing can read (R179). */
const handedAlong = (
  parameter: ParameterDeclaration,
  hops: readonly CallExpression[],
): TsNode | null | undefined | typeof LEFT_OUT => {
  let current = parameter;
  let handed: TsNode | undefined;
  for (const hop of hops) {
    const holder = forwarderOf(current);
    if (holder === undefined) return null;
    if (calledName(hop) !== nameOf(holder)) continue;
    const argument = handedTo(hop, current);
    if (argument === undefined) return LEFT_OUT;
    handed = argument;
    const further = parameterBehind(argument);
    if (further === undefined) return argument;
    if (further === current) return null;
    current = further;
  }
  return handed;
};

/**
 * The verb a request whose verb is a parameter is sent with by one caller,
 * read along the calls the request's address was already followed through
 * (P91). The twin of {@link verbsAtCallers} for a reader that has those calls
 * in hand: the address and the verb are decided by the same caller, and
 * reading them along the same calls is what keeps them from belonging to two.
 *
 * {@link argumentAlong} with the verb read out of what was handed.
 * `undefined` when the calls run out with the verb still a parameter, `null`
 * where a call hands on something nothing can read.
 */
export const verbAlong = (
  parameter: ParameterDeclaration,
  hops: readonly CallExpression[],
): string | null | undefined => {
  const handed = argumentAlong(parameter, hops);
  if (handed === undefined || handed === null) return handed;
  const verb = verbSpelledBy(handed);
  if (verb !== null) return verb;
  return parameterBehind(handed) === undefined ? null : undefined;
};

/**
 * A verb a request reads out of a member of an options parameter, falling
 * back to one it writes (R179): `const method = options?.method || 'POST'`
 * into `fetch(url, { method, ... })`, in a wrapper its callers hand the
 * options to - or leave them out. The verb is only real at each caller, as a
 * verb handed in as a parameter of its own is (P91), and the default is part
 * of what the wrapper says.
 */
export interface OptionVerb {
  /** The options parameter. */
  parameter: ParameterDeclaration;
  /** The member of it the verb is read from: `method`. */
  key: string;
  /** The verb sent where a caller's options do not write one. */
  otherwise: string;
}

/** How many names a verb is followed through to the expression that reads it. */
const OPTION_VERB_STEPS = 4;

/** Whether a declaration is a `const`, whose value is the one it was given. */
const isConst = (declaration: VariableDeclaration): boolean =>
  declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const;

/**
 * The options member and the default a verb is read from, where it is read
 * that way (R179): `options?.method || 'POST'` or `options.method ?? 'POST'`,
 * written where the request writes its verb or held by a `const` it names -
 * `{ method }` names one. Nothing for anything else, a parameter of its own
 * included, which {@link verbParameterOf} answers.
 */
export const optionVerbOf = (written: TsNode | undefined): OptionVerb | undefined => {
  let value: TsNode | undefined = Node.isShorthandPropertyAssignment(written)
    ? written.getValueSymbol()?.getDeclarations()[0]
    : Node.isPropertyAssignment(written)
      ? written.getInitializer()
      : written;
  for (let step = 0; value !== undefined && step < OPTION_VERB_STEPS; step += 1) {
    if (Node.isBindingElement(value)) return memberVerbOf(value);
    if (Node.isVariableDeclaration(value)) {
      value = isConst(value) ? value.getInitializer() : undefined;
      continue;
    }
    const node = unwrap(value);
    if (Node.isIdentifier(node)) {
      value = node.getSymbol()?.getDeclarations()[0];
      continue;
    }
    if (!Node.isBinaryExpression(node)) return undefined;
    const operator = node.getOperatorToken().getKind();
    if (operator !== SyntaxKind.BarBarToken && operator !== SyntaxKind.QuestionQuestionToken) return undefined;
    const otherwise = verbSpelledBy(node.getRight());
    const member = unwrap(node.getLeft());
    if (otherwise === null || !Node.isPropertyAccessExpression(member)) return undefined;
    const holder = unwrap(member.getExpression());
    const declaration = Node.isIdentifier(holder) ? holder.getSymbol()?.getDeclarations()[0] : undefined;
    if (declaration === undefined || !Node.isParameterDeclaration(declaration)) return undefined;
    return { parameter: declaration, key: member.getName(), otherwise };
  }
  return undefined;
};

/**
 * The member a parameter takes out of its options where it is written, with the
 * verb it defaults to (P269): `({ url, method = 'GET' }: Options) => fetch(url,
 * { method })`, the same fact as `options.method || 'GET'` spelled in the
 * parameter list.
 */
const memberVerbOf = (element: BindingElement): OptionVerb | undefined => {
  const pattern = element.getParent();
  const parameter = pattern?.getParent();
  if (!Node.isObjectBindingPattern(pattern) || parameter === undefined || !Node.isParameterDeclaration(parameter)) return undefined;
  if (element.getDotDotDotToken() !== undefined) return undefined;
  const fallback = element.getInitializer();
  const otherwise = fallback === undefined ? null : verbSpelledBy(fallback);
  if (otherwise === null) return undefined;
  return { parameter, key: element.getPropertyNameNode()?.getText() ?? element.getName(), otherwise };
};

/** The object a value is written as, in place or held by a `const` it names. */
const objectWrittenAs = (value: TsNode): ObjectLiteralExpression | undefined => {
  const declaration = Node.isIdentifier(value) ? value.getSymbol()?.getDeclarations()[0] : undefined;
  const held = declaration !== undefined && Node.isVariableDeclaration(declaration) && isConst(declaration) ? declaration.getInitializer() : undefined;
  const object = writtenObjectLiteral(value) ?? writtenObjectLiteral(held);
  return object !== undefined && Node.isObjectLiteralExpression(object) ? object : undefined;
};

/**
 * The verb one caller sends through an {@link OptionVerb}, read along the
 * calls the request's address was followed out through (R179): the default
 * where the caller leaves the options out, hands `undefined` or an object
 * that writes no such member, the member's verb where it writes one. `null`
 * where the options, or the member, are something nothing can read - an
 * object spreading another may carry the member - and `undefined` where the
 * calls run out with the options still a parameter, as {@link verbAlong}.
 */
export const optionVerbAlong = (source: OptionVerb, hops: readonly CallExpression[]): string | null | undefined => {
  const handed = handedAlong(source.parameter, hops);
  if (handed === undefined || handed === null) return handed;
  if (handed === LEFT_OUT) return source.otherwise;
  const value = unwrap(handed);
  if (Node.isIdentifier(value) && value.getText() === 'undefined') return source.otherwise;
  const object = objectWrittenAs(value);
  if (object === undefined) return parameterBehind(value) === undefined ? null : undefined;
  const property = object.getProperty(source.key);
  if (property === undefined) return object.getProperties().some((each) => Node.isSpreadAssignment(each)) ? null : source.otherwise;
  const verb = Node.isPropertyAssignment(property)
    ? property.getInitializer()
    : Node.isShorthandPropertyAssignment(property)
      ? property.getNameNode()
      : undefined;
  return verb === undefined ? null : verbSpelledBy(verb);
};

/**
 * How one reader reads what a helper forwards: where it is written, at a
 * caller, and how sure each reading is. Higher is surer; only the order counts.
 */
export interface ForwardReader<R> {
  /** What the helper itself states, read where the value is used. */
  here: R;
  /** What one caller's argument reads as, or nothing when that caller cannot be drawn on. */
  at: (hop: ForwardedCall) => R | undefined;
  sureness: (reading: R) => number;
}

/** Where a forwarded value is drawn, decided by `forwardNoWorse`. */
export interface Forwarding<R> {
  /** The callers it is drawn at, each with what it reads as there. */
  callers: Array<ForwardedCall & { reading: R }>;
  /** Whether the helper draws it too, where it is written. */
  here: boolean;
}

/**
 * Where a value forwarded out of a helper - a request's address, the name of
 * what a call starts - is drawn.
 *
 * Following a value out to a caller says who decided it, and must never cost
 * what the helper states: `sendViaWebhook(token, job)` with a token nobody can
 * read made a static request in the helper a heuristic one at the caller, and
 * took the helper's node and the caller's call into it with it. So a caller is
 * drawn on only where its reading is at least as sure as the helper's own; the
 * helper keeps its own drawing whenever any caller falls short, as it does for
 * a caller it cannot name (R158) and for no caller at all. A method and a
 * function are one rule, decided here.
 */
export const forwardNoWorse = <R>(forwarded: Forwarded, reader: ForwardReader<R>): Forwarding<R> => {
  const floor = reader.sureness(reader.here);
  const callers: Forwarding<R>['callers'] = [];
  let short = forwarded.undecided;
  for (const hop of forwarded.calls) {
    const reading = reader.at(hop);
    if (reading === undefined) continue;
    if (reader.sureness(reading) < floor) short = true;
    else callers.push({ ...hop, reading });
  }
  return { callers, here: short || callers.length === 0 };
};

/** True when a value can be read where it stands, with no caller needed. */
export const isReadable = (value: TsNode): boolean => {
  const node = deref(value);
  if (Node.isTemplateExpression(node)) {
    return node
      .getTemplateSpans()
      .every((span) => parameterBehind(span.getExpression()) === undefined && memberBehind(span.getExpression()) === undefined);
  }
  // `deref` leaves a name that can be reassigned alone, and what it was first
  // given is not what it holds here.
  if (Node.isIdentifier(node)) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration !== undefined && Node.isVariableDeclaration(declaration)) return false;
  }
  return evaluateExpression(node).resolved;
};

/**
 * The constant a method always answers with, when it always answers the same.
 *
 * A set of services written on a shared base names its own slice of the API in
 * an override: `getResourcePath() { return 'categories'; }`. That is a constant
 * wearing a method's clothes, and reading it is the difference between knowing
 * a path and recording a hole where its middle should be.
 *
 * Only a method whose every return is the same literal counts. One that decides
 * at run time is a hole, and saying otherwise would invent a route.
 */
export const constantMethodResult = (node: TsNode): string | null => {
  const value = constantMethodOf(node, 'string');
  return typeof value === 'string' ? value : null;
};

/** The one value of a kind `this.<method>()` always answers with: a string, or a number (P324). */
const constantMethodOf = (node: TsNode, kind: 'string' | 'number'): string | number | null => {
  const call = unwrap(node);
  if (!Node.isCallExpression(call) || call.getArguments().length > 0) return null;
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return null;
  if (callee.getExpression().getKind() !== SyntaxKind.ThisKeyword) return null;

  for (const owner of classChain(enclosingClass(call))) {
    const method = methodNamedOn(owner, callee.getName());
    if (method === undefined) continue;
    const answers = answersOf(method, true);
    if (answers.length === 0) continue;

    const values = new Set<string | number>();
    for (const expression of answers) {
      const value = evaluateExpression(expression);
      if (!value.resolved || typeof value.value !== kind) return null;
      values.add(value.value as string | number);
    }
    return values.size === 1 ? [...values][0]! : null;
  }
  return null;
};

/**
 * A number a piece of an address is (P324): what the evaluator reads -
 * `4600`, `const PORT = 4600` - or a number a class writes down: a field
 * that always holds one (`static port = 4700`, `this.port = 4700`), a getter
 * that always answers one, `this.port()` that always answers one. Read only
 * where a number has a place of its own in an address - the host's port
 * place, or straight after a whole host - never as a value of the path's,
 * which a route parameter takes.
 */
export const writtenNumber = (piece: TsNode): string | null => {
  const value = evaluateExpression(piece);
  if (value.resolved) return typeof value.value === 'number' ? String(value.value) : null;
  const kept = constantMethodOf(piece, 'number') ?? constantPropertyOf(piece, 'number');
  return typeof kept === 'number' ? String(kept) : null;
};

/**
 * The one expression a no-argument method answers with, when there is one.
 *
 * A service that assembles its own address usually does it in a private helper
 * and calls that everywhere. The helper is not a hole: it is the first half of
 * every address the service uses, and the caller can read it the same way it
 * reads anything else.
 */
export const returnedExpression = (node: TsNode): TsNode | null => {
  const call = unwrap(node);
  if (!Node.isCallExpression(call) || call.getArguments().length > 0) return null;
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return null;
  if (callee.getExpression().getKind() !== SyntaxKind.ThisKeyword) return null;

  for (const owner of classChain(enclosingClass(call))) {
    const method = methodNamedOn(owner, callee.getName());
    if (method === undefined) continue;
    const answers = answersOf(method, true);
    // Nothing to read is not an answer of its own: a base class along the chain
    // may declare the method this one only names.
    if (answers.length === 0) continue;
    return answers.length === 1 ? (answers[0] ?? null) : null;
  }
  return null;
};

/** A lookup into a fixed table of strings, and every value it can give. */
export interface FiniteLookup {
  node: TsNode;
  values: string[];
}

/**
 * The most values one hole may stand for before enumerating stops being useful.
 *
 * One number for every reader that turns a hole into a set: a table looked up,
 * a parameter typed as a union, a value folded from one, and the channels an
 * address then names. Past a dozen the set is a domain rather than a choice —
 * a currency, a locale, a status — and the hole is better read as the hole it
 * is. Exported so the broker does not keep a second copy of the same judgement
 * (R42).
 */
export const MOST_CHOICES = 12;

/** The object a table expression always holds, when it is written down whole. */
const tableOf = (expression: TsNode): Record<string, unknown> | null => {
  const node = unwrap(expression);
  const value = evaluateExpression(node);
  if (value.resolved) {
    return value.value !== null && typeof value.value === 'object' && !Array.isArray(value.value)
      ? (value.value as Record<string, unknown>)
      : null;
  }
  // `private readonly paths = { ... }` is a table kept in a field, which the
  // evaluator does not follow; a field nothing reassigns holds its initializer.
  if (Node.isPropertyAccessExpression(node) && node.getExpression().getKind() === SyntaxKind.ThisKeyword) {
    const declaration = node.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined || !Node.isPropertyDeclaration(declaration)) return null;
    if (!declaration.isReadonly()) return null;
    const initializer = declaration.getInitializer();
    return initializer === undefined ? null : tableOf(initializer);
  }
  return null;
};

/**
 * Every lookup into a fixed table an address depends on.
 *
 * `ENTITY_PATH[entityType]` is not a value filling a route parameter: it is one
 * of the handful of segments the table spells out. The table is written down, so
 * the segments can be listed; when the key is typed as a union of literals only
 * the entries it can name are. The request reaches one of them per run, and the
 * reader is the one who has to say which edges that makes, so each value comes
 * back and nothing is picked.
 */
export const finiteLookups = (value: TsNode, budget = 4): FiniteLookup[] => {
  const found = new Map<TsNode, string[]>();
  const visit = (node: TsNode, left: number): void => {
    if (left <= 0) return;
    const candidates = Node.isElementAccessExpression(node)
      ? [node, ...node.getDescendantsOfKind(SyntaxKind.ElementAccessExpression)]
      : node.getDescendantsOfKind(SyntaxKind.ElementAccessExpression);
    for (const access of candidates) {
      if (found.has(access) || !Node.isElementAccessExpression(access)) continue;
      const table = tableOf(access.getExpression());
      const key = access.getArgumentExpression();
      if (table === null || key === undefined) continue;
      const entries = Object.entries(table);
      if (entries.length === 0 || entries.some(([, item]) => typeof item !== 'string')) continue;
      const keyType = key.getType();
      const named = keyType.isUnion()
        ? keyType.getUnionTypes()
        : keyType.isStringLiteral()
          ? [keyType]
          : [];
      const keys = named.every((member) => member.isStringLiteral())
        ? new Set(named.map((member) => String(member.getLiteralValue())))
        : new Set<string>();
      const values = [
        ...new Set(
          entries
            .filter(([name]) => keys.size === 0 || keys.has(name))
            .map(([, item]) => item as string),
        ),
      ].sort();
      if (values.length === 0 || values.length > MOST_CHOICES) continue;
      found.set(access, values);
    }
    const identifiers = Node.isIdentifier(node)
      ? [node]
      : node.getDescendantsOfKind(SyntaxKind.Identifier);
    for (const identifier of identifiers) {
      const declaration = identifier.getSymbol()?.getDeclarations()[0];
      if (declaration === undefined || !Node.isVariableDeclaration(declaration)) continue;
      if (declaration.getSourceFile() !== node.getSourceFile()) continue;
      const initializer = declaration.getInitializer();
      if (initializer !== undefined) visit(initializer, left - 1);
    }
  };
  visit(value, budget);
  return [...found].map(([node, values]) => ({ node, values }));
};

/**
 * Every segment of an address whose type is a closed set of strings.
 *
 * The other half of `finiteLookups`, and deliberately a second function rather
 * than another branch inside it. A table written down is a fact about a value;
 * this is a fact about a type, it is read differently, and it is asked only
 * where the table search found nothing — so a project with neither pays for
 * neither (R31).
 *
 * `decide(id: string, action: 'ship' | 'refund')` writing
 * `` `/orders/${id}/${action}` `` is two addresses, both of them real, each
 * reaching a route that exists. Read as one `:param` it matched neither.
 */
export const literalChoices = (value: TsNode, max = MOST_CHOICES): FiniteLookup[] => {
  const found = new Map<TsNode, string[]>();
  const identifiers = Node.isIdentifier(value)
    ? [value]
    : value.getDescendantsOfKind(SyntaxKind.Identifier);
  for (const identifier of identifiers) {
    if (found.has(identifier)) continue;
    // A name that stands for a value, not one that is part of an access or a
    // call: `order.status` names a property and `f(x)` names a function, and
    // neither is a segment this can enumerate.
    const parent = identifier.getParent();
    if (parent !== undefined && Node.isPropertyAccessExpression(parent) && parent.getNameNode() === identifier) {
      continue;
    }
    const declaration = identifier.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined || !Node.isParameterDeclaration(declaration)) continue;
    const members = literalUnionOf(identifier, max);
    if (members !== null && members.length > 1) found.set(identifier, [...members].sort());
  }
  return [...found].map(([node, values]) => ({ node, values }));
};

/**
 * The branches a value chooses between where it is written as `a ? b : c`
 * with text on both sides (P280): `'/products' + (featured ? '/featured' : '')` is two
 * addresses, each a route of its own, and the condition is decided at run
 * time. Read as one hole it reached neither.
 */
export const branchChoices = (value: TsNode): FiniteLookup[] => {
  const top = unwrap(value);
  const conditionals = [
    ...(Node.isConditionalExpression(top) ? [top] : []),
    ...value.getDescendantsOfKind(SyntaxKind.ConditionalExpression),
  ];
  const found = new Map<TsNode, string[]>();
  for (const conditional of conditionals) {
    if (found.has(conditional) || !Node.isConditionalExpression(conditional)) continue;
    const branches = [conditional.getWhenTrue(), conditional.getWhenFalse()].map((branch) => evaluateExpression(unwrap(branch)));
    if (!branches.every((branch) => branch.resolved && typeof branch.value === 'string')) continue;
    const values = [...new Set(branches.map((branch) => (branch.resolved ? String(branch.value) : '')))].sort();
    if (values.length > 1) found.set(conditional, values);
  }
  return [...found].map(([node, values]) => ({ node, values }));
};

/**
 * String operations this folds. Deliberately a closed set of pure, total
 * methods whose result depends only on the receiver and literal arguments —
 * add to it only when a real project needs the addition (R42).
 */
const FOLDABLE = new Set([
  'slice',
  'substring',
  'toLowerCase',
  'toUpperCase',
  'trim',
  'trimStart',
  'trimEnd',
  'replace',
  'replaceAll',
]);

/**
 * Longest value folding will carry, checked on the way IN and on the way OUT.
 *
 * Bounding the input bounds the work a pathological source regex can do on it.
 * Bounding the output is what stops a chain growing without limit — a `replace`
 * that doubles its receiver is under the cap at every individual step and over
 * it after a few, and the last step in a chain has nothing after it to notice.
 *
 * It is not a runtime bound. A catastrophically backtracking pattern from the
 * source (`/(a+)+b/`) against a 200-character receiver is still slow; the cap
 * makes it bounded-slow rather than unbounded. Acceptable for a tool run by
 * hand over a repository you own; it would not be for untrusted input.
 */
const LONGEST_FOLD = 200;

/** A literal argument to a folded call: a string, a number, or a regex. */
const literalArgOf = (node: TsNode): string | number | RegExp | null => {
  const expr = unwrap(node);
  const value = evaluateExpression(expr);
  if (value.resolved && (typeof value.value === 'string' || typeof value.value === 'number')) {
    return value.value;
  }
  // `'TICKET_'.length` is a literal length written readably; the evaluator
  // does not fold it, and refusing it here would refuse the common spelling.
  if (Node.isPropertyAccessExpression(expr) && expr.getName() === 'length') {
    const receiver = evaluateExpression(expr.getExpression());
    if (receiver.resolved && typeof receiver.value === 'string') return receiver.value.length;
  }
  if (Node.isRegularExpressionLiteral(expr)) {
    const text = expr.getLiteralText();
    const end = text.lastIndexOf('/');
    if (end <= 0) return null;
    try {
      return new RegExp(text.slice(1, end), text.slice(end + 1));
    } catch {
      return null;
    }
  }
  return null;
};

/** One folded step. Returns null when the operation cannot be applied exactly. */
const applyFold = (input: string, name: string, args: (string | number | RegExp)[]): string | null => {
  if (input.length > LONGEST_FOLD) return null;
  const bounded = (value: string | null): string | null =>
    value !== null && value.length <= LONGEST_FOLD ? value : null;
  const [first, second] = args;
  switch (name) {
    case 'toLowerCase':
      return args.length === 0 ? bounded(input.toLowerCase()) : null;
    case 'toUpperCase':
      return args.length === 0 ? bounded(input.toUpperCase()) : null;
    case 'trim':
      return args.length === 0 ? bounded(input.trim()) : null;
    case 'trimStart':
      return args.length === 0 ? bounded(input.trimStart()) : null;
    case 'trimEnd':
      return args.length === 0 ? bounded(input.trimEnd()) : null;
    case 'slice':
    case 'substring': {
      if (typeof first !== 'number') return null;
      if (second !== undefined && typeof second !== 'number') return null;
      return bounded(
        name === 'slice'
          ? input.slice(first, second as number | undefined)
          : input.substring(first, second as number | undefined),
      );
    }
    case 'replace':
    case 'replaceAll': {
      if (typeof second !== 'string') return null;
      if (typeof first === 'string') {
        return bounded(name === 'replace' ? input.replace(first, second) : input.replaceAll(first, second));
      }
      if (first instanceof RegExp) {
        // `replaceAll` demands a global pattern; `replace` accepts either.
        if (name === 'replaceAll' && !first.flags.includes('g')) return null;
        return bounded(input.replace(first, second));
      }
      return null;
    }
    default:
      return null;
  }
};

/**
 * Every value an expression can hold, when that set is finite and readable.
 *
 * A name computed from a closed set of strings still holds a closed set of
 * strings. `type.slice('TICKET_'.length).toLowerCase().replace(/_/g, '-')`
 * over `'TICKET_OPENED' | 'TICKET_ON_HOLD' | 'TICKET_CLOSED'` is three
 * values, all of them knowable without running anything — so a template hole
 * filled by it is not a hole (R42).
 *
 * Returns null the moment a step cannot be applied exactly. Folding a value
 * half-way and guessing the rest would put a channel in the graph that no
 * service publishes to, which is worse than the wildcard it replaces.
 */
const foldValues = (node: TsNode, max: number, budget: number): string[] | null => {
  if (budget <= 0) return null;
  const expr = unwrap(node);

  const direct = evaluateExpression(expr);
  if (direct.resolved && typeof direct.value === 'string') return [direct.value];

  // The type is the best annotation there is: it is checked, it is renamed with
  // its members, and it cannot drift from the code because it is the code.
  // Asked of every expression rather than only of a name, so that typing the
  // value works wherever the value is written — a local, a call's return, or
  // the call written straight into the template. Asking only of identifiers
  // made the advice "give it a union type" depend on whether you had also
  // assigned it to a variable, which is not a difference anybody means.
  const byType = literalUnionOf(expr, max);
  if (byType !== null && byType.length > 0) return [...byType];

  if (Node.isIdentifier(expr)) {
    const declaration = expr.getSymbol()?.getDeclarations()[0];
    // `const` only. A `let` the code reassigns holds its initializer at exactly
    // one point in the program, and folding it would answer with the first
    // value and silently drop the rest — a confident wrong channel, which this
    // function's own contract says is worse than the hole it replaces.
    if (
      declaration !== undefined &&
      Node.isVariableDeclaration(declaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    ) {
      const initializer = declaration.getInitializer();
      if (initializer !== undefined) return foldValues(initializer, max, budget - 1);
    }
    return null;
  }

  if (Node.isCallExpression(expr)) {
    const callee = unwrap(expr.getExpression());
    if (!Node.isPropertyAccessExpression(callee)) return null;
    const name = callee.getName();
    if (!FOLDABLE.has(name)) return null;
    const base = foldValues(callee.getExpression(), max, budget - 1);
    if (base === null || base.length > max) return null;
    const args: (string | number | RegExp)[] = [];
    for (const argument of expr.getArguments()) {
      const literal = literalArgOf(argument);
      if (literal === null) return null;
      args.push(literal);
    }
    const folded: string[] = [];
    for (const value of base) {
      const next = applyFold(value, name, args);
      if (next === null) return null;
      folded.push(next);
    }
    return [...new Set(folded)];
  }

  if (Node.isBinaryExpression(expr) && expr.getOperatorToken().getText() === '+') {
    const left = foldValues(expr.getLeft(), max, budget - 1);
    const right = foldValues(expr.getRight(), max, budget - 1);
    if (left === null || right === null) return null;
    if (left.length * right.length > max) return null;
    const joined = [...new Set(left.flatMap((a) => right.map((b) => a + b)))];
    return joined.some((each) => each.length > LONGEST_FOLD) ? null : joined;
  }

  return null;
};

/**
 * The values a template hole can hold, or null when that is not a finite set.
 *
 * The third reader beside `finiteLookups` (a fact about a written-down table)
 * and `literalChoices` (a fact about a parameter's type): this is a fact about
 * a computation over one of those, and it is asked where both found nothing.
 */
export const foldedChoices = (value: TsNode, max = MOST_CHOICES): string[] | null => {
  const folded = foldValues(value, max, BUDGET);
  if (folded === null || folded.length === 0 || folded.length > max) return null;
  return [...folded].sort();
};
