import { Node, SyntaxKind, type CallExpression, type Node as TsNode, type ParameterDeclaration } from 'ts-morph';
import type { SubscriberPattern } from './adapters/types.js';
import { MOST_STEPS } from './forwarded.js';

/** A later call on the same receiver handing over the handler, and the property it is handed under. */
export interface RunnerFound {
  readonly handler: TsNode;
  readonly property: string;
  /** The call that hands it over: `consumer.run({ eachMessage })`. */
  readonly call: CallExpression;
}

/**
 * What hands a subscription's handler over (P412, R200): the one runner found,
 * several where more than one hands a handler to the same receiver and none
 * is taken, or nothing where no runner on the receiver is read.
 */
export type RunnerReading =
  | { readonly found: RunnerFound }
  | { readonly several: readonly CallExpression[] }
  /** Runners on the receiver whose options are not written in place: `consumer.run(config)`. */
  | { readonly unread: readonly CallExpression[] }
  /**
   * None found as far as the walk through the repository's own functions
   * went, and it stopped at P267's bound with more to read (R211): how far it
   * looked.
   */
  | { readonly stopped: { readonly functions: number; readonly calls: number } }
  | undefined;

type Runner = NonNullable<SubscriberPattern['runner']>;

const peel = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at)) at = at.getExpression();
  return at;
};

/** The handler a runner call hands over: the first of the properties the description names that is written. */
const handedBy = (call: CallExpression, runner: Runner): RunnerFound | undefined => {
  const options = call.getArguments()[runner.arg];
  if (options === undefined || !Node.isObjectLiteralExpression(options)) return undefined;
  for (const property of runner.handlers) {
    const written = options.getProperty(property);
    if (written === undefined) continue;
    if (Node.isPropertyAssignment(written)) {
      const value = written.getInitializer();
      if (value !== undefined) return { handler: value, property, call };
    }
    if (Node.isShorthandPropertyAssignment(written)) return { handler: written.getNameNode(), property, call };
    if (Node.isMethodDeclaration(written)) return { handler: written, property, call };
  }
  return undefined;
};

/** The runner's own name on a call: `consumer.run(...)`. */
const runnerReceiver = (call: CallExpression, runner: Runner): TsNode | undefined => {
  const callee = call.getExpression();
  return Node.isPropertyAccessExpression(callee) && callee.getName() === runner.method ? callee.getExpression() : undefined;
};

const declarationOf = (node: TsNode): TsNode | undefined => (Node.isIdentifier(node) ? node.getSymbol()?.getDeclarations()[0] : undefined);

/**
 * Where else a receiver is the same one, and how to tell (R200): a field of
 * the class (`this.consumer`), anywhere in that class; a variable, wherever
 * its name is used; one answered by the same factory called with nothing
 * (`this.consumer()`, `consumerOf()`), as a field or a variable is.
 * `undefined` for any other receiver: a value worked out in place is no
 * receiver another call can be known to share.
 */
const sameReceiver = (receiver: TsNode): { scope: TsNode; same: (other: TsNode) => boolean } | undefined => {
  const at = peel(receiver);
  if (Node.isCallExpression(at)) {
    if (at.getArguments().length > 0) return undefined;
    const factory = sameReceiver(at.getExpression());
    if (factory === undefined) return undefined;
    return {
      scope: factory.scope,
      same: (other) => {
        const node = peel(other);
        return Node.isCallExpression(node) && node.getArguments().length === 0 && factory.same(node.getExpression());
      },
    };
  }
  if (Node.isPropertyAccessExpression(at) && Node.isThisExpression(peel(at.getExpression()))) {
    const owner = at.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    if (owner === undefined) return undefined;
    const name = at.getName();
    return {
      scope: owner,
      same: (other) => {
        const node = peel(other);
        return (
          Node.isPropertyAccessExpression(node) &&
          node.getName() === name &&
          Node.isThisExpression(peel(node.getExpression())) &&
          node.getFirstAncestorByKind(SyntaxKind.ClassDeclaration) === owner
        );
      },
    };
  }
  const declaration = declarationOf(at);
  if (declaration === undefined) return undefined;
  return { scope: at.getSourceFile(), same: (other) => declarationOf(peel(other)) === declaration };
};

/**
 * The function of the repository's own a call runs, where the reading that
 * asks can name one (R207): its parameters, and the body a runner on one of
 * them is looked for in.
 */
export type OwnFunctionOf = (call: CallExpression) => { readonly parameters: readonly ParameterDeclaration[]; readonly body: TsNode } | undefined;

