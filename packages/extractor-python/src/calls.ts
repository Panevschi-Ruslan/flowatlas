/**
 * The functions and methods of a service, and which calls which (P436).
 *
 * A call is drawn where what is called is known: by an import, by the class
 * something was made of, or by an annotation. Nothing is guessed from a name
 * alone; where a method of that name is in the service and what it is called on
 * was not read, a row says so.
 */
import type { GraphBuilder } from '@flowatlas/core';
import type { ClassInfo, Dependency, FunctionInfo, Meaning } from './meaning.js';
import type { Modules } from './modules.js';
import type { CallNote } from './notes.js';
import { isOfData, type Packages } from './packages.js';
import { lastOf } from './survey.js';
import { noteMessageCall } from './unread-messages.js';

export interface CallWriting {
  readonly service: string;
  readonly builder: GraphBuilder;
  readonly modules: Modules;
}

export type Target =
  | { readonly kind: 'function'; readonly info: FunctionInfo }
  | { readonly kind: 'outside'; readonly top: string; readonly path: string }
  /** Known, with nothing of this service behind it: a class with no `__init__`. */
  | { readonly kind: 'nothing' }
  | { readonly kind: 'unread' };

export class Calls {
  readonly #methods = new Map<string, FunctionInfo[]>();
  readonly #drawn = new Set<string>();
  readonly #over = new Map<string, readonly FunctionInfo[]>();

  constructor(
    private readonly calls: readonly { readonly file: string; readonly note: CallNote }[],
    functions: readonly FunctionInfo[],
    private readonly options: CallWriting,
    private readonly packages: Packages,
  ) {
    for (const info of functions) {
      if (info.owner === undefined) continue;
      const had = this.#methods.get(info.fn.name) ?? [];
      if (!had.some(({ id }) => id === info.id)) this.#methods.set(info.fn.name, [...had, info]);
    }
  }

  /** The node of a function, drawn when something is drawn to it or from it. */
  ensure({ id, owner, label, file, fn }: FunctionInfo): string {
    this.options.builder.addNode({ id, type: owner === undefined ? 'function' : 'method', label, repo: this.options.service, file, line: fn.line });
    return id;
  }

  /** What calling a thing runs. */
  targetOf(meaning: Meaning): Target {
    const { modules } = this.options;
    const all = modules.followAll(meaning);
    const [only] = all;
    if (only === undefined || all.length > 1) return { kind: 'unread' };
    // `users.get(…)` of a module of this service, whose name is that of a decorator.
    const found = modules.called(only);
    switch (found.kind) {
      case 'function':
        return { kind: 'function', info: found.info };
      case 'class':
        return this.#member(found.info, '__init__');
      case 'instance': {
        if (found.bound !== undefined) return this.targetOf(found.bound.of);
        const of = modules.follow(found.of);
        if (of.kind === 'class') return this.#member(of.info, '__call__');
        return of.kind === 'import' && modules.isOutside(of) ? { kind: 'outside', top: topOf(of.path), path: of.path } : { kind: 'unread' };
      }
      // `httpx.get(…)`, whose name is that of a decorator.
      case 'method': {
        const on = modules.follow(found.on);
        const of = on.kind === 'instance' ? modules.follow(on.of) : on;
        return of.kind === 'import' && modules.isOutside(of) ? { kind: 'outside', top: topOf(of.path), path: of.path } : { kind: 'unread' };
      }
      case 'import':
        return modules.isOutside(found) ? { kind: 'outside', top: topOf(found.path), path: found.path } : { kind: 'unread' };
      default:
        return { kind: 'unread' };
    }
  }

