import { fieldRead, fieldsRead } from './adapters/locator.js';
import { packageOfSpecifier } from './adapters/manifest.js';
import { Node, SyntaxKind, type CallExpression, type Node as TsNode, type PropertyDeclaration } from 'ts-morph';

/**
 * Which package and which class the source says a receiver is, when the checker
 * cannot say.
 *
 * A fresh clone has no `node_modules`, so a client constructed from a library is
 * `any` to the checker and no publishing call on it was read: the reader asks
 * the receiver's type which package declared it, and nothing answers. The two
 * facts it needs are written in the repository whether or not anything is
 * installed:
 *
 *     import { QueueClient } from '@acme/queue-client';
 *     const queue = new QueueClient({});
 *
 * The construction names the class and the import names the package. This
 * reads them, the way the data layer reads an annotated receiver and the entry
 * side reads an application's maker (R122, R142), and for the same reason: the
 * statement is there in every state of the repository.
 *
 * It is the checker's fallback and never its rival - asked only where the
 * checker resolved no type at all - and what it finds is what the author
 * wrote rather than what a compiler checked, which the caller records by
 * drawing what follows from it as `heuristic`.
 */
export interface StatedOrigin {
  readonly package: string;
  /**
   * The class the source names. Absent for a value a client of the package
   * handed back (`handedBy`): the package is the client's, and the class its
   * method answers with is written nowhere a reader can see without the
   * package (R206).
   */
  readonly typeName?: string;
  /** The call a stated client handed the value back from, where it was one (R206). */
  readonly handedBy?: HandedBy;
  /**
   * The class is the one a declaration's written type names - `socket:
   * Socket | null`, `queues: Record<Name, Queue>`, `value as Queue` - rather
   * than one constructed in place or handed back (R210). The author wrote
   * what the value is wherever it came from.
   */
  readonly declared?: true;
}

/**
 * A value a client handed back: `bus.consumer({ group })` on `new
 * StreamClient(...)`, `conn.createChannel()` on what `queues.connect(url)`
 * answered, or what a function of the package, called by its imported name,
 * answers (R206).
 */
export interface HandedBy {
  /** The call that handed the value back, the one nearest the value. */
  readonly call: CallExpression;
  /** The method or the function it calls. */
  readonly method: string;
}

/** How many bindings are followed back to the statement of a type. */
const MOST_STEPS = 6;

/** The expression a value's initialiser states its class with, when it constructs one. */
const constructedBy = (initializer: TsNode | undefined): TsNode | undefined => {
  if (initializer === undefined) return undefined;
  if (Node.isParenthesizedExpression(initializer)) return constructedBy(initializer.getExpression());
  if (Node.isAsExpression(initializer)) return initializer.getTypeNode();
  if (Node.isNewExpression(initializer)) return initializer.getExpression();
  if (Node.isBinaryExpression(initializer)) {
    const operator = initializer.getOperatorToken().getKind();
    if (operator === SyntaxKind.QuestionQuestionToken || operator === SyntaxKind.BarBarToken) {
      return constructedBy(initializer.getRight());
    }
  }
  return undefined;
};

/**
 * What a field declared with neither a type nor a value is given in its
 * class's constructor, where the constructor gives it one value and nothing
 * else in the class gives it another (P299): `private client;` beside
 * `this.client = new Sdk.Store()`.
 */
