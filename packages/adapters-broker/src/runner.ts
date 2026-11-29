import { Node, SyntaxKind, type CallExpression, type Node as TsNode } from 'ts-morph';
import type { SubscriberPattern } from './adapters/types.js';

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
 * The runner that hands over the handler of a subscription made by
 * `subscribe` (P412): one in the same body, on the receiver as written, as
 * always; where the body holds none, one on the same receiver anywhere it is
 * the same (R200) - a field in another method of the class, a variable in
 * another function of the module, one answered by the same factory. Two
 * there are both said, and neither taken; a runner whose options are not
 * written in place (`consumer.run(config)`) is said too.
 */
export const runnerOf = (subscribe: CallExpression, calls: readonly CallExpression[], runner: Runner): RunnerReading => {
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
  if (elsewhere.length > 1) return { several: elsewhere.map((each) => each.call) };
  if (elsewhere.length === 1) return { found: elsewhere[0] as RunnerFound };
  return unread.length === 0 ? undefined : { unread };
};
