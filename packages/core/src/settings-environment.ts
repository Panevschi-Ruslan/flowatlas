import { Node, SyntaxKind, VariableDeclarationKind, type ArrowFunction, type FunctionDeclaration, type FunctionExpression, type Node as TsNode, type PropertyDeclaration } from 'ts-morph';
import { quoteOf } from './quoted-values.js';

/**
 * Reading settings parsed once from the environment (R212, R215, R218): which
 * environment variable a key of them is, and what the code uses where it is
 * not set. One reading, asked by every reader that meets such a key - the
 * channel a publish names, the setting a body reads - so that two readers
 * never say two different variables for one key.
 */

/** How many wrappers and bindings are followed before the answer is no. */
const MOST_STEPS = 8;

const isProcessEnv = (node: TsNode): boolean =>
  Node.isPropertyAccessExpression(node) &&
  node.getName() === 'env' &&
  node.getExpression().getText() === 'process';

/**
 * What an expression evaluates to before the wrappers that leave it alone, with
 * every fallback met on the way collected into `fallbacks`.
 */
const unwrapped = (node: TsNode, fallbacks: TsNode[] = []): TsNode => {
  let current = node;
  for (let step = 0; step < MOST_STEPS; step += 1) {
    if (
      Node.isParenthesizedExpression(current) ||
      Node.isAsExpression(current) ||
      Node.isSatisfiesExpression(current) ||
      Node.isNonNullExpression(current) ||
      Node.isTypeAssertion(current)
    ) {
      current = current.getExpression();
      continue;
    }
    // A fallback is what the variable is replaced with when it is unset; the
    // value the deployment sets is still the one on the left.
    if (Node.isBinaryExpression(current)) {
      const operator = current.getOperatorToken().getKind();
      if (operator === SyntaxKind.QuestionQuestionToken || operator === SyntaxKind.BarBarToken) {
        fallbacks.push(current.getRight());
        current = current.getLeft();
        continue;
      }
    }
    return current;
  }
  return current;
};

/**
 * The variable a binding element takes out of `process.env`, or out of
 * settings parsed from it (R212), when it does; a default written on the
 * element (`{ BUS = 'library' }`) is a fallback, and so is one the schema writes.
 */
const destructuredVariable = (declaration: TsNode, fallbacks: TsNode[]): KeyVariable | undefined => {
  if (!Node.isBindingElement(declaration)) return undefined;
  const pattern = declaration.getParent();
  const variable = pattern?.getParent();
  if (variable === undefined || !Node.isVariableDeclaration(variable)) return undefined;
  const source = variable.getInitializer();
  if (source === undefined) return undefined;
  const settings = settingsOf(source, 0);
  if (settings?.kind !== 'environment') return undefined;
  const name = declaration.getPropertyNameNode()?.getText() ?? declaration.getName();
  const read = settings.keyOf(name);
  if (read === undefined) return undefined;
  const fallback = declaration.getInitializer();
  if (fallback !== undefined) {
    fallbacks.push(fallback);
    return { variable: read.variable, fallbacks: [] };
  }
  fallbacks.push(...read.fallbacks);
  return read;
};

/**
 * What a value holding settings read from the environment is (R212): the
 * environment itself, each key a variable - `process.env`, or what a schema
 * parsing it answers - or the result of a parse that says whether it passed,
 * whose `data` is the environment parsed.
 *
 * `keyOf` says which variable a key is, where the value has it as one: the
 * key's own name, for `process.env` and a schema parsing it; where a schema or
 * a list of variables is written beside the parse, only for the keys it
 * writes; and where the settings say which variable stands behind each key
 * (`runtimeEnv: { TOPIC: process.env.ORDERS_TOPIC }`, R215), that one.
 */
interface Settings {
  readonly kind: 'environment' | 'parse-result';
  readonly keyOf: (key: string) => KeyVariable | undefined;
  /**
   * Where some keys of the settings are worked out when the code runs rather
   * than written (R218): the expression that builds them. A key `keyOf` does
   * not know may be one of them, so it is not read, and not said to be no
   * variable either.
   */
  readonly computed?: string;
}

/**
 * The variable a key of settings is, with the fallbacks met on the way - one
 * written beside the variable where the settings say which it is, and the
 * value the schema writes for a key that is not set (`.default('orders')`,
 * `{ default: 'orders' }`), read as a fallback written beside the read is.
 * `defaultUnread` says why a default the schema may write was not read (R215).
 */
interface KeyVariable {
  readonly variable: string;
  readonly fallbacks: readonly TsNode[];
  readonly defaultUnread?: string;
}

/** Every key a variable of the same name, with nothing to fall back to. */
const sameName = (key: string): KeyVariable => ({ variable: key, fallbacks: [] });

const ENVIRONMENT: Settings = { kind: 'environment', keyOf: sameName };

/** Methods a schema parses a value with, the first answering the value parsed, the second whether it passed and the value. */
const PARSES: ReadonlySet<string> = new Set(['parse', 'parseAsync']);
const SAFE_PARSES: ReadonlySet<string> = new Set(['safeParse', 'safeParseAsync']);