const constructorAssignment = (declaration: PropertyDeclaration): TsNode | undefined => {
  const owner = declaration.getParent();
  if (declaration.isStatic() || (!Node.isClassDeclaration(owner) && !Node.isClassExpression(owner))) return undefined;
  const name = declaration.getName();
  const values: TsNode[] = [];
  let elsewhere = false;
  owner.forEachDescendant((node) => {
    if (!Node.isBinaryExpression(node) || node.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return;
    const left = node.getLeft();
    if (!Node.isPropertyAccessExpression(left) || !Node.isThisExpression(left.getExpression()) || left.getName() !== name) return;
    if (node.getFirstAncestorByKind(SyntaxKind.Constructor)?.getParent() === owner) values.push(node.getRight());
    else elsewhere = true;
  });
  return values.length === 1 && !elsewhere ? values[0] : undefined;
};

/** `null` or `undefined` written as a member of a union. */
const isEmptyMember = (member: TsNode): boolean =>
  member.getKind() === SyntaxKind.UndefinedKeyword ||
  (Node.isLiteralTypeNode(member) && member.getLiteral().getKind() === SyntaxKind.NullKeyword);

/**
 * The type an annotation states, past the absence it allows: `Socket | null`,
 * `Socket | undefined` and `(Socket | null)` state a `Socket`, as a field
 * holding a client opened later is written (R210). A union of two classes
 * states neither, and is returned as written for `namesOf` to read nothing in.
 */
const presentType = (annotation: TsNode | undefined): TsNode | undefined => {
  if (annotation === undefined) return undefined;
  if (Node.isParenthesizedTypeNode(annotation)) return presentType(annotation.getTypeNode());
  if (!Node.isUnionTypeNode(annotation)) return annotation;
  const present = annotation.getTypeNodes().filter((member) => !isEmptyMember(member));
  return present.length === 1 ? presentType(present[0]) : annotation;
};

/** An annotation that says nothing of what is held: `any`, `unknown`. */
const saysNothing = (annotation: TsNode): boolean =>
  annotation.getKind() === SyntaxKind.AnyKeyword || annotation.getKind() === SyntaxKind.UnknownKeyword;

/** The annotation a declaration states its value's class with, where it says something (R210). */
const annotationOf = (declaration: { getTypeNode(): TsNode | undefined }): TsNode | undefined => {
  const annotation = presentType(declaration.getTypeNode());
  return annotation === undefined || saysNothing(annotation) ? undefined : annotation;
};

/**
 * Where a declaration states the class of what it holds: its annotation, or the
 * construction it was initialised with.
 */
const statedBy = (declaration: TsNode): TsNode | undefined => {
  if (Node.isPropertyDeclaration(declaration)) {
    return annotationOf(declaration) ?? constructedBy(declaration.getInitializer() ?? constructorAssignment(declaration));
  }
  if (Node.isVariableDeclaration(declaration)) {
    return annotationOf(declaration) ?? constructedBy(declaration.getInitializer());
  }
  if (Node.isParameterDeclaration(declaration) || Node.isPropertySignature(declaration)) {
    return annotationOf(declaration);
  }
  return undefined;
};

/** The written name of a class, as its last name and the binding it starts from. */
const namesOf = (statement: TsNode): { last: string; root: TsNode } | undefined => {
  const name = Node.isTypeReference(statement) ? statement.getTypeName() : statement;
  if (Node.isIdentifier(name)) return { last: name.getText(), root: name };
  if (Node.isPropertyAccessExpression(name)) {
    const root = namesOf(name.getExpression());
    return root === undefined ? undefined : { last: name.getName(), root: root.root };
  }
  if (Node.isQualifiedName(name)) {
    const root = namesOf(name.getLeft());
    return root === undefined ? undefined : { last: name.getRight().getText(), root: root.root };
  }
  return undefined;
};

/** The module a `require('…')` call names. */
const requiredModule = (node: TsNode | undefined): string | undefined => {
  if (node === undefined || !Node.isCallExpression(node)) return undefined;
  if (node.getExpression().getText() !== 'require') return undefined;
  const [specifier] = node.getArguments();
  return specifier !== undefined && Node.isStringLiteral(specifier) ? specifier.getLiteralValue() : undefined;
};

/**
 * The module a binding was imported from, and the name it has there.
 *
 * A named import is known in its module by the name before any `as`; a default
 * or a namespace import is the module itself, and the class is the last name
 * written after it, so `exported` is left to the caller.
 */
export const importOf = (binding: TsNode): { module: string; exported?: string } | undefined => {
  const declaration = binding.getSymbol()?.getDeclarations()[0];
  if (declaration === undefined) return undefined;
  if (Node.isImportSpecifier(declaration)) {
    return {
      module: declaration.getImportDeclaration().getModuleSpecifierValue(),
      exported: declaration.getName(),
    };
  }
  if (Node.isImportClause(declaration) || Node.isNamespaceImport(declaration)) {
    const statement = declaration.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
    return statement === undefined ? undefined : { module: statement.getModuleSpecifierValue() };
  }
  if (Node.isImportEqualsDeclaration(declaration)) {
    const reference = declaration.getModuleReference();
    return Node.isExternalModuleReference(reference)
      ? { module: reference.getExpressionOrThrow().getText().replace(/^['"]|['"]$/g, '') }
      : undefined;
  }
  if (Node.isVariableDeclaration(declaration)) {
    const module = requiredModule(declaration.getInitializer());
    return module === undefined ? undefined : { module };
  }
  if (Node.isBindingElement(declaration)) {
    const variable = declaration.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
    const module = requiredModule(variable?.getInitializer());
    return module === undefined
      ? undefined
      : { module, exported: declaration.getPropertyNameNode()?.getText() ?? declaration.getName() };
  }
  return undefined;
};

/** The containers whose element type is their last type argument, read as written. */
const KEYED_CONTAINERS: ReadonlySet<string> = new Set(['Record', 'Map', 'ReadonlyMap', 'Partial', 'Readonly']);
const LISTS: ReadonlySet<string> = new Set(['Array', 'ReadonlyArray']);

/**
 * The type a container's annotation says each of its entries is.
 *
 * `Record<QueueName, Queue>`, `Map<string, Queue>`, `Queue[]`, `{ [name:
 * string]: Queue }`: a registry of a library's clients keyed by what each one
 * is for. A `Partial` or a `Readonly` of one is the same registry.
 */
const entryOf = (statement: TsNode | undefined, depth = 0): TsNode | undefined => {
  if (statement === undefined || depth > 2) return undefined;
  if (Node.isArrayTypeNode(statement)) return statement.getElementTypeNode();
  if (Node.isTypeLiteral(statement)) {
    const [index] = statement.getIndexSignatures();
    return index?.getReturnTypeNode();
  }
  // `{ [name in QueueName]?: Queue }`: one entry per key of a union (P286).
  if (Node.isMappedTypeNode(statement)) return statement.getTypeNode();
  if (!Node.isTypeReference(statement)) return undefined;
  const name = statement.getTypeName().getText();
  const args = statement.getTypeArguments();
  if (name === 'Partial' || name === 'Readonly') return entryOf(args[0], depth + 1);
  if (KEYED_CONTAINERS.has(name)) return args.at(-1);
  if (LISTS.has(name)) return args[0];
  return undefined;
};

/** The declaration a name or `this.name` stands for, past an import. */
const declaredAs = (node: TsNode): TsNode | undefined => {
  const symbol = node.getSymbol();
  return (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
};

/**
 * A registry and the key a value is looked up in it by: `this.queues[name]`
 * or `this.queues.get(name)`.
 */
export const registryOf = (receiver: TsNode): { registry: TsNode; key: TsNode } | undefined => {
  if (Node.isElementAccessExpression(receiver)) {
    const key = receiver.getArgumentExpression();
    return key === undefined ? undefined : { registry: receiver.getExpression(), key };
  }
  if (!Node.isCallExpression(receiver)) return undefined;
  const callee = receiver.getExpression();
  const [key, ...rest] = receiver.getArguments();
  if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'get' || key === undefined || rest.length > 0) return undefined;
  return { registry: callee.getExpression(), key };
};

/** The entry of a registry a receiver is, as the registry's annotation states it. */
const registryEntryOf = (receiver: TsNode): TsNode | undefined => {
  const registry = registryOf(receiver)?.registry;
  if (registry === undefined) return undefined;
  if (!Node.isIdentifier(registry) && !Node.isPropertyAccessExpression(registry)) return undefined;
  const declaration = declaredAs(registry);
  if (declaration === undefined) return undefined;
  if (!Node.isVariableDeclaration(declaration) && !Node.isPropertyDeclaration(declaration) && !Node.isParameterDeclaration(declaration)) {
    return undefined;
  }
  const annotation = declaration.getTypeNode();
  if (annotation !== undefined) return entryOf(annotation);
  // `new Map<string, Queue>()`, or a value asserted to be one, says the same
  // with no annotation.
  const initial = declaration.getInitializer();
  if (initial !== undefined && Node.isAsExpression(initial)) return entryOf(initial.getTypeNode());
  if (initial === undefined || !Node.isNewExpression(initial)) return undefined;
  const name = initial.getExpression().getText();
  const args = initial.getTypeArguments();
  return KEYED_CONTAINERS.has(name) ? args.at(-1) : LISTS.has(name) ? args[0] : undefined;
};

/** The node that states a receiver's class: its construction, or what declared it. */
const statementOf = (receiver: TsNode): TsNode | undefined => {
  let current = receiver;
  for (let step = 0; step < MOST_STEPS; step += 1) {
    if (Node.isParenthesizedExpression(current) || Node.isNonNullExpression(current)) {
      current = current.getExpression();
      continue;
    }
    if (Node.isNewExpression(current)) return current.getExpression();
    // An entry of a registry of clients is the class the registry says it
    // holds: `this.queues[name].add(…)` on `queues: Record<QueueName, Queue>`
    // is a call on a `Queue` whether or not the package is installed (P267).
    // A field read by a key, `Registry[KEY]` or `this['queue']`, is the field (P328).
    const keyed = Node.isElementAccessExpression(current) ? fieldRead(current) : undefined;
    if (keyed !== undefined) return statedBy(keyed);
    if (Node.isElementAccessExpression(current) || Node.isCallExpression(current)) return registryEntryOf(current);
    if (!Node.isIdentifier(current) && !Node.isPropertyAccessExpression(current)) return undefined;
    // A client constructed in one module of the repository and imported into
    // another is declared where it was constructed, and that module is the
    // repository's own, so the checker follows the import with nothing installed.
    const symbol = current.getSymbol();
    // A field read through what stands for its class under `any`, `R.queue`, is the field (P328).
    const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0] ?? (Node.isPropertyAccessExpression(current) ? fieldRead(current) : undefined);
    return declaration === undefined ? undefined : statedBy(declaration);
  }
  return undefined;
};

export const statedOrigin = (receiver: TsNode): StatedOrigin | undefined => originAt(receiver, 0);

/** How many calls are followed back to the client or the package that handed a value back (R206). */
const MOST_HANDS = 4;

const originAt = (receiver: TsNode, hands: number): StatedOrigin | undefined => {
  const statement = statementOf(receiver);
  if (statement !== undefined) {
    const origin = originOf(statement);
    // A written type, not a construction: what any value it holds is (R210).
    return origin !== undefined && Node.isTypeNode(statement) ? { ...origin, declared: true } : origin;
  }
  // A read that may be the field of either of several classes, each declaring
  // its own, states the class every one of those fields states (P332).
  let read = receiver;
  while (Node.isParenthesizedExpression(read) || Node.isNonNullExpression(read)) read = read.getExpression();
  const fields = fieldsRead(read);
  if (fields.length >= 2) {
    const origins = fields.map((field) => {
      const stated = statedBy(field);
      return stated === undefined ? undefined : originOf(stated);
    });
    const [first] = origins;
    return first !== undefined && origins.every((each) => each?.package === first.package && each.typeName === first.typeName) ? first : undefined;
  }
  if (hands >= MOST_HANDS) return undefined;
  return openedByValues(receiver) ?? handedBack(receiver, hands);
};

/**
 * What a field declared with neither a type nor a value is given in its
 * class, where one place gives it a value and the others, if any, only clear
 * it: `this.consumer = this.bus.consumer(...)` in a `start` method beside
 * `this.consumer = undefined` in `stop` (R206).
 */
const soleAssignment = (declaration: PropertyDeclaration): TsNode | undefined => {
  const owner = declaration.getParent();
  if (!Node.isClassDeclaration(owner) && !Node.isClassExpression(owner)) return undefined;
  const name = declaration.getName();
  const className = owner.getName();
  const values: TsNode[] = [];
  owner.forEachDescendant((node) => {
    if (!Node.isBinaryExpression(node) || node.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return;
    const left = node.getLeft();
    if (!Node.isPropertyAccessExpression(left) || left.getName() !== name) return;
    const object = left.getExpression();
    const own = declaration.isStatic()
      ? Node.isIdentifier(object) && className !== undefined && object.getText() === className
      : Node.isThisExpression(object);
    if (!own) return;
    const right = node.getRight();
    if (right.getKind() === SyntaxKind.NullKeyword || (Node.isIdentifier(right) && right.getText() === 'undefined')) return;
    values.push(right);
  });
  return values.length === 1 ? values[0] : undefined;
};

/** A value given, where it is one: `null` and `undefined` clear a name rather than give it one. */
const givenValue = (value: TsNode | undefined): TsNode | undefined =>
  value === undefined || value.getKind() === SyntaxKind.NullKeyword || (Node.isIdentifier(value) && value.getText() === 'undefined')
    ? undefined
    : value;

/**
 * Every value a field of a class or a `let` is given, where neither is
 * annotated with anything that says what it holds: its initialiser and each
 * assignment to it, the class's own for a field and the module's for a
 * variable, past those only clearing it (R210). Undefined for anything else.
 */
const valuesGiven = (declaration: TsNode): TsNode[] | undefined => {
  const values: TsNode[] = [];
  const add = (value: TsNode | undefined): void => {
    const given = givenValue(value);
    if (given !== undefined) values.push(given);
  };
  if (Node.isPropertyDeclaration(declaration)) {
    const owner = declaration.getParent();
    if (annotationOf(declaration) !== undefined || (!Node.isClassDeclaration(owner) && !Node.isClassExpression(owner))) return undefined;
    const name = declaration.getName();
    const className = owner.getName();
    add(declaration.getInitializer());
    owner.forEachDescendant((node) => {
      if (!Node.isBinaryExpression(node) || node.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return;
      const left = node.getLeft();
      if (!Node.isPropertyAccessExpression(left) || left.getName() !== name) return;
      const object = left.getExpression();
      const own = declaration.isStatic()
        ? Node.isIdentifier(object) && className !== undefined && object.getText() === className
        : Node.isThisExpression(object);
      if (own) add(node.getRight());
    });
    return values;
  }
  if (Node.isVariableDeclaration(declaration)) {
    if (declaration.getVariableStatement()?.getDeclarationKind() !== 'let' || annotationOf(declaration) !== undefined) return undefined;
    const nameNode = declaration.getNameNode();
    if (!Node.isIdentifier(nameNode)) return undefined;
    const symbol = nameNode.getSymbol();
    add(declaration.getInitializer());
    declaration.getSourceFile().forEachDescendant((node) => {
      if (!Node.isBinaryExpression(node) || node.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return;
      const left = node.getLeft();
      if (Node.isIdentifier(left) && symbol !== undefined && left.getSymbol() === symbol) add(node.getRight());
    });
    return values;
  }
  return undefined;
};

/**
 * The package every value a field or a `let` is given is opened by, where
 * each is a call of a function imported from it by name and it is not
 * installed (R210): `this.socket = io(`${base}/live`)` in `connect` and again
 * in `reconnect`, beside `this.socket = null` in `close`, is a value of the
 * package `io` is imported from, whichever of them ran last. A value of any
 * other kind - a client's method, a construction, a parameter - leaves the
 * name unknown, as a name that may hold another value is (R206).
 */
const openedByValues = (receiver: TsNode): StatedOrigin | undefined => {
  let read = receiver;
  while (Node.isParenthesizedExpression(read) || Node.isNonNullExpression(read)) read = read.getExpression();
  if (!Node.isIdentifier(read) && !Node.isPropertyAccessExpression(read)) return undefined;
  const symbol = read.getSymbol();
  const declaration =
    (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0] ?? (Node.isPropertyAccessExpression(read) ? fieldRead(read) : undefined);
  if (declaration === undefined || declaration.getSourceFile().isDeclarationFile()) return undefined;
  const values = valuesGiven(declaration);
  // A field given one value is the one `makerOf` follows; a `let` it does not.
  if (values === undefined || values.length === 0 || (values.length === 1 && Node.isPropertyDeclaration(declaration))) return undefined;
  const opened = values.map(openingCall);
  const [first] = opened;
  if (first === undefined || !opened.every((each) => each !== undefined && each.package === first.package)) return undefined;
  return { package: first.package, handedBy: { call: first.call, method: first.method } };
};

/** A call of a function imported by name from a package that is not installed: `io(url)`, `kit.connect(url)`. */
const openingCall = (value: TsNode): { readonly package: string; readonly call: CallExpression; readonly method: string } | undefined => {
  let at = value;
  while (Node.isParenthesizedExpression(at) || Node.isNonNullExpression(at) || Node.isAwaitExpression(at)) at = at.getExpression();
  if (!Node.isCallExpression(at)) return undefined;
  const callee = at.getExpression();
  if (Node.isIdentifier(callee)) {
    const pkg = importedPackage(callee);
    return pkg === undefined ? undefined : { package: pkg, call: at, method: importOf(callee)?.exported ?? callee.getText() };
  }
  if (Node.isPropertyAccessExpression(callee) && Node.isIdentifier(callee.getExpression())) {
    const space = callee.getExpression();
    const imported = importOf(space);
    if (imported === undefined || imported.exported !== undefined) return undefined;
    const pkg = importedPackage(space);
    return pkg === undefined ? undefined : { package: pkg, call: at, method: callee.getName() };
  }
  return undefined;
};

/**
 * The call that made a value, followed through the names it was kept under:
 * a `const`, or a field one place gives a value (R206). A name that may be
 * given another value, a parameter, or anything else stops it.
 */
const makerOf = (value: TsNode): CallExpression | undefined => {
  let current = value;
  for (let step = 0; step < MOST_STEPS; step += 1) {
    if (Node.isParenthesizedExpression(current) || Node.isNonNullExpression(current) || Node.isAwaitExpression(current)) {
      current = current.getExpression();
      continue;
    }
    if (Node.isCallExpression(current)) return current;
    if (!Node.isIdentifier(current) && !Node.isPropertyAccessExpression(current)) return undefined;
    const symbol = current.getSymbol();
    const declaration =
      (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0] ?? (Node.isPropertyAccessExpression(current) ? fieldRead(current) : undefined);
    if (declaration === undefined || declaration.getSourceFile().isDeclarationFile()) return undefined;
    let next: TsNode | undefined;
    if (Node.isVariableDeclaration(declaration)) {
      const constant = declaration.getVariableStatement()?.getDeclarationKind() === 'const';
      next = constant && annotationOf(declaration) === undefined ? declaration.getInitializer() : undefined;
    } else if (Node.isPropertyDeclaration(declaration) && annotationOf(declaration) === undefined) {
      next = givenValue(declaration.getInitializer()) ?? soleAssignment(declaration);
    }
    if (next === undefined) return undefined;
    current = next;
  }
  return undefined;
};

/** The function of the repository a call calls, where it is one. */
const functionCalled = (callee: TsNode): TsNode | undefined => {
  const symbol = callee.getSymbol();
  const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
  if (declaration === undefined || declaration.getSourceFile().isDeclarationFile()) return undefined;
  if (Node.isFunctionDeclaration(declaration) || Node.isMethodDeclaration(declaration)) return declaration;
  if (Node.isVariableDeclaration(declaration) || Node.isPropertyDeclaration(declaration)) {
    const value = declaration.getInitializer();
    if (value !== undefined && (Node.isArrowFunction(value) || Node.isFunctionExpression(value))) return value;
  }
  return undefined;
};

/** What a function returns: its expression body, or every `return` of its own, none of them bare. */
const returnsOf = (fn: TsNode): TsNode[] | undefined => {
  if (Node.isArrowFunction(fn)) {
    const body = fn.getBody();
    if (!Node.isBlock(body)) return [body];
  }
  if (!Node.isFunctionDeclaration(fn) && !Node.isMethodDeclaration(fn) && !Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) {
    return undefined;
  }
  const body = fn.getBody();
  if (body === undefined) return undefined;
  const values: TsNode[] = [];
  let bare = false;
  body.forEachDescendant((node, traversal) => {
    if (Node.isFunctionLikeDeclaration(node) || Node.isClassDeclaration(node) || Node.isClassExpression(node)) {
      traversal.skip();
      return;
    }
    if (!Node.isReturnStatement(node)) return;
    const value = node.getExpression();
    if (value === undefined) bare = true;
    else values.push(value);
  });
  return bare || values.length === 0 ? undefined : values;
};

/** The package a binding was imported from, where the import resolves to nothing: the package is not installed. */
const importedPackage = (binding: TsNode): string | undefined => {
  const module = requiredModule(binding);
  if (module !== undefined) return packageOfSpecifier(module);
  if (!Node.isIdentifier(binding)) return undefined;
  const symbol = binding.getSymbol();
  if ((symbol?.getAliasedSymbol()?.getDeclarations().length ?? 0) > 0) return undefined;
  const imported = importOf(binding);
  return imported === undefined ? undefined : packageOfSpecifier(imported.module);
};

/**
 * The origin of a value a stated client handed back (R206).
 *
 * A clone with nothing installed reads `new StreamClient(...)` as a client of
 * `@acme/stream` from the import beside it, and read `bus.consumer({ group })`
 * as nothing at all, so the consumer's `subscribe` and `run` matched no
 * description. What a client's method answers with is stated as coming from
 * the same package, with no class: a description matching a receiver by its
 * package and its method reads it, and one that needs the exact class does
 * not. Followed through `const`s, fields, `await`, a function of the
 * repository's own (every `return` agreeing on the package) and a function of
 * the package called by its imported name, `queues.connect(url)`, for at most
 * `MOST_HANDS` calls; anything else stays unknown.
 */
const handedBack = (receiver: TsNode, hands: number): StatedOrigin | undefined => {
  const call = makerOf(receiver);
  if (call === undefined) return undefined;
  const callee = call.getExpression();
  const fn = functionCalled(callee);
  if (fn !== undefined) {
    const returned = (returnsOf(fn) ?? []).map((value) => originAt(value, hands + 1));
    const [first] = returned;
    if (first === undefined || !returned.every((each) => each !== undefined && each.package === first.package)) return undefined;
    if (returned.every((each) => each?.typeName === first.typeName)) return first;
    return { package: first.package, ...(first.handedBy === undefined ? {} : { handedBy: first.handedBy }) };
  }
  if (Node.isPropertyAccessExpression(callee)) {
    const client = callee.getExpression();
    const pkg = originAt(client, hands + 1)?.package ?? importedPackage(client);
    return pkg === undefined ? undefined : { package: pkg, handedBy: { call, method: callee.getName() } };
  }
  if (Node.isIdentifier(callee)) {
    const pkg = importedPackage(callee);
    return pkg === undefined ? undefined : { package: pkg, handedBy: { call, method: importOf(callee)?.exported ?? callee.getText() } };
  }
  return undefined;
};

/** The class a statement names, as the package it is imported from exports it. */
const originOf = (statement: TsNode): StatedOrigin | undefined => {
  const names = namesOf(statement);
  if (names === undefined) return undefined;
  const imported = importOf(names.root);
  if (imported === undefined) return undefined;
  const pkg = packageOfSpecifier(imported.module);
  if (pkg === undefined) return undefined;
  // `import { QueueClient as Queue }` constructs `new Queue()`: the class is the
  // one the package exports, and that is the name it is described by. Written
  // after a namespace - `new kit.Queue()` - the last name is the class.
  const written = names.last === names.root.getText();
  return { package: pkg, typeName: written ? (imported.exported ?? names.last) : names.last };
};
