import type { CallExpression, ClassDeclaration, Project, SourceFile } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { calledFunction, decoratorModule, decoratorName, getDecorator, isWithinDir, normalizeFilePath, startLineOf, whyNoClass, type SharedWayInJudge, type SharedWayInPlacement } from '@flowatlas/core';
import { factoryCallsIn, REACH_FACTORIES } from './applications.js';
import { NEST_COMMON } from './index-classes.js';
import { resolveClassExpression } from './util/resolve-class.js';

/**
 * Which ways in written in shared code an application of this service runs
 * (R190).
 *
 * A workspace whose applications share libraries through tsconfig `paths`
 * reads each library into every application that imports it (R180), and that
 * is right for what the library *does*: its functions are called from each
 * of them, and a call chain has to cross into it. It is wrong for the ways in
 * it declares. A consumer class in `libs/` runs where an application's module
 * tree registers its provider - a worker - and nowhere else, however many
 * applications compile the file; drawn in every one of them, a subscription had
 * five handlers and every row about it said so five times.
 *
 * So the question is asked the way the framework answers it: the root module
 * of each application the service creates (`NestFactory.create`,
 * `createMicroservice`, `createApplicationContext`), followed through
 * `imports`, and what each module tree lists under `providers` and
 * `controllers` is registered. A configured module, `X.register({ ... })`, is
 * read through the method that configures it, with its parameters bound to
 * what the call hands it: a condition those decide picks its branch, and one
 * nothing decides takes both, because a branch that may be taken may register
 * the class. A class that a registered one extends is registered with it, so
 * a handler declared on a base class is placed where its subclass is.
 *
 * Only what this reading can prove is acted on. A way in on a class nothing
 * registers is dropped only when every tree was read whole; where a root or a
 * part of a tree could not be read, or the service loads modules lazily
 * (`LazyModuleLoader`) and so has trees no reading sees, it stays, as it did before, and the graph
 * says once per service why. A way in that is not on a class the container
 * makes - a function, a static method, a file a router serves by its path - is
 * not judged at all: no import graph proves a file-system route is not served.
 * A publish is the other half of the same question and is judged the same
 * way, by the class whose instance makes it: a non-static member of a class
 * the framework's own decorator hands to the container (`@Injectable`,
 * `@Controller`...) or some module of the project lists, so that a publisher only the worker registers is not
 * drawn in an application whose listener for it was rightly left out.
 * And none of this is asked of a service that creates no Nest application in
 * its own files, nor of code inside the service's own directory.
 */

/** How far names, calls and configured modules are followed before a part is said unread. */
const MOST_STEPS = 12;

/** What a parameter of a configuring method or a function was handed, with the bindings that value is read in. */
interface Bound {
  readonly node: Node;
  readonly env: Env;
}

/** Parameters bound to what a call handed them. */
type Env = ReadonlyMap<Node, Bound>;

const EMPTY: Env = new Map();