/** The node before the wrappers that leave a value alone, `await` included. */
const bare = (node: TsNode): TsNode => {
  let current = node;
  for (let step = 0; step < MOST_STEPS; step += 1) {
    if (
      Node.isParenthesizedExpression(current) ||
      Node.isAsExpression(current) ||
      Node.isSatisfiesExpression(current) ||
      Node.isNonNullExpression(current) ||
      Node.isTypeAssertion(current) ||
      Node.isAwaitExpression(current)
    ) {
      current = current.getExpression();
      continue;
    }
    return current;
  }
  return current;
};

/** The name a property is written under, where it is written as one. */
const propertyName = (property: TsNode): string | undefined => {
  if (!Node.isPropertyAssignment(property) && !Node.isShorthandPropertyAssignment(property)) return undefined;
  const name = property.getNameNode();
  return Node.isIdentifier(name) || Node.isStringLiteral(name) || Node.isNoSubstitutionTemplateLiteral(name)
    ? Node.isIdentifier(name) ? name.getText() : name.getLiteralValue()
    : undefined;
};

/** The value a `const` is written with, where the name is one, imported or not: `env`, `settings.env` of a namespace. */
const constValue = (node: TsNode): TsNode | undefined => {
  if (!Node.isIdentifier(node) && !Node.isPropertyAccessExpression(node)) return undefined;
  const symbol = node.getSymbol();
  const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
  if (declaration === undefined || !Node.isVariableDeclaration(declaration)) return undefined;
  return declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const ? declaration.getInitializer() : undefined;
};

/**
 * The objects a schema writes its keys in, followed through the calls it is
 * built with: `z.object({ … })`, `Base.extend({ … })`, `z.union([A, B])`, and
 * a `const` holding any of them. Undefined where a call reshapes what it
 * parses (`.transform(…)`), whose keys are then not the variables'.
 */
const schemaObjects = (schema: TsNode, depth = 0): TsNode[] | undefined => {
  if (depth > MOST_STEPS) return [];
  const node = bare(schema);
  const held = constValue(node);
  if (held !== undefined) return schemaObjects(held, depth + 1);
  if (Node.isObjectLiteralExpression(node)) return [node];
  if (entriesOf(node) !== undefined) return [node];
  if (Node.isArrayLiteralExpression(node)) {
    const parts = node.getElements().map((element) => schemaObjects(element, depth + 1));
    return parts.some((part) => part === undefined) ? undefined : parts.flatMap((part) => part ?? []);
  }
  if (!Node.isCallExpression(node)) return [];
  const callee = node.getExpression();
  if (Node.isPropertyAccessExpression(callee) && (callee.getName() === 'transform' || callee.getName() === 'pipe')) return undefined;
  const found: TsNode[] = [];
  for (const argument of node.getArguments()) {
    const part = schemaObjects(argument, depth + 1);
    if (part === undefined) return undefined;
    found.push(...part);
  }
  if (Node.isPropertyAccessExpression(callee)) {
    const base = schemaObjects(callee.getExpression(), depth + 1);
    if (base === undefined) return undefined;
    found.push(...base);
  }
  return found;
};

/** An `Object.fromEntries(…)` the source writes, in place or in a `const`, its keys written or not (R218). */
const entriesWritten = (node: TsNode): TsNode | undefined => {
  const value = bare(constValue(bare(node)) ?? node);
  return fromEntriesArgument(value) === undefined ? undefined : value;
};

/** An object the source writes, in place or in a `const`: `{ … }`, `spec` of `const spec = { … }`. */
const objectWritten = (node: TsNode): TsNode | undefined => {
  const value = bare(constValue(bare(node)) ?? node);
  return Node.isObjectLiteralExpression(value) ? value : undefined;
};

/**
 * The objects a spread in a schema's object lays out (R215): an object
 * written in place or in a `const`, both branches of a condition, and the
 * object after `&&` - `...(cached ? { REDIS_URL: str() } : {})` - and an
 * `Object.fromEntries` whose keys are written (R218). A spread of anything
 * else lays out keys nobody reads, and none of them is declared.
 */
const spreadObjects = (spread: TsNode, depth = 0): TsNode[] => {
  if (depth > MOST_STEPS) return [];
  const node = bare(constValue(bare(spread)) ?? spread);
  if (Node.isObjectLiteralExpression(node)) return [node];
  if (entriesOf(node) !== undefined) return [node];
  if (Node.isConditionalExpression(node)) return [...spreadObjects(node.getWhenTrue(), depth + 1), ...spreadObjects(node.getWhenFalse(), depth + 1)];
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.AmpersandAmpersandToken) return spreadObjects(node.getRight(), depth + 1);
  return [];
};

/** The argument of `Object.fromEntries(…)`, where a call is one. */
const fromEntriesArgument = (node: TsNode): TsNode | undefined => {
  if (!Node.isCallExpression(node)) return undefined;
  const callee = node.getExpression();
  if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'fromEntries' || callee.getExpression().getText() !== 'Object') return undefined;
  return node.getArguments()[0];
};

/** The string a literal writes. */
const literalText = (node: TsNode): string | undefined => {
  const value = bare(node);
  return Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value) ? value.getLiteralValue() : undefined;
};

