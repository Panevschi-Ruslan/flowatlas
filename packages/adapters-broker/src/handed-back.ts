import { lineAndColumnAt, maskedCall, quotedWithoutValues, type Unresolved } from '@flowatlas/core';
import { Node, type CallExpression, type Node as TsNode } from 'ts-morph';
import { classesNeeded, declaredAs, handedBackBy } from './call-site.js';

/**
 * What a service read on receivers a client handed back, with the package
 * not installed (R206).
 *
 * The stated-origin fallback reads `kafka.consumer({ groupId })` on `new
 * Kafka(...)` as a value of `kafkajs` with no class. A description matching by
 * package and method reads its calls, drawn `heuristic` like every other
 * stated receiver; one that needs the exact class cannot. Both are said: the
 * reads once per service, as one note standing for every call, and each call
 * only a class-bound description would read, as a row of its own.
 */

interface Place {
  readonly file: string;
  readonly line: number;
}

const lineOf = (node: TsNode): number => lineAndColumnAt(node.getSourceFile(), node.getStart()).line;

const withoutSpaces = (node: TsNode): string => node.getText().replace(/\s+/g, '');

/** `kafka.consumer()`, as the note names a call that handed a value back. */
const spelled = (call: CallExpression): string => {
  const callee = maskedCall(withoutSpaces(call.getExpression()));
  return `${callee.length > 50 ? `${callee.slice(0, 47)}...` : callee}()`;
};

export class HandedBackReads {
  /** Each call read on a handed-back receiver, once, by package. */
  readonly #read = new Map<CallExpression, { readonly package: string; readonly by: CallExpression; readonly at: Place }>();
  /** Calls only a class-bound description would have read. */
  readonly #unread = new Map<CallExpression, Unresolved>();
  /** Each call read on a receiver whose declaration writes its class, once, by package (R210). */
  readonly #declared = new Map<CallExpression, { readonly package: string; readonly typeName: string; readonly holder: string; readonly at: Place }>();

  constructor(private readonly fileOf: (node: TsNode) => string) {}

  /**
   * A call a description read, on its receiver: kept where the receiver was
   * handed back, and, where `declared` is asked for, where its declaration
   * writes its class (R210). Asked for by the readings that take such a
   * receiver for the first time - the browser's socket reader, a library's
   * subscription - and not for a publish on one, read before.
   */
  read(call: CallExpression, receiver: TsNode, declared = false): void {
    if (this.#read.has(call) || this.#declared.has(call)) return;
    const by = handedBackBy(receiver);
    if (by !== undefined) {
      this.#read.set(call, { package: by.package, by: by.call, at: { file: this.fileOf(call), line: lineOf(call) } });
      return;
    }
    if (!declared) return;
    const stated = declaredAs(receiver);
    if (stated === undefined) return;
    const holder = maskedCall(withoutSpaces(receiver)).replace(/[?!]+$/, '').slice(0, 50);
    this.#declared.set(call, { ...stated, holder, at: { file: this.fileOf(call), line: lineOf(call) } });
  }

  /**
   * A call no description read: a row where a description of its method on
   * its receiver's package needs a class the handed-back receiver does not have.
   */
  unread(
    call: CallExpression,
    patterns: Iterable<{ method: string | readonly string[]; receiverType?: string | readonly string[]; receiverPackages?: readonly string[] }>,
  ): void {
    if (this.#unread.has(call)) return;
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return;
    const needed = classesNeeded(callee.getExpression(), callee.getName(), patterns);
    if (needed === undefined) return;
    const written = quotedWithoutValues(withoutSpaces(callee));
    const classes = needed.classes.join(' or ');
    this.#unread.set(call, {
      file: this.fileOf(call),
      line: lineOf(call),
      reason: 'receiver-class-not-stated',
      message: `${written} is read only on a ${classes} of ${needed.by.package}, and its receiver is a value ${spelled(needed.by.call)} handed back with ${needed.by.package} not installed, so which class it is is not known and the call is not read.`,
      hint: `Install the service's dependencies and build again, or annotate the value with its class (\`: ${needed.classes[0]}\`).`,
      symbol: written,
      meta: { package: needed.by.package, classes: needed.classes, handedBy: spelled(needed.by.call) },
    });
  }

  /** The rows: one note per package standing for every call read, then each call not read. */
  rows(): Unresolved[] {
    const byPackage = new Map<string, Array<{ readonly by: CallExpression; readonly at: Place }>>();
    for (const { package: pkg, by, at } of this.#read.values()) {
      const list = byPackage.get(pkg) ?? [];
      list.push({ by, at });
      byPackage.set(pkg, list);
    }
    const notes: Unresolved[] = [];
    for (const [pkg, reads] of byPackage) {
      const ordered = [...reads].sort((a, b) => a.at.file.localeCompare(b.at.file) || a.at.line - b.at.line);
      const [first] = ordered;
      if (first === undefined) continue;
      const handing = [...new Set(ordered.map(({ by }) => spelled(by)))];
      const named = handing.length > 3 ? `${handing.slice(0, 3).join(', ')} and ${handing.length - 3} more` : handing.join(', ');
      notes.push({
        file: first.at.file,
        line: first.at.line,
        reason: 'receiver-handed-back',
        level: 'info',
        sites: ordered.length,
        message: `${ordered.length} ${ordered.length === 1 ? 'call is' : 'calls are'} read on values a client of ${pkg} handed back (${named}), with ${pkg} not installed: each by the package the source names, its class not known, drawn heuristic.`,
        hint: `Install the service's dependencies and build again to read them by their types.`,
        symbol: pkg,
        meta: { package: pkg, handedBy: handing },
      });
    }
    const declaredBy = new Map<string, Array<{ readonly typeName: string; readonly holder: string; readonly at: Place }>>();
    for (const { package: pkg, ...read } of this.#declared.values()) {
      const list = declaredBy.get(pkg) ?? [];
      list.push(read);
      declaredBy.set(pkg, list);
    }
    for (const [pkg, reads] of declaredBy) {
      const ordered = [...reads].sort((a, b) => a.at.file.localeCompare(b.at.file) || a.at.line - b.at.line);
      const [first] = ordered;
      if (first === undefined) continue;
      const classes = [...new Set(ordered.map((each) => each.typeName))];
      const holders = [...new Set(ordered.map((each) => each.holder))];
      const named = holders.length > 3 ? `${holders.slice(0, 3).join(', ')} and ${holders.length - 3} more` : holders.join(', ');
      notes.push({
        file: first.at.file,
        line: first.at.line,
        reason: 'receiver-type-stated',
        level: 'info',
        sites: ordered.length,
        message: `${ordered.length} ${ordered.length === 1 ? 'call is' : 'calls are'} read on receivers whose declaration names ${classes.join(' or ')} of ${pkg} (${named}), with ${pkg} not installed: by the class the source writes, drawn heuristic.`,
        hint: `Install the service's dependencies and build again to read them by their types.`,
        symbol: pkg,
        meta: { package: pkg, classes, holders },
      });
    }
    return [...notes, ...this.#unread.values()];
  }
}