/** Looks through what a value is written behind: parentheses, `as`, `satisfies`, `!`. */
const unwrap = (node: Node): Node => {
  let current = node;
  for (let depth = 0; depth < 8; depth += 1) {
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

/** Whether a declaration sits in an installed package's code or a declaration file. */
const isInstalled = (node: Node): boolean => {
  const file = node.getSourceFile();
  return file.isInNodeModules() || file.isDeclarationFile();
};

/**
 * Whether a name stands for a class of an installed package, or of one whose
 * import is written and which is not installed (P264): either way nothing of
 * this repository is registered through it.
 */
const isPackageClass = (node: Node): boolean => {
  if (resolveClassExpression(node).kind === 'external') return true;
  return (Node.isIdentifier(node) || Node.isPropertyAccessExpression(node)) && whyNoClass(node).cause === 'module-not-installed';
};

/** A module class reached, and the configuring call it was reached through, where it was. */
interface Occurrence {
  readonly declaration: ClassDeclaration;
  readonly call?: { readonly call: CallExpression; readonly env: Env };
}

/** What the trees of a service register, and the first place a part of one was not read. */
export interface ModuleReach {
  readonly registered: ReadonlySet<ClassDeclaration>;
  readonly unread: readonly Node[];
}

/** Which list of a module a value was found in, which decides what a class in it is. */
type ListName = 'imports' | 'providers' | 'controllers';

const LISTS: readonly ListName[] = ['imports', 'providers', 'controllers'];

/**
 * A fingerprint of what parameters are bound to, so that one configured call
 * read under two different bindings is read twice and under the same once.
 * `undefined` past the depth a chain of bindings is followed to.
 */
const fingerprintOf = (env: Env, depth = 0): string | undefined => {
  if (env.size === 0) return '';
  if (depth > 4) return undefined;
  const parts: string[] = [];
  for (const [parameter, bound] of env) {
    const inner = fingerprintOf(bound.env, depth + 1);
    if (inner === undefined) return undefined;
    parts.push(`${parameter.getStart()}=${bound.node.getSourceFile().getFilePath()}:${bound.node.getStart()}(${inner})`);
  }
  return parts.join(',');
};

/**
 * What a name is declared as, through an import's alias; for the name of a
 * shorthand property, `{ controllers }`, the value it is written with rather
 * than the property it makes.
 */
const declarationsOf = (identifier: Node): Node[] => {
  const parent = identifier.getParent();
  const symbol = parent !== undefined && Node.isShorthandPropertyAssignment(parent) ? parent.getValueSymbol() : identifier.getSymbol();
  const target = symbol?.getAliasedSymbol() ?? symbol;
  return target?.getDeclarations() ?? [];
};

/** The class a static method or a `this` in one belongs to. */
const enclosingClass = (node: Node): ClassDeclaration | undefined => node.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);

/**
 * Reads the module trees of the given roots. Each root is a value handed to a
 * factory call, read as an entry of `imports:` is.
 */
export const readModuleReach = (roots: readonly Node[]): ModuleReach => {
  const registered = new Set<ClassDeclaration>();
  const unread: Node[] = [];
  const queue: Occurrence[] = [];
  const seen = new Set<string>();
  const declarationKeys = new Map<ClassDeclaration, number>();
  const keyOf = (declaration: ClassDeclaration): number => {
    let key = declarationKeys.get(declaration);
    if (key === undefined) {
      key = declarationKeys.size;
      declarationKeys.set(declaration, key);
    }
    return key;
  };
  const enqueue = (occurrence: Occurrence, at: Node): void => {
    const fingerprint = occurrence.call === undefined ? '' : fingerprintOf(occurrence.call.env);
    if (fingerprint === undefined) {
      unread.push(at);
      return;
    }
    const key = `${keyOf(occurrence.declaration)}|${occurrence.call === undefined ? 'static' : `${occurrence.call.call.getStart()}|${occurrence.call.call.getSourceFile().getFilePath()}|${fingerprint}`}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(occurrence);
  };

  /** What a name stands for: a parameter's binding, a `const`'s value, a default export's. */
  const valueOfSymbolDeclarations = (declarations: readonly Node[], env: Env): Bound | undefined => {
    for (const declaration of declarations) {
      if (isInstalled(declaration)) return undefined;
      if (Node.isParameterDeclaration(declaration)) return env.get(declaration);
      if (Node.isBindingElement(declaration)) {
        // `register({ role })`: the property of what the parameter was handed.
        const pattern = declaration.getParent();
        const parameter = pattern.getParent();
        if (!Node.isObjectBindingPattern(pattern) || !Node.isParameterDeclaration(parameter)) return undefined;
        const bound = env.get(parameter);
        const object = bound === undefined ? undefined : objectOf(bound, 0);
        const name = declaration.getPropertyNameNode()?.getText() ?? declaration.getName();
        return object === undefined ? undefined : propertyOf(object, name, 0);
      }
      if (Node.isVariableDeclaration(declaration)) {
        const initializer = declaration.getInitializer();
        return initializer === undefined ? undefined : { node: initializer, env };
      }
      if (Node.isExportAssignment(declaration)) return { node: declaration.getExpression(), env: EMPTY };
    }
    return undefined;
  };

  const valueOf = (identifier: Node, env: Env): Bound | undefined => {
    if (!Node.isIdentifier(identifier)) return undefined;
    const declarations = declarationsOf(identifier);
    return declarations.length === 0 ? undefined : valueOfSymbolDeclarations(declarations, env);
  };

  /** The object literal a value is, through names. */
  const objectOf = (bound: Bound, depth: number): Bound | undefined => {
    if (depth > MOST_STEPS) return undefined;
    const node = unwrap(bound.node);
    if (Node.isObjectLiteralExpression(node)) return { node, env: bound.env };
    if (Node.isIdentifier(node)) {
      const value = valueOf(node, bound.env);
      return value === undefined ? undefined : objectOf(value, depth + 1);
    }
    return undefined;
  };

  /** One property of an object literal, as written or by a shorthand; `undefined` where it is not there or not read. */
  const propertyOf = (object: Bound, name: string, depth: number): Bound | undefined => {
    if (depth > MOST_STEPS || !Node.isObjectLiteralExpression(object.node)) return undefined;
    const property = object.node.getProperty(name);
    if (property !== undefined && Node.isPropertyAssignment(property)) {
      const initializer = property.getInitializer();
      return initializer === undefined ? undefined : { node: initializer, env: object.env };
    }
    // The name itself, so that a list it names is read with what is pushed onto it.
    if (property !== undefined && Node.isShorthandPropertyAssignment(property)) return { node: property.getNameNode(), env: object.env };
    return undefined;
  };

  /** A value the files and the bindings settle: a literal, a name of one, and the operators a condition is made of. */
  const scalarOf = (bound: Bound, depth: number): { value: unknown } | undefined => {
    if (depth > MOST_STEPS * 2) return undefined;
    const node = unwrap(bound.node);
    if (Node.isTrueLiteral(node)) return { value: true };
    if (Node.isFalseLiteral(node)) return { value: false };
    if (Node.isNullLiteral(node)) return { value: null };
    if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) return { value: node.getLiteralValue() };
    if (Node.isNumericLiteral(node)) return { value: node.getLiteralValue() };
    if (Node.isIdentifier(node)) {
      if (node.getText() === 'undefined') return { value: undefined };
      const value = valueOf(node, bound.env);
      // A parameter the call did not hand anything is `undefined`.
      if (value === undefined) {
        const [declaration] = declarationsOf(node);
        if (declaration !== undefined && Node.isParameterDeclaration(declaration) && !declaration.hasInitializer() && bound.env.size > 0 && enclosingCallHasNoArgumentFor(declaration, bound.env)) {
          return { value: undefined };
        }
        return undefined;
      }
      return scalarOf(value, depth + 1);
    }
    if (Node.isPropertyAccessExpression(node)) {
      const object = objectOf({ node: node.getExpression(), env: bound.env }, depth + 1);
      if (object === undefined) return undefined;
      const property = propertyOf(object, node.getName(), depth + 1);
      if (property !== undefined) return scalarOf(property, depth + 1);
      // A property an object literal without spreads does not have is `undefined`.
      const literal = object.node;
      return Node.isObjectLiteralExpression(literal) && !literal.getProperties().some((each) => Node.isSpreadAssignment(each))
        ? { value: undefined }
        : undefined;
    }
    if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.ExclamationToken) {
      const operand = scalarOf({ node: node.getOperand(), env: bound.env }, depth + 1);
      return operand === undefined ? undefined : { value: !operand.value };
    }
    if (Node.isBinaryExpression(node)) {
      const operator = node.getOperatorToken().getKind();
      const left = scalarOf({ node: node.getLeft(), env: bound.env }, depth + 1);
      if (operator === SyntaxKind.AmpersandAmpersandToken && left !== undefined && !left.value) return left;
      if (operator === SyntaxKind.BarBarToken && left !== undefined && Boolean(left.value)) return left;
      if (operator === SyntaxKind.QuestionQuestionToken && left !== undefined && left.value !== null && left.value !== undefined) return left;
      const right = scalarOf({ node: node.getRight(), env: bound.env }, depth + 1);
      if (left === undefined || right === undefined) return undefined;
      switch (operator) {
        case SyntaxKind.AmpersandAmpersandToken:
        case SyntaxKind.BarBarToken:
        case SyntaxKind.QuestionQuestionToken:
          return right;
        case SyntaxKind.EqualsEqualsEqualsToken:
          return { value: left.value === right.value };
        case SyntaxKind.ExclamationEqualsEqualsToken:
          return { value: left.value !== right.value };
        case SyntaxKind.EqualsEqualsToken:
          // eslint-disable-next-line eqeqeq
          return { value: left.value == right.value };
        case SyntaxKind.ExclamationEqualsToken:
          // eslint-disable-next-line eqeqeq
          return { value: left.value != right.value };
        default:
          return undefined;
      }
    }
    return undefined;
  };

  /** Whether a call that bound parameters in `env` handed nothing for this one (an optional parameter left out). */
  const enclosingCallHasNoArgumentFor = (parameter: Node, env: Env): boolean => {
    const owner = parameter.getParent();
    if (owner === undefined || !('getParameters' in owner)) return false;
    // A sibling parameter bound and this one not means the call stopped short of it.
    const siblings = (owner as unknown as { getParameters(): Node[] }).getParameters();
    return siblings.some((sibling) => env.has(sibling));
  };

  /** Binds a function's parameters to a call's arguments. */
  const bind = (fn: Node, call: CallExpression, env: Env): Env => {
    const bound = new Map<Node, Bound>();
    const parameters = 'getParameters' in fn ? (fn as unknown as { getParameters(): Node[] }).getParameters() : [];
    const args = call.getArguments();
    parameters.forEach((parameter, index) => {
      const arg = args[index];
      if (arg !== undefined && !Node.isSpreadElement(arg)) bound.set(parameter, { node: arg, env });
      else if (Node.isParameterDeclaration(parameter)) {
        const initializer = parameter.getInitializer();
        if (initializer !== undefined) bound.set(parameter, { node: initializer, env: EMPTY });
      }
    });
    return bound;
  };

  /** The values a function answers with: each `return` of its own, or its expression body. */
  const answersOf = (fn: Node): Node[] => {
    if (!('getBody' in fn)) return [];
    const body = (fn as unknown as { getBody(): Node | undefined }).getBody();
    if (body === undefined) return [];
    if (!Node.isBlock(body)) return [body];
    const answers: Node[] = [];
    body.forEachDescendant((node, traversal) => {
      if (Node.isFunctionLikeDeclaration(node) || Node.isClassDeclaration(node) || Node.isArrowFunction(node) || Node.isFunctionExpression(node)) {
        traversal.skip();
        return;
      }
      if (Node.isReturnStatement(node)) {
        const answer = node.getExpression();
        if (answer !== undefined) answers.push(answer);
      }
    });
    return answers;
  };

  /** A function of this repository a callee names, with what it answers under the call's bindings; `undefined` where it is none. */
  const answersOfCall = (call: CallExpression, env: Env): Bound[] | undefined => {
    const fn = calledFunction(call.getExpression());
    if (fn === undefined || isInstalled(fn)) return undefined;
    const inner = bind(fn, call, env);
    return answersOf(fn).map((node) => ({ node, env: inner }));
  };

  /**
   * What a local array is given after it is declared: `providers.push(A, B)`
   * anywhere in the function that declares it, whatever branch it is in.
   */
  const pushedInto = (declaration: Node, env: Env): Bound[] => {
    if (!Node.isVariableDeclaration(declaration)) return [];
    const scope = declaration.getFirstAncestor(
      (node) => Node.isFunctionDeclaration(node) || Node.isMethodDeclaration(node) || Node.isArrowFunction(node) || Node.isFunctionExpression(node),
    );
    if (scope === undefined) return [];
    const name = declaration.getName();
    const pushed: Bound[] = [];
    scope.forEachDescendant((node) => {
      if (!Node.isCallExpression(node)) return;
      const callee = node.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || !['push', 'unshift'].includes(callee.getName())) return;
      const receiver = callee.getExpression();
      if (!Node.isIdentifier(receiver) || receiver.getText() !== name) return;
      const declared = receiver.getSymbol()?.getDeclarations()[0];
      if (declared !== declaration) return;
      for (const arg of node.getArguments()) pushed.push({ node: arg, env });
    });
    return pushed;
  };

  /** The entries a list holds, through spreads, names, decided conditions and functions of this repository. */
  const entriesOf = (bound: Bound, depth: number, out: Bound[]): void => {
    if (depth > MOST_STEPS) {
      unread.push(bound.node);
      return;
    }
    const node = unwrap(bound.node);
    if (Node.isArrayLiteralExpression(node)) {
      for (const element of node.getElements()) {
        if (Node.isOmittedExpression(element)) continue;
        if (Node.isSpreadElement(element)) entriesOf({ node: element.getExpression(), env: bound.env }, depth + 1, out);
        else out.push({ node: element, env: bound.env });
      }
      return;
    }
    if (Node.isConditionalExpression(node)) {
      const decided = scalarOf({ node: node.getCondition(), env: bound.env }, depth + 1);
      if (decided === undefined || decided.value) entriesOf({ node: node.getWhenTrue(), env: bound.env }, depth + 1, out);
      if (decided === undefined || !decided.value) entriesOf({ node: node.getWhenFalse(), env: bound.env }, depth + 1, out);
      return;
    }
    if (Node.isBinaryExpression(node) && [SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken].includes(node.getOperatorToken().getKind())) {
      // `enabled && [A]`, `extra ?? []`: what is a list on either side.
      const operator = node.getOperatorToken().getKind();
      const left = scalarOf({ node: node.getLeft(), env: bound.env }, depth + 1);
      if (operator === SyntaxKind.AmpersandAmpersandToken) {
        if (left === undefined || left.value) entriesOf({ node: node.getRight(), env: bound.env }, depth + 1, out);
        return;
      }
      entriesOf({ node: node.getLeft(), env: bound.env }, depth + 1, out);
      entriesOf({ node: node.getRight(), env: bound.env }, depth + 1, out);
      return;
    }
    if (Node.isIdentifier(node)) {
      if (node.getText() === 'undefined') return;
      const [declaration] = declarationsOf(node);
      const value = valueOf(node, bound.env);
      if (value === undefined) {
        unread.push(node);
        return;
      }
      entriesOf(value, depth + 1, out);
      if (declaration !== undefined) for (const pushed of pushedInto(declaration, bound.env)) {
        const pushedNode = unwrap(pushed.node);
        if (Node.isSpreadElement(pushedNode)) entriesOf({ node: pushedNode.getExpression(), env: pushed.env }, depth + 1, out);
        else out.push(pushed);
      }
      return;
    }
    if (Node.isPropertyAccessExpression(node)) {
      const object = objectOf({ node: node.getExpression(), env: bound.env }, depth + 1);
      const property = object === undefined ? undefined : propertyOf(object, node.getName(), depth + 1);
      if (property === undefined) unread.push(node);
      else entriesOf(property, depth + 1, out);
      return;
    }
    if (Node.isCallExpression(node)) {
      const answers = answersOfCall(node, bound.env);
      if (answers === undefined) unread.push(node);
      else for (const answer of answers) entriesOf(answer, depth + 1, out);
      return;
    }
    unread.push(node);
  };

  /** Reads `imports`, `providers` and `controllers` of a module's metadata, as written or as a configuring method returns it. */
  const readMetadata = (bound: Bound, depth: number): void => {
    const object = objectOf(bound, depth);
    if (object === undefined || !Node.isObjectLiteralExpression(object.node)) {
      unread.push(bound.node);
      return;
    }
    for (const property of object.node.getProperties()) {
      if (Node.isSpreadAssignment(property)) readMetadata({ node: property.getExpression(), env: object.env }, depth + 1);
    }
    for (const list of LISTS) {
      const value = propertyOf(object, list, depth);
      if (value === undefined) {
        const written = object.node.getProperty(list);
        if (written !== undefined) unread.push(written);
        continue;
      }
      const entries: Bound[] = [];
      entriesOf(value, depth + 1, entries);
      for (const entry of entries) entryOf(entry, list, depth + 1);
    }
  };

  /** One entry of a list: a class registered, a module reached, or a part not read. */
  const entryOf = (bound: Bound, list: ListName, depth: number): void => {
    if (depth > MOST_STEPS * 2) {
      unread.push(bound.node);
      return;
    }
    const node = unwrap(bound.node);
    if (Node.isConditionalExpression(node)) {
      const decided = scalarOf({ node: node.getCondition(), env: bound.env }, depth + 1);
      if (decided === undefined || decided.value) entryOf({ node: node.getWhenTrue(), env: bound.env }, list, depth + 1);
      if (decided === undefined || !decided.value) entryOf({ node: node.getWhenFalse(), env: bound.env }, list, depth + 1);
      return;
    }
    if (Node.isObjectLiteralExpression(node)) {
      if (list === 'providers') {
        providerObject({ node, env: bound.env }, depth + 1);
        return;
      }
      if (list === 'imports') {
        // A dynamic module written in place: `{ module: X, providers: [...] }`.
        const module = propertyOf({ node, env: bound.env }, 'module', depth + 1);
        if (module !== undefined) entryOf(module, 'imports', depth + 1);
        readMetadata({ node, env: bound.env }, depth + 1);
        return;
      }
      unread.push(node);
      return;
    }
    if (Node.isCallExpression(node)) {
      const callee = node.getExpression();
      if (Node.isIdentifier(callee) && callee.getText() === 'forwardRef') {
        const [argument] = node.getArguments();
        const body = argument !== undefined && (Node.isArrowFunction(argument) || Node.isFunctionExpression(argument)) ? answersOf(argument)[0] : undefined;
        if (body === undefined) unread.push(node);
        else entryOf({ node: body, env: bound.env }, list, depth + 1);
        return;
      }
      if (Node.isPropertyAccessExpression(callee)) {
        const receiver = unwrap(callee.getExpression());
        const declaration = Node.isThisExpression(receiver) ? enclosingClass(receiver) : undefined;
        const ref = declaration === undefined ? resolveClassExpression(receiver) : { kind: 'local' as const, declaration };
        if (ref.kind === 'external' || (ref.kind === 'unknown' && isPackageClass(receiver))) {
          // An installed module configured with modules of this repository
          // (`registerAsync({ imports: [SettingsModule] })`) instantiates them too.
          if (list === 'imports') {
            for (const arg of node.getArguments()) {
              const object = objectOf({ node: arg, env: bound.env }, depth + 1);
              const imports = object === undefined ? undefined : propertyOf(object, 'imports', depth + 1);
              if (imports === undefined) continue;
              const entries: Bound[] = [];
              entriesOf(imports, depth + 1, entries);
              for (const entry of entries) entryOf(entry, 'imports', depth + 1);
            }
          }
          return;
        }
        if (ref.kind === 'local' && isInstalled(ref.declaration)) {
          // A class read from a build's declaration file: its tree is not there to read.
          unread.push(node);
          return;
        }
        if (ref.kind === 'local') {
          if (list === 'imports') {
            registered.add(ref.declaration);
            enqueue({ declaration: ref.declaration, call: { call: node, env: bound.env } }, node);
          } else {
            unread.push(node);
          }
          return;
        }
      }
      const answers = answersOfCall(node, bound.env);
      if (answers === undefined) {
        unread.push(node);
        return;
      }
      for (const answer of answers) entryOf(answer, list, depth + 1);
      return;
    }
    if (Node.isIdentifier(node) || Node.isPropertyAccessExpression(node)) {
      const ref = resolveClassExpression(node);
      if (ref.kind === 'external') return;
      if (ref.kind === 'local' && isInstalled(ref.declaration)) {
        // A class read from a build's declaration file: its tree is not there
        // to read, and the class is not the one the source declares.
        unread.push(node);
        return;
      }
      if (ref.kind === 'local') {
        registered.add(ref.declaration);
        if (list === 'imports') enqueue({ declaration: ref.declaration }, node);
        return;
      }
      if (Node.isIdentifier(node)) {
        const value = valueOf(node, bound.env);
        if (value !== undefined) {
          entryOf(value, list, depth + 1);
          return;
        }
      }
      if (Node.isPropertyAccessExpression(node)) {
        const object = objectOf({ node: node.getExpression(), env: bound.env }, depth + 1);
        const property = object === undefined ? undefined : propertyOf(object, node.getName(), depth + 1);
        if (property !== undefined) {
          entryOf(property, list, depth + 1);
          return;
        }
      }
      // A package's module not installed is no class of this repository either.
      if (isPackageClass(node)) return;
      unread.push(node);
      return;
    }
    unread.push(node);
  };

  /** A provider written as an object: the class `useClass` names, or the one `useValue` makes. */
  const providerObject = (bound: Bound, depth: number): void => {
    const useClass = propertyOf(bound, 'useClass', depth);
    if (useClass !== undefined) {
      const candidates: Bound[] = [];
      const node = unwrap(useClass.node);
      if (Node.isConditionalExpression(node)) {
        const decided = scalarOf({ node: node.getCondition(), env: useClass.env }, depth + 1);
        if (decided === undefined || decided.value) candidates.push({ node: node.getWhenTrue(), env: useClass.env });
        if (decided === undefined || !decided.value) candidates.push({ node: node.getWhenFalse(), env: useClass.env });
      } else candidates.push(useClass);
      for (const candidate of candidates) entryOf(candidate, 'providers', depth + 1);
      return;
    }
    const useValue = propertyOf(bound, 'useValue', depth);
    const made = useValue === undefined ? undefined : unwrap(useValue.node);
    if (made !== undefined && Node.isNewExpression(made)) {
      const ref = resolveClassExpression(made.getExpression());
      if (ref.kind === 'local') registered.add(ref.declaration);
    }
    // `useFactory` and `useExisting` make or alias an instance; neither registers a class's handlers here.
  };

  /** The static configuring method a module is called through, on its class or one of this repository's it extends. */
  const configuringMethod = (declaration: ClassDeclaration, name: string): Node | undefined => {
    let at: ClassDeclaration | undefined = declaration;
    for (let depth = 0; at !== undefined && depth < 8; depth += 1) {
      const method = at.getStaticMethod(name);
      if (method !== undefined) return method;
      const property = at.getStaticProperty(name);
      if (property !== undefined && Node.isPropertyDeclaration(property)) {
        const initializer = property.getInitializer();
        if (initializer !== undefined && (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer))) return initializer;
      }
      const base: ClassDeclaration | undefined = at.getBaseClass();
      at = base === undefined || isInstalled(base) ? undefined : base;
    }
    return undefined;
  };

  /** Reads one module reached: its own `@Module` metadata, then what its configuring call returns. */
  const readOccurrence = (occurrence: Occurrence): void => {
    const { declaration } = occurrence;
    const decorator = getDecorator(declaration, 'Module', NEST_COMMON);
    const [metadata] = decorator?.getArguments() ?? [];
    if (metadata !== undefined) readMetadata({ node: metadata, env: EMPTY }, 0);
    if (occurrence.call === undefined) return;
    const { call, env } = occurrence.call;
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return;
    const method = configuringMethod(declaration, callee.getName());
    if (method === undefined) {
      // Inherited from an installed base (a configurable module builder's
      // class), which adds the options it is handed and nothing of this
      // repository's; a method this repository declares is always found.
      return;
    }
    const inner = bind(method, call, env);
    for (const answer of answersOf(method)) {
      const node = unwrap(answer);
      if (Node.isCallExpression(node)) entryOf({ node, env: inner }, 'imports', 1);
      else readMetadata({ node, env: inner }, 1);
    }
  };

  for (const root of roots) entryOf({ node: root, env: EMPTY }, 'imports', 0);
  for (let index = 0; index < queue.length && index < 20000; index += 1) readOccurrence(queue[index] as Occurrence);
  if (queue.length >= 20000) unread.push(...roots);

  // A handler a base class declares runs on every registered class that extends it.
  for (const declaration of [...registered]) {
    let base = declaration.getBaseClass();
    for (let depth = 0; base !== undefined && depth < 8; depth += 1) {
      registered.add(base);
      base = base.getBaseClass();
    }
  }
  return { registered, unread };
};

/** The class a way in at this line is a handler of, where the container makes that class; `undefined` otherwise. */
const containerClassAt = (file: SourceFile, line: number): ClassDeclaration | undefined => {
  let found: ClassDeclaration | undefined;
  for (const declaration of file.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
    if (declaration.getStartLineNumber() > line || declaration.getEndLineNumber() < line) continue;
    // The innermost: a class declared inside another's method is its own.
    if (found === undefined || declaration.getStart() > found.getStart()) found = declaration;
  }
  if (found === undefined) return undefined;
  for (const member of found.getMembers()) {
    if (member.getStartLineNumber() > line || member.getEndLineNumber() < line) continue;
    // A static member runs without an instance, so whether the class is registered says nothing of it.
    if ('isStatic' in member && (member as unknown as { isStatic(): boolean }).isStatic()) return undefined;
    const decorated = 'getDecorators' in member && (member as unknown as { getDecorators(): unknown[] }).getDecorators().length > 0;
    return decorated ? found : undefined;
  }
  // On the class itself, outside any member: a handler the class's own decorator declares.
  return found.getDecorators().length > 0 ? found : undefined;
};

/**
 * Class decorators that hand a class to the container: the framework's own
 * (`@Injectable`, `@Controller`, `@Resolver`, a processor or a gateway of one
 * of its packages). Another class decorator says nothing of who makes the
 * instance - an ORM's `@Entity` is made with `new` and by the ORM.
 */
const CONTAINER_DECORATORS = new Set(['Injectable', 'Controller', 'Resolver', 'Processor', 'WebSocketGateway', 'Catch']);

const isContainerMade = (declaration: ClassDeclaration): boolean =>
  declaration.getDecorators().some((decorator) => {
    const from = decoratorModule(decorator);
    return from !== undefined && from.startsWith('@nestjs/') && CONTAINER_DECORATORS.has(decoratorName(decorator));
  });

/**
 * Every class some module of the project lists, in any branch of any tree,
 * whether or not an application of this service reaches that module: a class
 * a module lists is one the container makes, decorated or not (a provider with
 * no `@Injectable` of its own is made all the same).
 */
const listedByAnyModule = (project: Project): ReadonlySet<ClassDeclaration> => {
  const modules: Node[] = [];
  for (const sourceFile of project.getSourceFiles()) {
    if (sourceFile.isInNodeModules() || sourceFile.isDeclarationFile()) continue;
    if (!sourceFile.getFullText().includes('@Module')) continue;
    for (const declaration of sourceFile.getClasses()) {
      const name = declaration.getNameNode();
      if (name !== undefined && getDecorator(declaration, 'Module', NEST_COMMON) !== undefined) modules.push(name);
    }
  }
  return readModuleReach(modules).registered;
};

/**
 * The class a publish at this line is made in, where the container makes that
 * class and an instance of it runs the code; `undefined` otherwise: a function,
 * a static member, a class nothing says the container makes.
 */
const containerClassRunning = (file: SourceFile, line: number, listed: () => ReadonlySet<ClassDeclaration>): ClassDeclaration | undefined => {
  let found: ClassDeclaration | undefined;
  for (const declaration of file.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
    if (declaration.getStartLineNumber() > line || declaration.getEndLineNumber() < line) continue;
    if (found === undefined || declaration.getStart() > found.getStart()) found = declaration;
  }
  if (found === undefined || !(isContainerMade(found) || listed().has(found))) return undefined;
  for (const member of found.getMembers()) {
    if (member.getStartLineNumber() > line || member.getEndLineNumber() < line) continue;
    if ('isStatic' in member && (member as unknown as { isStatic(): boolean }).isStatic()) return undefined;
    return found;
  }
  return undefined;
};

/** The framework's service that loads a module into a running application. */
const LAZY_LOADER = 'LazyModuleLoader';

/**
 * Where the service loads a module lazily: a `load(...)` call in a file of
 * its own or of the shared code it reads that names `LazyModuleLoader`, or
 * the first mention of it where no such call is written there (the loader
 * handed on to a helper).
 *
 * A module loaded that way joins the application at run time, from a value
 * no module tree names, and whatever it registers runs. So a service that does
 * it has trees this reading cannot see whole, and a way in nothing was seen to
 * register is kept rather than dropped. Matched by the call's name in a file
 * that names the loader, without asking what the receiver is: a match too
 * many only keeps what would have been kept before.
 */
const lazyLoadsIn = (project: Project, rootDir: string): Node[] => {
  const found: Node[] = [];
  for (const sourceFile of project.getSourceFiles()) {
    if (sourceFile.isInNodeModules() || sourceFile.isDeclarationFile()) continue;
    if (!sourceFile.getFullText().includes(LAZY_LOADER)) continue;
    const path = sourceFile.getFilePath();
    if (/\.(?:spec|test|e2e-spec)\.(?:[cm]?ts|tsx)$/.test(path)) continue;
    const calls: Node[] = [];
    let mention: Node | undefined;
    sourceFile.forEachDescendant((node) => {
      if (Node.isCallExpression(node)) {
        const callee = node.getExpression();
        if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'load') calls.push(node);
      } else if (mention === undefined && Node.isIdentifier(node) && node.getText() === LAZY_LOADER && !node.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)) {
        mention = node;
      }
    });
    if (calls.length > 0) found.push(...calls);
    else if (mention !== undefined) found.push(mention);
  }
  // Own files first, then by path and position, so the place a row names is stable.
  const own = (node: Node): number => (isWithinDir(node.getSourceFile().getFilePath(), rootDir) ? 0 : 1);
  return found.sort((a, b) => {
    const left = a.getSourceFile().getFilePath();
    const right = b.getSourceFile().getFilePath();
    return own(a) - own(b) || (left === right ? a.getStart() - b.getStart() : left < right ? -1 : 1);
  });
};

/**
 * How this service places the ways in written outside its own directory, or
 * `undefined` where nothing is asked: no shared code is read, or no Nest
 * application is created in the service's own files.
 */
export const readSharedPlacement = (options: { project: Project; rootDir: string }): SharedWayInPlacement | undefined => {
  const { project, rootDir } = options;
  const shared = new Map<string, SourceFile>();
  for (const sourceFile of project.getSourceFiles()) {
    if (sourceFile.isInNodeModules() || sourceFile.isDeclarationFile()) continue;
    const path = sourceFile.getFilePath();
    if (isWithinDir(path, rootDir)) continue;
    shared.set(normalizeFilePath(path, rootDir), sourceFile);
  }
  if (shared.size === 0) return undefined;

  const calls = factoryCallsIn(project, rootDir, REACH_FACTORIES);
  if (calls.length === 0) return undefined;
  const roots: Node[] = [];
  const unreadRoots: Node[] = [];
  for (const call of calls) {
    const [first] = call.getArguments();
    if (first === undefined) unreadRoots.push(call);
    else roots.push(first);
  }

  let reach: ModuleReach | undefined;
  const reachOf = (): ModuleReach => (reach ??= readModuleReach(roots));
  let listed: ReadonlySet<ClassDeclaration> | undefined;
  const listedOf = (): ReadonlySet<ClassDeclaration> => (listed ??= listedByAnyModule(project));
  let lazy: Node[] | undefined;
  const lazyOf = (): Node[] => (lazy ??= lazyLoadsIn(project, rootDir));
  const judge: SharedWayInJudge = (file, line, role) => {
    const sourceFile = shared.get(file);
    if (sourceFile === undefined) return undefined;
    const owner = role === 'body' ? containerClassRunning(sourceFile, line, listedOf) : containerClassAt(sourceFile, line);
    if (owner === undefined) return undefined;
    const { registered, unread } = reachOf();
    if (registered.has(owner)) return 'run';
    return unread.length === 0 && unreadRoots.length === 0 && lazyOf().length === 0 ? 'not-run' : 'unread';
  };
  const unreadAt = (): { file: string; line: number; text: string } | undefined => {
    const [first] = [...lazyOf(), ...unreadRoots, ...reachOf().unread];
    if (first === undefined) return undefined;
    return {
      file: normalizeFilePath(first.getSourceFile().getFilePath(), rootDir),
      line: startLineOf(first),
      text: first.getText().replace(/\s+/g, ' ').slice(0, 90),
    };
  };
  return { judge, unreadAt };
};