/** The strings a list written in place or in a `const` holds (`as const` or not), where every element is a literal. */
const literalList = (node: TsNode): string[] | undefined => {
  const value = bare(constValue(bare(node)) ?? node);
  if (!Node.isArrayLiteralExpression(value)) return undefined;
  const found: string[] = [];
  for (const element of value.getElements()) {
    const text = literalText(element);
    if (text === undefined) return undefined;
    found.push(text);
  }
  return found;
};

/** A `[key, value]` pair written as a list of two. */
const pairOf = (node: TsNode): { key: TsNode; value: TsNode } | undefined => {
  const pair = bare(node);
  if (!Node.isArrayLiteralExpression(pair)) return undefined;
  const [key, value, ...rest] = pair.getElements();
  return key === undefined || value === undefined || rest.length > 0 ? undefined : { key, value };
};

/**
 * The keys an `Object.fromEntries` call lays out, each with the values written
 * for it (R218): pairs written in place (`[['TOPIC', str()]]`), or a list of
 * literals, in place or in a `const`, mapped to a pair of the element and a
 * value (`KEYS.map((key) => [key, str()])`), the value then written once for
 * every key. Undefined where any key is worked out otherwise.
 */
const entriesOf = (node: TsNode): ReadonlyMap<string, readonly TsNode[]> | undefined => {
  const argument = fromEntriesArgument(bare(node));
  if (argument === undefined) return undefined;
  const list = bare(constValue(bare(argument)) ?? argument);
  const entries = new Map<string, TsNode[]>();
  const add = (key: string, value: TsNode): void => {
    entries.set(key, [...(entries.get(key) ?? []), value]);
  };
  if (Node.isArrayLiteralExpression(list)) {
    for (const element of list.getElements()) {
      const pair = pairOf(element);
      const key = pair === undefined ? undefined : literalText(pair.key);
      if (pair === undefined || key === undefined) return undefined;
      add(key, pair.value);
    }
    return entries;
  }
  if (!Node.isCallExpression(list)) return undefined;
  const callee = list.getExpression();
  const [mapper, ...others] = list.getArguments();
  if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'map' || mapper === undefined || others.length > 0) return undefined;
  if (!Node.isArrowFunction(mapper) && !Node.isFunctionExpression(mapper)) return undefined;
  const keys = literalList(callee.getExpression());
  const parameter = mapper.getParameters()[0];
  const returned = returnsOf(mapper);
  if (keys === undefined || parameter === undefined || returned === undefined || returned.length !== 1) return undefined;
  const pair = pairOf(returned[0] as TsNode);
  const key = pair === undefined ? undefined : bare(pair.key);
  if (pair === undefined || key === undefined || !Node.isIdentifier(key) || key.getSymbol()?.getDeclarations()[0] !== parameter) return undefined;
  for (const each of keys) add(each, pair.value);
  return entries;
};

/** How much of an expression a row quotes. */
const QUOTED = 80;

/**
 * What lays out keys of a schema's objects that are worked out when the code
 * runs (R218): an `Object.fromEntries` whose keys are not written, or a spread
 * of something that is none of the objects `spreadObjects` reads. Its text,
 * for the row; undefined where every key is written.
 */
const computedKeysIn = (objects: readonly TsNode[], depth = 0): string | undefined => {
  if (depth > MOST_STEPS) return undefined;
  for (const object of objects) {
    const value = bare(object);
    if (fromEntriesArgument(value) !== undefined && entriesOf(value) === undefined) return quoteOf(value, QUOTED);
    if (!Node.isObjectLiteralExpression(value)) continue;
    for (const property of value.getProperties()) {
      if (!Node.isSpreadAssignment(property)) continue;
      const laid = spreadObjects(property.getExpression());
      if (laid.length === 0) return quoteOf(property.getExpression(), QUOTED);
      const inner = computedKeysIn(laid, depth + 1);
      if (inner !== undefined) return inner;
    }
  }
  return undefined;
};

/** The values written for a key in a schema's objects, those its spreads and `Object.fromEntries` lay out included. */
const keyValues = (objects: readonly TsNode[], key: string, depth = 0): TsNode[] =>
  depth > MOST_STEPS
    ? []
    : objects.flatMap((object) => {
        if (!Node.isObjectLiteralExpression(object)) return [...(entriesOf(object)?.get(key) ?? [])];
        return object.getProperties().flatMap((property) => {
          if (Node.isSpreadAssignment(property)) return keyValues(spreadObjects(property.getExpression()), key, depth + 1);
          return propertyName(property) === key && Node.isPropertyAssignment(property) ? [property.getInitializer()!] : [];
        });
      });

/** The defaults a schema writes in a value: `.default(x)`, or `{ default: x }` handed to a validator. */
const defaultsWritten = (value: TsNode): TsNode[] => {
  const found: TsNode[] = [];
  for (const node of [value, ...value.getDescendants()]) {
    if (Node.isCallExpression(node)) {
      const callee = node.getExpression();
      const [argument, ...rest] = node.getArguments();
      if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'default' && argument !== undefined && rest.length === 0) found.push(argument);
    }
    if (Node.isPropertyAssignment(node) && propertyName(node) === 'default') found.push(node.getInitializer()!);
  }
  return found;
};

