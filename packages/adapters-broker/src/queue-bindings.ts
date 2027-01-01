import { Node, SyntaxKind, type CallExpression, type Node as TsNode, type SourceFile } from 'ts-morph';
import type { ExchangeRouting, QueueDeclarationCall } from './adapters/types.js';
import { receiverEvidence } from './call-site.js';
import { bare, declarationOfName, follow, stringOf } from './nest-transports.js';
import { quoteOf } from './row-site.js';

/**
 * The bindings of a queue to an exchange (P417).
 *
 * A plain AMQP channel splits what a framework's binding decorator says in
 * one place over three calls: `assertExchange(exchange, 'topic')` declares the
 * exchange and its type (read by `exchanges.ts`), `bindQueue(queue, exchange,
 * key)` routes what is published on the exchange under the key to the queue,
 * and `consume(queue, onMessage)` reads the queue. A consumer of a queue is so
 * a consumer of what each binding of its queue routes, read by the exchange's
 * type as any binding is.
 *
 * A queue is matched to its bindings by its name where the name is read - a
 * queue's name is what the broker knows it by, wherever in the repository the
 * binding is written - and, where it is not (a name the broker chooses,
 * `assertQueue('')`, or one held in a variable), by the variable that holds
 * it: the same declaration, so the same function or class. A binding whose
 * queue is neither is not joined to any consumer, and says so.
 */

/** What is read of the queue a call names: its name, or the variable holding a name not read. */
export type QueueRead =
  | { readonly name: string }
  | {
      /** The declaration holding the name, and the properties followed from it. */
      readonly holder: string;
      /** The name is the broker's, chosen when the queue is declared with none. */
      readonly chosenByBroker?: true;
    };

/** One `bindQueue(queue, exchange, key)` call, and what of it is read. */
export interface QueueBinding {
  readonly call: CallExpression;
  readonly queue?: QueueRead;
  readonly queueText: string;
  readonly exchange?: string;
  readonly exchangeText: string;
  readonly key?: string;
  readonly keyText: string;
}

/** Past an `await`, and the parentheses and casts around a value. */
const unwrapped = (node: TsNode): TsNode => {
  const at = bare(node);
  return Node.isAwaitExpression(at) ? unwrapped(at.getExpression()) : at;
};

/**
 * The queue a declaration answers, where the name is taken from its answer:
 * `q.queue` of `const q = await channel.assertQueue('jobs')`, or `queue` of
 * `const { queue } = await channel.assertQueue('')`.
 */
const declaredQueue = (node: TsNode, queues: readonly QueueDeclarationCall[]): { name: string } | { chosenByBroker: true } | undefined => {
  const at = bare(node);
  let answer: TsNode | undefined;
  let property: string | undefined;
  if (Node.isPropertyAccessExpression(at)) {
    property = at.getName();
    answer = follow(at.getExpression());
  } else if (Node.isIdentifier(at)) {
    const declaration = declarationOfName(at);
    if (declaration !== undefined && Node.isBindingElement(declaration)) {
      property = declaration.getPropertyNameNode()?.getText() ?? declaration.getName();
      const variable = declaration.getParent()?.getParent();
      if (variable !== undefined && Node.isVariableDeclaration(variable)) answer = variable.getInitializer();
    }
  }
  if (answer === undefined || property === undefined) return undefined;
  const call = unwrapped(answer);
  if (!Node.isCallExpression(call)) return undefined;
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return undefined;
  const declaration = queues.find(
    (each) => each.method === callee.getName() && each.answers === property && receiverEvidence(callee.getExpression(), each) !== undefined,
  );
  if (declaration === undefined) return undefined;
  const written = call.getArguments()[declaration.nameArg];
  if (written === undefined) return { chosenByBroker: true };
  const name = stringOf(written);
  return name === undefined ? undefined : name === '' ? { chosenByBroker: true } : { name };
};

/**
 * The variable a value not read is held in: its declaration, by file and
 * place, and the properties followed from it - `this.queue` the class's.
 * Two values with the same holder are the same value.
 */