  #member(info: ClassInfo, name: string): Target {
    const member = this.options.modules.memberOf(info, name);
    if (member === undefined) return { kind: 'nothing' };
    return member.kind === 'function' ? { kind: 'function', info: member.info } : { kind: 'unread' };
  }

  /** The edges from a function to what its parameters depend on, and from that on. */
  dependencies(info: FunctionInfo): void {
    if (this.#drawn.has(info.id)) return;
    this.#drawn.add(info.id);
    for (const each of info.depends) this.depend(info, each);
  }

  /** The edge from a function to one thing it depends on. */
  depend(info: FunctionInfo, { on, file, line }: Dependency): void {
    const target = on === undefined ? undefined : this.targetOf(on);
    if (target?.kind !== 'function') return;
    this.#edge(info, target.info, { file, line, via: 'Depends' });
    this.dependencies(target.info);
  }

  #edge(from: FunctionInfo, to: FunctionInfo, { file, line, via, heuristic = false }: { readonly file: string; readonly line: number; readonly via?: string | undefined; readonly heuristic?: boolean }): void {
    this.options.builder.addEdge({
      from: this.ensure(from),
      to: this.ensure(to),
      type: 'calls',
      confidence: heuristic ? 'heuristic' : 'static',
      file,
      line,
      ...(via === undefined ? {} : { meta: { via } }),
    });
  }

  /** Draws every call that is known, and says how many went to other packages. */
  write(): Readonly<Record<string, number>> {
    const outside = new Map<string, number>();
    for (const { file, note } of this.calls) {
      if (note.raised === true || note.nameless === true) continue;
      const target = this.targetOf(note.callee);
      if (target.kind === 'outside') {
        outside.set(target.top, (outside.get(target.top) ?? 0) + 1);
        noteMessageCall(this.options, file, note, target.path);
      } else if (target.kind === 'function') {
        // Where nothing here says what it does, whoever is behind it may be a client.
        if (this.isOnlyDeclared(target.info)) noteMessageCall(this.options, file, note);
        this.#call(file, note, target.info);
      } else if (target.kind === 'unread') {
        if (note.on !== undefined && this.packages.receiver(note.on) === 'unread') noteMessageCall(this.options, file, note);
        this.#unread(file, note);
      }
    }
    for (const { note } of this.calls) if (this.options.builder.has(note.from.id)) this.dependencies(note.from);
    return Object.fromEntries([...outside].sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  #call(file: string, note: CallNote, info: FunctionInfo): void {
    const { from, line, via } = note;
    if (!isAbstract(info)) {
      this.#edge(from, info, { file, line, via });
      return;
    }
    const overriding = this.overriding(info);
    const [only] = overriding;
    if (only !== undefined && overriding.length === 1) {
      this.#edge(from, only, { file, line, via, heuristic: true });
      return;
    }
    this.#edge(from, info, { file, line, via });
    if (overriding.length < 2) return;
    this.#row(
      file,
      note,
      `${note.text} is abstract in ${info.owner?.name ?? 'its class'}, and ${overriding.length} classes here have one of their own: ${overriding.map(({ label }) => label).join(', ')}.`,
      'Annotate what it is called on with the class that is meant to make the edge visible.',
    );
  }

  /** Whether a method is abstract, or of a protocol, and no class here that is built on it has one of its own. */
  isOnlyDeclared(info: FunctionInfo): boolean {
    const isOfProtocol = info.owner?.bases.some((each) => {
      const base = this.options.modules.follow(each);
      return base.kind === 'import' && PROTOCOL.test(base.path);
    });
    return (isOfProtocol === true || isAbstract(info)) && this.overriding(info).length === 0;
  }

  methodsNamed(name: string): readonly FunctionInfo[] {
    return this.#methods.get(name) ?? [];
  }

  /** The methods of the classes built on the one a method is of, which may run in its place. */
  overriding({ fn, owner, id }: FunctionInfo): readonly FunctionInfo[] {
    if (owner === undefined || fn.name === '__init__') return [];
    const known = this.#over.get(id);
    if (known !== undefined) return known;
    const all = this.methodsNamed(fn.name).filter((each) => each.id !== id && each.owner !== undefined && !isAbstract(each) && this.#isBelow(each.owner, owner));
    this.#over.set(id, all);
    return all;
  }

  #isBelow(info: ClassInfo, above: ClassInfo, steps = 8): boolean {
    if (steps === 0) return false;
    return info.bases.some((each) => {
      const base = this.options.modules.follow(each);
      return base.kind === 'class' && (base.info.id === above.id || this.#isBelow(base.info, above, steps - 1));
    });
  }

  #unread(file: string, note: CallNote): void {
    if (note.on === undefined || !this.#methods.has(note.name)) return;
    const named = this.#methods.get(note.name) ?? [];
    // Only what may be an object of a class here is worth a word: no literal is, and no thing of another package.
    if (this.packages.receiver(note.on) !== 'unread') return;
    // `info.get("x")` is a dict far more often than one of the classes here with a `get`, unless its name says which.
    if (isOfData(note.name) && !named.some(({ owner }) => owner !== undefined && isNamedAfter(note.text, owner.name))) return;
    this.#row(file, note, `${note.text} is called in ${note.from.label}, and what it is called on was not read; ${this.#methods.get(note.name)?.[0]?.label ?? note.name} has that name.`, 'Annotate it with its class, repo: OrderRepo, to make the edge visible.');
  }

  #row(file: string, { line, from, text }: CallNote, message: string, hint: string): void {
    this.options.builder.addUnresolved({ file, line, reason: 'call-dynamic-receiver', level: 'info', message, hint, symbol: `${from.label} -> ${text}` });
  }
}

const PROTOCOL = /^typing(?:_extensions)?\.Protocol$/;

const topOf = (path: string): string => path.split('.')[0] ?? path;

/** Whether what a method is called on, as written, has the name of a class or a part of it: `self.order_repo.get` and `OrderRepo`. */
const isNamedAfter = (text: string, owner: string): boolean => {
  const [, on = ''] = /(\w+)(?:\(…?\))?\.\w+$/.exec(text) ?? [];
  const [a, b] = [on, owner].map((name) => name.replaceAll('_', '').toLowerCase()) as [string, string];
  return a.length > 2 && (b.includes(a) || a.includes(b));
};

/** `@abstractmethod`, or a body that only refuses to be called. */
const isAbstract = ({ marks, fn, owner }: FunctionInfo): boolean => {
  if (owner === undefined) return false;
  if (marks.includes('abstractmethod')) return true;
  const last = fn.body.at(-1);
  if (last?.kind !== 'other' || last.what !== 'RaiseStatement' || fn.body.length > 2) return false;
  const [raised] = last.children;
  return raised !== undefined && lastOf(raised.kind === 'call' ? raised.callee : raised) === 'NotImplementedError';
};