/**
 * The defaults a validator a function of the repository builds writes, one
 * call deep (R215): `TOPIC: topicSpec()` of `const topicSpec = () => str({
 * default: 'orders', desc: … })`, and a default the caller hands the function
 * (`withDefault('orders')` of `(fallback: string) => str({ default: fallback
 * })`), read at the call. A default written one more call in is not read, and
 * `unread` says so.
 */
const defaultsOneCallIn = (value: TsNode): { found: TsNode[]; unread?: string } => {
  const found: TsNode[] = [];
  let unread: string | undefined;
  for (const call of [value, ...value.getDescendants()]) {
    const fn = Node.isCallExpression(call) ? functionCalled(call) : undefined;
    if (fn === undefined || !Node.isCallExpression(call)) continue;
    const parameters: TsNode[] = fn.getParameters();
    for (const returned of returnsOf(fn) ?? []) {
      const built = bare(constValue(bare(returned)) ?? returned);
      for (const written of defaultsWritten(built)) {
        const name = bare(written);
        const at = Node.isIdentifier(name) ? parameters.indexOf(name.getSymbol()?.getDeclarations()[0] as TsNode) : -1;
        if (at < 0) {
          found.push(written);
          continue;
        }
        const parameter = fn.getParameters()[at];
        const handed = call.getArguments()[at] ?? parameter?.getInitializer();
        if (handed !== undefined) found.push(handed);
      }
      for (const deeper of [built, ...built.getDescendants()]) {
        const inner = Node.isCallExpression(deeper) ? functionCalled(deeper) : undefined;
        if (inner === undefined || defaultsWritten(inner).length === 0) continue;
        unread ??= `default is written in ${functionName(inner)}, which ${functionName(fn)} calls: two calls from the key, deeper than a default is read`;
      }
    }
  }
  return { found, ...(unread === undefined ? {} : { unread }) };
};

/**
 * The one default a key's schema writes, in place or one call deep. None
 * where two are written, or where one may be written deeper than is read.
 */
const defaultsIn = (values: readonly TsNode[]): { found: TsNode[]; unread?: string } => {
  const found: TsNode[] = [];
  let unread: string | undefined;
  for (const value of values) {
    found.push(...defaultsWritten(value));
    const deeper = defaultsOneCallIn(value);
    found.push(...deeper.found);
    unread ??= deeper.unread;
  }
  if (unread !== undefined) return { found: [], unread };
  return { found: found.length === 1 ? found : [] };
};

/**
 * The keys a schema whose objects are `objects` declares, each the variable
 * `variableOf` says stands behind it, with the default the schema writes for
 * it after any fallback written beside that variable.
 */
const schemaKeyOf =
  (objects: readonly TsNode[], variableOf: (key: string) => KeyVariable | undefined) =>
  (key: string): KeyVariable | undefined => {
    const values = keyValues(objects, key);
    if (values.length === 0) return undefined;
    const read = variableOf(key);
    if (read === undefined) return undefined;
    const schema = defaultsIn(values);
    const fallbacks = [...read.fallbacks, ...schema.found];
    return { variable: read.variable, fallbacks, ...(schema.unread === undefined ? {} : { defaultUnread: schema.unread }) };
  };

/** The keys of settings worked out when the code runs, said where any are (R218). */
const computedOf = (objects: readonly TsNode[]): Pick<Settings, 'computed'> => {
  const computed = computedKeysIn(objects);
  return computed === undefined ? {} : { computed };
};

/** Settings read through a schema whose objects are `objects`, or any key where none is written. */
const schemaSettings = (kind: Settings['kind'], objects: readonly TsNode[]): Settings =>
  objects.length === 0 ? { ...ENVIRONMENT, kind } : { kind, keyOf: schemaKeyOf(objects, sameName), ...computedOf(objects) };

/** Where a t3-env style `createEnv` is told which variable stands behind each key; the last is merged over `process.env`. */
const RUNTIME_ENVIRONMENTS = ['runtimeEnv', 'runtimeEnvStrict', 'experimental__runtimeEnv'] as const;
/** Where it writes the schema of each key. */
const SCHEMA_SECTIONS = ['server', 'client', 'shared'] as const;

/**
 * Which variable a key of settings stands for, by the runtime environment a
 * `createEnv` is handed (R215): `process.env` whole, each key its own name;
 * an object, each key the variable its value reads (`TOPIC:
 * process.env.ORDERS_TOPIC`) and a key it does not write none - unless
 * `process.env` is spread into it, or it is the `experimental__runtimeEnv`
 * the library lays over `process.env`, where such a key is its own name.
 * Anything else (`import.meta.env`) says nothing here.
 */