/** The runners in a body made on a value by its declaration: a parameter of the function, or a variable. */
const runnersOn = (body: TsNode, declaration: TsNode, runner: Runner, found: RunnerFound[], unread: CallExpression[]): void => {
  for (const call of body.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const on = runnerReceiver(call, runner);
    if (on === undefined || declarationOf(peel(on)) !== declaration) continue;
    const handed = handedBy(call, runner);
    if (handed !== undefined) found.push(handed);
    else unread.push(call);
  }
};

/** The function-like node a parameter belongs to, and what names it to its callers. */
const functionOfParameter = (parameter: ParameterDeclaration): { name: TsNode; index: number } | undefined => {
  const fn = parameter.getParent();
  if (!(Node.isFunctionDeclaration(fn) || Node.isMethodDeclaration(fn) || Node.isArrowFunction(fn) || Node.isFunctionExpression(fn))) return undefined;
  const index = fn.getParameters().indexOf(parameter);
  if (Node.isFunctionDeclaration(fn) || Node.isMethodDeclaration(fn)) {
    const name = fn.getNameNode();
    return name === undefined ? undefined : { name, index };
  }
  // `const startRun = (consumer) => …`, or a field holding one.
  const holder = fn.getParent();
  if (holder !== undefined && (Node.isVariableDeclaration(holder) || Node.isPropertyDeclaration(holder)) && holder.getInitializer() === fn) return { name: holder.getNameNode(), index };
  return undefined;
};

const isFunctionLike = (node: TsNode): boolean =>
  Node.isFunctionDeclaration(node) || Node.isMethodDeclaration(node) || Node.isArrowFunction(node) || Node.isFunctionExpression(node) || Node.isConstructorDeclaration(node);

/** Where a value is the same one by its declaration: the body of the function it is a parameter of, else the function or module it is declared in. */
const scopeOf = (declaration: TsNode): TsNode => {
  if (Node.isParameterDeclaration(declaration)) {
    const fn = declaration.getParent();
    const body = fn !== undefined && isFunctionLike(fn) ? (fn as TsNode & { getBody(): TsNode | undefined }).getBody() : undefined;
    if (body !== undefined) return body;
  }
  return declaration.getFirstAncestor(isFunctionLike) ?? declaration.getSourceFile();
};

/**
 * A value the walk through the repository's own functions holds (R211): a
 * parameter or a variable that is the receiver, where it is the same one,
 * and whether the callers of its function may still be asked - only on the
 * way up, before the walk went down into a function, so a function two
 * callers hand different consumers to never mixes them.
 */
interface Held {
  readonly declaration: TsNode;
  readonly scope: TsNode;
  readonly up: boolean;
}

/** How far the walk through the repository's own functions read (R211). */
export interface Walked {
  /** The values it read a body for. */
  functions: number;
  /** The calls those bodies hold. */
  calls: number;
  /** It stopped at P267's bound, with values left to read. */
  stopped: boolean;
}

/**
 * Runners a receiver reaches through the repository's own functions (R207,
 * R211): where it is handed to one, a run on that parameter in its body
 * (`startRun(consumer)`), and on through whatever that body hands it to;
 * where it is a parameter of the function that subscribes, a run on what each
 * caller hands in, where that is the same value, and on up through that
 * caller's callers. As far as it goes: a value met a second time is not read
 * again, so a recursion stops, and the walk reads at most P267's
 * `MOST_STEPS` calls, saying so where it stops there. A value with a run on
 * it is not followed further.
 */