const holderOf = (node: TsNode): string | undefined => {
  const path: string[] = [];
  let at = bare(node);
  while (Node.isPropertyAccessExpression(at)) {
    path.unshift(at.getName());
    at = bare(at.getExpression());
  }
  const root = Node.isIdentifier(at)
    ? declarationOfName(at)
    : at.getKind() === SyntaxKind.ThisKeyword
      ? at.getFirstAncestorByKind(SyntaxKind.ClassDeclaration)
      : undefined;
  if (root === undefined) return undefined;
  return [`${root.getSourceFile().getFilePath()}:${root.getStart()}`, ...path].join('.');
};

/** The queue a value names (P417): its name where it is read, else the variable holding it. */
export const queueOf = (node: TsNode | undefined, routing: ExchangeRouting): QueueRead | undefined => {
  if (node === undefined) return undefined;
  const name = stringOf(node);
  if (name !== undefined) return name === '' ? undefined : { name };
  const declared = declaredQueue(node, routing.queues ?? []);
  if (declared !== undefined && 'name' in declared) return declared;
  const holder = holderOf(node);
  if (holder === undefined) return undefined;
  return { holder, ...(declared === undefined ? {} : { chosenByBroker: true as const }) };
};

/** Every binding of a queue to an exchange the repository's sources write. */
export const readQueueBindings = (sources: Iterable<SourceFile>, routing: ExchangeRouting): QueueBinding[] => {
  const calls = routing.bindings ?? [];
  if (calls.length === 0) return [];
  const bindings: QueueBinding[] = [];
  for (const source of sources) {
    const text = source.getFullText();
    if (!calls.some((each) => text.includes(each.method))) continue;
    for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const described = calls.find((each) => each.method === callee.getName() && receiverEvidence(callee.getExpression(), each) !== undefined);
      if (described === undefined) continue;
      const args = call.getArguments();
      const textOf = (index: number): string => (args[index] === undefined ? '' : quoteOf(args[index]));
      const queue = queueOf(args[described.queueArg], routing);
      const exchange = stringOf(args[described.exchangeArg]);
      const key = args[described.keyArg] === undefined ? '' : stringOf(args[described.keyArg]);
      bindings.push({
        call,
        ...(queue === undefined ? {} : { queue }),
        queueText: textOf(described.queueArg),
        ...(exchange === undefined ? {} : { exchange }),
        exchangeText: textOf(described.exchangeArg),
        ...(key === undefined ? {} : { key }),
        keyText: textOf(described.keyArg),
      });
    }
  }
  return bindings;
};

/** One exchange bound to another, by the names read; one not read is null. */
export interface ExchangeBinding {
  readonly from: string | null;
  readonly to: string | null;
}

/**
 * The exchanges a repository binds to one another (R254): `bindExchange(to,
 * from, key)`, on whatever it is called, since what is missed here parts two
 * ends a message passes between; and a module's list of them, of which only
 * that it is there is read.
 */
export const readExchangeBindings = (sources: Iterable<SourceFile>, { between }: ExchangeRouting): ExchangeBinding[] => {
  if (between === undefined) return [];
  const found: ExchangeBinding[] = [];
  for (const source of sources) {
    const text = source.getFullText();
    if (text.includes(between.option) && source.getDescendantsOfKind(SyntaxKind.PropertyAssignment).some((each) => each.getName() === between.option)) found.push({ from: null, to: null });
    if (!text.includes(between.method)) continue;
    for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== between.method) continue;
      const nameAt = (index: number): string | null => {
        const written = call.getArguments()[index];
        return (written === undefined ? undefined : stringOf(written)) ?? null;
      };
      found.push({ from: nameAt(between.fromArg), to: nameAt(between.toArg) });
    }
  }
  return found;
};

/** The bindings of one queue: by its name where it is read, else by the variable holding it. */
export const bindingsOf = (bindings: readonly QueueBinding[], queue: QueueRead | undefined): QueueBinding[] => {
  if (queue === undefined) return [];
  return bindings.filter((binding) =>
    binding.queue === undefined ? false : 'name' in queue ? 'name' in binding.queue && binding.queue.name === queue.name : 'holder' in binding.queue && binding.queue.holder === queue.holder,
  );
};

/** How a queue is said in a row: its name, or the value holding it. */
export const queueSaid = (queue: QueueRead | undefined, text: string): string =>
  queue !== undefined && 'name' in queue ? queue.name : queue?.chosenByBroker === true ? `${text} (a name the broker chooses)` : text;