const runtimeVariables = (runtime: TsNode, overProcessEnv: boolean): ((key: string) => KeyVariable | undefined) | undefined => {
  const value = bare(constValue(bare(runtime)) ?? runtime);
  if (isProcessEnv(value)) return sameName;
  if (!Node.isObjectLiteralExpression(value)) return undefined;
  const spreadsEnvironment = value.getProperties().some((property) => Node.isSpreadAssignment(property) && isProcessEnv(bare(property.getExpression())));
  return (key) => {
    const leaf = writtenProperty(value, key);
    if (leaf === undefined) return overProcessEnv || spreadsEnvironment ? sameName(key) : undefined;
    return environmentRead(leaf);
  };
};

/**
 * What a t3-env style `createEnv` answers (R215): a function handed an object
 * that writes the runtime environment (`runtimeEnv`, `runtimeEnvStrict` or
 * `experimental__runtimeEnv`) and the schema of each key in `server`,
 * `client` or `shared`. Each key the schemas write is the variable the
 * runtime environment gives it, with the schema's default as the fallback;
 * a key no schema writes is none.
 */
const createdEnvironment = (call: TsNode): Settings | undefined => {
  if (!Node.isCallExpression(call)) return undefined;
  for (const argument of call.getArguments()) {
    const options = objectWritten(argument);
    if (options === undefined) continue;
    const runtimeKey = RUNTIME_ENVIRONMENTS.find((name) => writtenProperty(options, name) !== undefined);
    const sections = SCHEMA_SECTIONS.flatMap((name) => {
      const section = writtenProperty(options, name);
      return section === undefined ? [] : [section];
    });
    if (runtimeKey === undefined || sections.length === 0) continue;
    const variableOf = runtimeVariables(writtenProperty(options, runtimeKey)!, runtimeKey === 'experimental__runtimeEnv');
    if (variableOf === undefined) return undefined;
    const objects = sections.flatMap((section) => schemaObjects(section) ?? []);
    return { kind: 'environment', keyOf: schemaKeyOf(objects, variableOf), ...computedOf(objects) };
  }
  return undefined;
};

/**
 * What a call answers, where it parses the environment: a schema's
 * `parse(process.env)` (or `safeParse`, which says whether it passed), or a
 * function handed `process.env` beside the variables it reads, written as an
 * object (`cleanEnv(process.env, { TOPIC: str() })`). A function handed
 * `process.env` alone may answer anything and is not read.
 */
const parsedEnvironment = (call: TsNode): Settings | undefined => {
  if (!Node.isCallExpression(call)) return undefined;
  const args = call.getArguments();
  const at = args.findIndex((argument) => isProcessEnv(bare(argument)));
  if (at < 0) return undefined;
  const callee = call.getExpression();
  if (Node.isPropertyAccessExpression(callee) && (PARSES.has(callee.getName()) || SAFE_PARSES.has(callee.getName()))) {
    const objects = schemaObjects(callee.getExpression());
    if (objects === undefined) return undefined;
    return schemaSettings(SAFE_PARSES.has(callee.getName()) ? 'parse-result' : 'environment', objects);
  }
  // The variables it reads, written in place or kept in a `const` (R215):
  // `cleanEnv(process.env, validators, { reporter })` reads `validators`; or
  // laid out by `Object.fromEntries` (R218), whose keys are read where they
  // are written and said to be computed where they are not.
  const spec = args.flatMap((argument, index) => {
    const object = index === at ? undefined : objectWritten(argument) ?? entriesWritten(argument);
    return object === undefined ? [] : [object];
  })[0];
  return spec === undefined ? undefined : schemaSettings('environment', [spec]);
};

/** The function of this repository a call calls, where it is one whose body is here. */
const functionCalled = (call: TsNode): FunctionDeclaration | ArrowFunction | FunctionExpression | undefined => {
  if (!Node.isCallExpression(call)) return undefined;
  const callee = call.getExpression();
  const symbol = callee.getSymbol();
  const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
  if (declaration === undefined || declaration.getSourceFile().isDeclarationFile()) return undefined;
  if (Node.isFunctionDeclaration(declaration)) return declaration;
  if (Node.isVariableDeclaration(declaration)) {
    const value = declaration.getInitializer();
    if (value !== undefined && (Node.isArrowFunction(value) || Node.isFunctionExpression(value))) return value;
  }
  return undefined;
};

/** A function's name as the source writes it: its own, or the `const` holding it. */
const functionName = (fn: FunctionDeclaration | ArrowFunction | FunctionExpression): string => {
  if (Node.isFunctionDeclaration(fn)) return fn.getName() ?? 'a function';
  const holder = fn.getParent();
  return holder !== undefined && Node.isVariableDeclaration(holder) ? holder.getName() : 'a function';
};

/** Every value a function returns, none of them bare; undefined where one is. */
const returnsOf = (fn: FunctionDeclaration | ArrowFunction | FunctionExpression): TsNode[] | undefined => {
  if (Node.isArrowFunction(fn)) {
    const body = fn.getBody();
    if (!Node.isBlock(body)) return [body];
  }
  const body = fn.getBody();
  if (body === undefined) return undefined;
  const values: TsNode[] = [];
  let bareReturn = false;
  body.forEachDescendant((node, traversal) => {
    if (Node.isFunctionLikeDeclaration(node) || Node.isClassDeclaration(node) || Node.isClassExpression(node)) {
      traversal.skip();
      return;
    }
    if (!Node.isReturnStatement(node)) return;
    const value = node.getExpression();
    if (value === undefined) bareReturn = true;
    else values.push(value);
  });
  return bareReturn || values.length === 0 ? undefined : values;
};