const runnersThroughParameters = (
  receiver: TsNode,
  handing: readonly CallExpression[],
  same: (argument: TsNode) => boolean,
  runner: Runner,
  ownFunctionOf: OwnFunctionOf,
  found: RunnerFound[],
  unread: CallExpression[],
): Walked => {
  const walked: Walked = { functions: 0, calls: 0, stopped: false };
  const seen = new Set<TsNode>();
  const queue: Held[] = [];
  const origin = declarationOf(peel(receiver));
  if (origin !== undefined) seen.add(origin);
  /** Each parameter of a function of the repository's own a call hands the value to. */
  const handedTo = (calls: readonly CallExpression[], isValue: (argument: TsNode) => boolean): void => {
    for (const call of calls) {
      call.getArguments().forEach((argument, index) => {
        if (Node.isSpreadElement(argument) || !isValue(argument)) return;
        const fn = ownFunctionOf(call);
        const parameter = fn?.parameters[index];
        if (fn === undefined || parameter === undefined || parameter.isRestParameter() || seen.has(parameter)) return;
        seen.add(parameter);
        queue.push({ declaration: parameter, scope: fn.body, up: false });
      });
    }
  };
  /** What each caller of the function a parameter belongs to hands in for it. */
  const handedIn = (parameter: TsNode): void => {
    if (!Node.isParameterDeclaration(parameter)) return;
    const holder = functionOfParameter(parameter);
    if (holder === undefined || !Node.isIdentifier(holder.name)) return;
    for (const reference of holder.name.findReferencesAsNodes()) {
      if (reference === holder.name || reference.getSourceFile().isInNodeModules()) continue;
      const parent = reference.getParent();
      const callee = parent !== undefined && Node.isPropertyAccessExpression(parent) && parent.getNameNode() === reference ? parent : reference;
      const call = callee.getParent();
      if (call === undefined || !Node.isCallExpression(call) || call.getExpression() !== callee) continue;
      const argument = call.getArguments()[holder.index];
      if (argument === undefined || Node.isSpreadElement(argument)) continue;
      const handed = declarationOf(peel(argument));
      if (handed === undefined || seen.has(handed)) continue;
      seen.add(handed);
      queue.push({ declaration: handed, scope: scopeOf(handed), up: true });
    }
  };

  handedTo(handing, same);
  if (origin !== undefined) handedIn(origin);
  for (let held = queue.shift(); held !== undefined; held = queue.shift()) {
    const calls = held.scope.getDescendantsOfKind(SyntaxKind.CallExpression);
    if (walked.calls + calls.length > MOST_STEPS) {
      walked.stopped = true;
      break;
    }
    walked.calls += calls.length;
    walked.functions += 1;
    const before = found.length + unread.length;
    runnersOn(held.scope, held.declaration, runner, found, unread);
    if (found.length + unread.length > before) continue;
    const { declaration } = held;
    handedTo(calls, (argument) => declarationOf(peel(argument)) === declaration);
    if (held.up) handedIn(declaration);
  }
  return walked;
};

/**
 * The runner that hands over the handler of a subscription made by
 * `subscribe` (P412): one in the same body, on the receiver as written, as
 * always; where the body holds none, one on the same receiver anywhere it is
 * the same (R200) - a field in another method of the class, a variable in
 * another function of the module, one answered by the same factory - or
 * through the functions of the repository's own the receiver is handed to,
 * or that it is handed in to (R207), as far as they go (R211). Two there are
 * both said, and neither taken; a runner whose options are not written in
 * place (`consumer.run(config)`) is said too, and so is a walk that stopped
 * at its bound.
 */
export const runnerOf = (subscribe: CallExpression, calls: readonly CallExpression[], runner: Runner, ownFunctionOf?: OwnFunctionOf): RunnerReading => {
  const callee = subscribe.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return undefined;
  const receiver = callee.getExpression();
  const receiverText = receiver.getText();
  /** Runners on the receiver whose options are not read. */
  const unread: CallExpression[] = [];
  for (const call of calls) {
    // Two consumers in one body each have their own run.
    if (runnerReceiver(call, runner)?.getText() !== receiverText) continue;
    const found = handedBy(call, runner);
    if (found !== undefined) return { found };
    unread.push(call);
  }
  // A runner in the body whose options are not read is the one paired with it: none elsewhere stands in.
  if (unread.length > 0) return { unread };
  const same = sameReceiver(receiver);
  const own = new Set(calls);
  const elsewhere: RunnerFound[] = [];
  for (const call of same?.scope.getDescendantsOfKind(SyntaxKind.CallExpression) ?? []) {
    if (own.has(call)) continue;
    const on = runnerReceiver(call, runner);
    if (on === undefined || same?.same(on) !== true) continue;
    const found = handedBy(call, runner);
    if (found !== undefined) elsewhere.push(found);
    else unread.push(call);
  }
  let walked: Walked | undefined;
  if (elsewhere.length === 0 && unread.length === 0 && ownFunctionOf !== undefined) {
    // Handed in the body as written, or wherever the receiver is the same one.
    const handing = [...calls, ...(same?.scope.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => !own.has(call)) ?? [])];
    const sameAs = (argument: TsNode): boolean => same?.same(argument) === true || (own.has(argument.getParentOrThrow() as CallExpression) && peel(argument).getText() === receiverText);
    walked = runnersThroughParameters(receiver, handing, sameAs, runner, ownFunctionOf, elsewhere, unread);
  }
  if (elsewhere.length > 1) return { several: elsewhere.map((each) => each.call) };
  if (elsewhere.length === 1) return { found: elsewhere[0] as RunnerFound };
  if (unread.length > 0) return { unread };
  return walked?.stopped === true ? { stopped: { functions: walked.functions, calls: walked.calls } } : undefined;
};