/**
 * What a function of the repository hands back of the settings it is
 * handed: `extractConfig(configs.orders)` returning `config.data` once the
 * parse has passed. Read where every value it returns is the parameter, or
 * the `data` of it, and each answers the same.
 */
const handedBackSettings = (call: TsNode, depth: number): Settings | undefined => {
  const fn = functionCalled(call);
  if (fn === undefined || !Node.isCallExpression(call)) return undefined;
  const parameters: TsNode[] = fn.getParameters();
  let answer: Settings | undefined;
  for (const returned of returnsOf(fn) ?? []) {
    let value = bare(returned);
    const steps: string[] = [];
    while (Node.isPropertyAccessExpression(value)) {
      steps.unshift(value.getName());
      value = bare(value.getExpression());
    }
    if (!Node.isIdentifier(value)) return undefined;
    const declaration = value.getSymbol()?.getDeclarations()[0];
    const at = declaration === undefined ? -1 : parameters.indexOf(declaration);
    const argument = call.getArguments()[at];
    if (argument === undefined) return undefined;
    let settings = settingsOf(argument, depth + 1);
    for (const step of steps) settings = settings?.kind === 'parse-result' && step === 'data' ? { ...settings, kind: 'environment' } : undefined;
    if (settings === undefined || (answer !== undefined && answer.kind !== settings.kind)) return undefined;
    answer ??= settings;
  }
  return answer;
};

/** The value an object written in the source gives a key: `{ orders: … }.orders`. */
const writtenProperty = (object: TsNode, key: string): TsNode | undefined => {
  const value = bare(constValue(bare(object)) ?? object);
  if (!Node.isObjectLiteralExpression(value)) return undefined;
  for (const property of value.getProperties()) {
    if (propertyName(property) !== key) continue;
    if (Node.isPropertyAssignment(property)) return property.getInitializer();
    if (Node.isShorthandPropertyAssignment(property)) return property.getNameNode();
  }
  return undefined;
};

/**
 * The settings a value holds, where it holds settings read from the
 * environment (R212): `process.env`, a parse of it, the `data` of a parse
 * that says whether it passed, a function of the repository handing one
 * back, and any of these kept in a `const` or a property of an object the
 * source writes - `configs.orders` of `const configs = { orders:
 * Model.safeParse(process.env) }`.
 */
const settingsOf = (node: TsNode, depth: number): Settings | undefined => {
  if (depth > MOST_STEPS) return undefined;
  const value = bare(node);
  if (isProcessEnv(value)) return ENVIRONMENT;
  if (Node.isCallExpression(value)) return parsedEnvironment(value) ?? createdEnvironment(value) ?? handedBackSettings(value, depth);
  if (Node.isPropertyAccessExpression(value)) {
    if (value.getName() === 'data') {
      const result = settingsOf(value.getExpression(), depth + 1);
      if (result?.kind === 'parse-result') return { ...result, kind: 'environment' };
    }
    const declaration = value.getSymbol()?.getDeclarations()[0];
    const held =
      constValue(value) ??
      (declaration !== undefined && Node.isPropertyAssignment(declaration)
        ? declaration.getInitializer()
        : writtenProperty(value.getExpression(), value.getName()));
    return held === undefined ? undefined : settingsOf(held, depth + 1);
  }
  const held = constValue(value);
  return held === undefined ? undefined : settingsOf(held, depth + 1);
};

/** A key read off a value: `settings.TOPIC`, `settings['TOPIC']`. */
const keyRead = (node: TsNode): { object: TsNode; key: string } | undefined => {
  if (Node.isPropertyAccessExpression(node)) return { object: node.getExpression(), key: node.getName() };
  if (Node.isElementAccessExpression(node)) {
    const key = node.getArgumentExpression();
    return key !== undefined && (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key))
      ? { object: node.getExpression(), key: key.getLiteralValue() }
      : undefined;
  }
  return undefined;
};

/** What a name, or a property of a record, was declared by. */
const declarationOf = (node: TsNode): TsNode | undefined =>
  Node.isIdentifier(node) || Node.isPropertyAccessExpression(node)
    ? node.getSymbol()?.getDeclarations()[0]
    : undefined;

/** The expression a `const` or a property of a `const` record was given. */
const boundValue = (declaration: TsNode): TsNode | undefined => {
  if (Node.isVariableDeclaration(declaration)) {
    const kind = declaration.getVariableStatement()?.getDeclarationKind();
    return kind === VariableDeclarationKind.Const ? declaration.getInitializer() : undefined;
  }
  if (Node.isPropertyAssignment(declaration)) return declaration.getInitializer();
  if (Node.isPropertyDeclaration(declaration) && declaration.isStatic()) return staticValue(declaration);
  return undefined;
};

/**
 * The one value a static field of a class holds (P299): `private static
 * readonly table = process.env.ENTRY_TABLE`, or `Entries.table =
 * process.env.ENTRY_TABLE` written once for a field declared with no value. A
 * field given a value in two places holds whichever ran last, which is no
 * one value.
 */
const staticValue = (declaration: PropertyDeclaration): TsNode | undefined => {
  const initial = declaration.getInitializer();
  if (declaration.isReadonly()) return initial;
  const name = declaration.getNameNode();
  if (!Node.isIdentifier(name)) return initial;
  const assigned: TsNode[] = [];
  for (const reference of name.findReferencesAsNodes()) {
    const access = reference.getParent();
    if (access === undefined || !Node.isPropertyAccessExpression(access) || access.getNameNode() !== reference) continue;
    const write = access.getParent();
    if (write === undefined || !Node.isBinaryExpression(write) || write.getLeft() !== access) continue;
    if (write.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return undefined;
    assigned.push(write.getRight());
  }
  const values = [...(initial === undefined ? [] : [initial]), ...assigned];
  return values.length === 1 ? values[0] : undefined;
};

/** An environment variable a value is read from, and what the code uses when it is unset. */
export interface EnvironmentRead {
  readonly variable: string;
  /**
   * The one fallback written beside the read - `process.env.X ?? 'default'`,
   * `|| DEFAULT`, a default in a destructuring - as written. None where there
   * are two, since which one stands in then depends on a second variable.
   */
  readonly otherwise?: TsNode;
  /**
   * Why a default the settings' schema may write for the variable was not
   * read (R215): written deeper than one call from the key. No `otherwise`
   * then, since which value stands in is not known.
   */
  readonly defaultUnread?: string;
}

const readOf = (variable: string, fallbacks: readonly TsNode[], defaultUnread?: string): EnvironmentRead => ({
  variable,
  ...(fallbacks.length === 1 && defaultUnread === undefined ? { otherwise: fallbacks[0] as TsNode } : {}),
  ...(defaultUnread === undefined ? {} : { defaultUnread }),
});

/**
 * Which environment variable an expression is the value of, when it is one.
 *
 * A function addressed to a queue or a topic is very often told which one by its
 * deployment rather than by its code: `QueueUrl: process.env.RETURNS_QUEUE_URL`.
 * The code names the variable and nothing else, and the value is set wherever
 * the function is deployed. That is a different fact from a name built at run
 * time, and it has a different remedy - the deployment says what the value is -
 * so it is told apart here, by the variable, rather than reported as a name
 * nobody could read.
 *
 * The shapes a variable is read in:
 *
 * - `process.env.NAME` and `process.env['NAME']`;
 * - the same with a fallback after it (`?? 'returns'`, `|| DEFAULT`), asserted
 *   (`!`, `as string`) or parenthesised - the variable decides the value where
 *   it is set, and the fallback where it is not;
 * - a `const` bound to any of those, a property of a `const` record holding
 *   one, and a name taken out of `process.env` by destructuring.
 *
 * Anything else is not the value of a variable, and the answer is nothing.
 */
export const environmentReadOf = (expression: TsNode): EnvironmentRead | undefined => {
  const read = environmentRead(expression);
  return read === undefined ? undefined : readOf(read.variable, read.fallbacks, read.defaultUnread);
};

/** The expressions being read, so that settings whose runtime environment reads them back (R215) end. */
const reading = new Set<TsNode>();

/** `environmentReadOf`, with every fallback met on the way. */
const environmentRead = (expression: TsNode): KeyVariable | undefined => {
  if (reading.has(expression)) return undefined;
  reading.add(expression);
  try {
    return environmentReadOnce(expression);
  } finally {
    reading.delete(expression);
  }
};

const environmentReadOnce = (expression: TsNode): KeyVariable | undefined => {
  const fallbacks: TsNode[] = [];
  let current = expression;
  for (let step = 0; step < MOST_STEPS; step += 1) {
    const value = unwrapped(current, fallbacks);
    if (Node.isPropertyAccessExpression(value) && isProcessEnv(value.getExpression())) {
      return { variable: value.getName(), fallbacks };
    }
    if (Node.isElementAccessExpression(value) && isProcessEnv(value.getExpression())) {
      const key = value.getArgumentExpression();
      return key !== undefined && (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key))
        ? { variable: key.getLiteralValue(), fallbacks }
        : undefined;
    }
    // A key of settings parsed from the environment once, read where it is
    // used (R212): `env.TOPIC` of `const env = Model.parse(process.env)`.
    const read = keyRead(value);
    const settings = read === undefined ? undefined : settingsOf(read.object, 0);
    const variable = read !== undefined && settings?.kind === 'environment' ? settings.keyOf(read.key) : undefined;
    if (variable !== undefined) return { ...variable, fallbacks: [...fallbacks, ...variable.fallbacks] };
    const declaration = declarationOf(value);
    // A property of an object the source writes, where nothing resolves its
    // type: `settings.orders.topic` of a record holding parsed values.
    const written = declaration === undefined && read !== undefined ? writtenProperty(read.object, read.key) : undefined;
    if (written !== undefined) {
      current = written;
      continue;
    }
    if (declaration === undefined) return undefined;
    const destructured = destructuredVariable(declaration, fallbacks);
    if (destructured !== undefined) return { ...destructured, fallbacks };
    const bound = boundValue(declaration);
    if (bound === undefined) return undefined;
    current = bound;
  }
  return undefined;
};

/** A key of a settings object, and the object, where the value there is not read (R212). */
export interface SettingsKey {
  /** The object's name, as the source declares it. */
  readonly object: string;
  /** The keys from it to the value, joined by dots: `orders.topic`. */
  readonly key: string;
  /**
   * Where the object is settings some of whose keys are worked out when the
   * code runs (R218), what builds them: the key may be one of those, so which
   * variable it is, if any, is not read.
   */
  readonly computed?: string;
}

/** Whether an object the source writes is built from the environment: some part of it reads `process.env`, or a key of settings parsed from it. */
const builtFromEnvironment = (object: TsNode): boolean => {
  const known = built.get(object);
  if (known !== undefined) return known;
  const answer = object.getDescendants().some((node) => {
    if (isProcessEnv(node)) return true;
    const read = keyRead(node);
    return read !== undefined && settingsOf(read.object, 0)?.kind === 'environment';
  });
  built.set(object, answer);
  return answer;
};

/** What `builtFromEnvironment` answered, per object: one settings object is read by every call that names it. */
const built = new WeakMap<TsNode, boolean>();

/**
 * The settings object a read is a key of, where the object is one the source
 * writes and builds from the environment - a record some part of which reads
 * `process.env` or a key of settings parsed from it, or such settings
 * themselves - and the value under the key is not a variable (R212). What the
 * row about such a read names, so that it says which key of which object to
 * look at rather than only the text.
 */
export const settingsKeyOf = (expression: TsNode): SettingsKey | undefined => {
  // Down the keys to the first object a `const` holds: `settings` of
  // `settings.orders.topic`, or `config.settings` of a namespace import.
  const keys: string[] = [];
  let value = bare(expression);
  let initial: TsNode | undefined;
  for (let step = 0; step < MOST_STEPS; step += 1) {
    const read = keyRead(value);
    if (read === undefined) break;
    keys.unshift(read.key);
    value = bare(read.object);
    initial = constValue(value);
    if (initial !== undefined) break;
  }
  if (keys.length === 0 || initial === undefined) return undefined;
  const made = bare(initial);
  const settings = settingsOf(made, 0);
  const fromEnvironment = settings !== undefined || (Node.isObjectLiteralExpression(made) && builtFromEnvironment(made));
  if (!fromEnvironment) return undefined;
  // Only the key read straight off such settings can be one of their computed keys.
  const computed = keys.length === 1 && settings?.kind === 'environment' && settings.keyOf(keys[0] as string) === undefined ? settings.computed : undefined;
  return { object: value.getText(), key: keys.join('.'), ...(computed === undefined ? {} : { computed }) };
};

/**
 * What a key read off settings parsed from the environment is (R218), for a
 * reader that records the variables a body reads: the variable, where the
 * key is one - its own name, or the one a runtime environment gives it - with
 * the one value the code falls back to (`otherwise`), whether it falls back
 * at all (`goesOnWithout`), and why a default is not read (`defaultUnread`).
 * `variable` is undefined where the key is no variable of those settings,
 * and `computed` then says where some of their keys are worked out when the
 * code runs, so that the key may still be one.
 */
export interface SettingsKeyRead {
  readonly variable?: string;
  readonly otherwise?: TsNode;
  readonly goesOnWithout?: true;
  readonly defaultUnread?: string;
  readonly computed?: string;
}

/** What `settingsOf` answered for the value a `const` holds: a reader of every body asks once per name, not once per read. */
const settingsHeld = new WeakMap<TsNode, Settings | null>();

/** `settingsOf`, remembered per `const` where the value is a name of one. */
const heldSettingsOf = (value: TsNode): Settings | undefined => {
  const held = constValue(value);
  if (held === undefined) return settingsOf(value, 0);
  const known = settingsHeld.get(held);
  if (known !== undefined) return known ?? undefined;
  const answer = settingsOf(held, 1);
  settingsHeld.set(held, answer ?? null);
  return answer;
};

/**
 * The answer of {@link SettingsKeyRead} for `key` read off `object`, or
 * undefined where the object is not settings parsed from the environment -
 * `process.env` itself is left to the reader, which reads it already.
 */
export const settingsKeyReadOf = (object: TsNode, key: string): SettingsKeyRead | undefined => {
  const value = bare(object);
  if (isProcessEnv(value)) return undefined;
  const settings = heldSettingsOf(value);
  if (settings?.kind !== 'environment') return undefined;
  const read = settings.keyOf(key);
  if (read === undefined) return settings.computed === undefined ? {} : { computed: settings.computed };
  const { otherwise, defaultUnread } = readOf(read.variable, read.fallbacks, read.defaultUnread);
  return {
    variable: read.variable,
    ...(otherwise === undefined ? {} : { otherwise }),
    ...(read.fallbacks.length > 0 || defaultUnread !== undefined ? { goesOnWithout: true as const } : {}),
    ...(defaultUnread === undefined ? {} : { defaultUnread }),
  };
};
