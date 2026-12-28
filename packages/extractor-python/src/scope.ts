/**
 * What each name means at each point of a module (P435), without running it.
 *
 * A name is given its meaning where it is bound, by what the names in the
 * value meant there, in the order the statements run. So a later line never
 * reaches back, and an alias keeps what it was given. Where two ways through
 * the code bind a name differently, or only one of them binds it, the name has
 * more than one meaning, and the asker is told it is unread rather than handed
 * one of them.
 */
import { oneOf, UNREAD, type Meaning } from './meaning.js';
import { childrenOf, isStatement, walk, type Expression, type Statement } from './syntax/index.js';

export interface Binding {
  readonly meaning: Meaning;
}

const UNKNOWN: Binding = { meaning: UNREAD };
/** Bound by nothing on this way through: a program that asks for it stops there. */
const ABSENT: Binding = { meaning: UNREAD };

/** Past this many meanings a name has, one more changes nothing. */
const MANY = 8;

/** The names a target binds: `a`, `(a, b)`, `*rest`; an attribute or a subscript binds none. */
export const namesIn = (target: Expression): string[] => {
  switch (target.kind) {
    case 'name':
      return [target.id];
    case 'tuple':
    case 'list':
      return target.items.flatMap(namesIn);
    case 'starred':
      return namesIn(target.value);
    default:
      return [];
  }
};

/** What `from module import *` brings, where that is known. */
const STARRED: ReadonlyMap<string, readonly string[]> = new Map([['fastapi', ['FastAPI', 'APIRouter']]]);

/** The names an import binds, and what each is. */
export const importsOf = (statement: Statement): [name: string, path: string][] => {
  if (statement.kind === 'import') {
    // `import a.b` binds `a`, and `import a.b as c` binds the whole path.
    return statement.names.map(({ name, alias }) => {
      const [top = name] = name.split('.');
      return alias === undefined ? [top, top] : [alias, name];
    });
  }
  if (statement.kind !== 'from-import') return [];
  const dots = '.'.repeat(statement.level);
  const from = statement.module === '' ? dots : `${dots}${statement.module}.`;
  if (statement.star) return (STARRED.get(`${dots}${statement.module}`) ?? []).map((name) => [name, `${from}${name}`]);
  return statement.names.map(({ name, alias }) => [alias ?? name, `${from}${name}`]);
};

/** Every import of these statements, whatever branch it is in, the bodies of functions and classes left out. */
export const importsIn = (body: readonly Statement[]): readonly Statement[] =>
  body.flatMap((each) => {
    if (each.kind === 'import' || each.kind === 'from-import') return [each];
    return each.kind === 'function' || each.kind === 'class' ? [] : importsIn(childrenOf(each).filter(isStatement));
  });

/** Every name these statements bind, once for each time,the bodies of functions and classes left out. */
export const namesBoundIn = (body: readonly Statement[]): string[] =>
  body.flatMap((statement) => {
    const inside = childrenOf(statement);
    const walrus: string[] = [];
    walk(inside, (node) => {
      if (isStatement(node)) return false;
      if (node.kind === 'named') walrus.push(...namesIn(node.target));
      return true;
    });
    switch (statement.kind) {
      case 'import':
      case 'from-import':
        return importsOf(statement).map(([name]) => name);
      case 'function':
      case 'class':
        return [statement.name, ...walrus];
      case 'assignment':
        return statement.value === undefined ? walrus : [...statement.targets.flatMap(namesIn), ...walrus];
      case 'other':
        return statement.what === 'DeleteStatement' ? [...statement.children.flatMap(namesIn), ...walrus] : walrus;
      default: {
        const own =
          statement.kind === 'augmented' || statement.kind === 'for'
            ? namesIn(statement.target)
            : statement.kind === 'with'
              ? statement.items.flatMap(({ target }) => (target === undefined ? [] : namesIn(target)))
              : statement.kind === 'try'
                ? statement.handlers.flatMap(({ name }) => name ?? [])
                : statement.kind === 'match'
                  ? statement.cases.flatMap(({ pattern }) => capturesOf(pattern))
                  : [];
        return [...own, ...walrus, ...namesBoundIn(inside.filter(isStatement))];
      }
    }
  });

/** The names a `case` pattern captures. */
export const capturesOf = (pattern: Expression): string[] => {
  const names: string[] = [];
  walk([pattern], (node) => void (node.kind === 'name' && names.push(node.id)));
  return names;
};

/** The names a function of these statements declares `global` and gives a value: changed at a time no line says. */
export const changedElsewhere =(body: readonly Statement[]): Set<string> => {
  const changed = new Set<string>();
  walk(body, (node) => {
    if (node.kind !== 'function') return;
    const bound = new Set(namesBoundIn(node.body));
    walk(node.body, (inner) => {
      if (inner.kind !== 'other' || inner.what !== 'ScopeStatement') return;
      for (const child of inner.children) if (child.kind === 'name' && bound.has(child.id)) changed.add(child.id);
    });
  });
  return changed;
};

type Lookup = (name: string) => readonly Binding[] | undefined;

/** One body of names: a module's, a function's, a class's. */
export class Scope {
  readonly #changed: ReadonlySet<string>;
  readonly #ever = new Map<string, Binding[]>();
  readonly #stars: ((name: string) => boolean)[] = [];

  constructor(
    body: readonly Statement[],
    /** Where a name this body does not bind is looked for. */
    readonly outer: Lookup = () => undefined,
  ) {
    this.#changed = changedElsewhere(body);
  }

  /** An `import *` was here: it may have bound any name this holds for. */
  star(may: (name: string) => boolean): void {
    this.#stars.push(may);
  }

  /** What a name is before anything of this body bound it. */
  unbound(name: string): Binding {
    return this.#stars.some((may) => may(name)) ? UNKNOWN : ABSENT;
  }

  /** A binding as this scope keeps it. */
  kept(name: string, binding: Binding): readonly Binding[] {
    const all = this.#changed.has(name) ? [binding, UNKNOWN] : [binding];
    this.#ever.set(name, [...(this.#ever.get(name) ?? []).slice(0, MANY), ...all]);
    return all;
  }

  /**
   * What a name is to a function in this body, which runs at a time of its
   * own: everything it is ever bound to.
   */
  readonly later: Lookup = (name) => this.#ever.get(name) ?? this.outer(name);
}

/** The names at one point of a body. A branch works on a {@link fork}, and what it changed is joined back. */
export class Names {
  readonly #own = new Map<string, readonly Binding[]>();
  /** Set by a `raise` or a `return`: nothing after this point runs. */
  ended = false;

  constructor(
    readonly scope: Scope,
    readonly before?: Names,
  ) {}

  possible(name: string): readonly Binding[] | undefined {
    let at: Names | undefined = this;
    while (at !== undefined) {
      const found = at.#own.get(name);
      if (found !== undefined) return found;
      at = at.before;
    }
    return this.scope.outer(name);
  }

  bind(name: string, binding: Binding): void {
    this.#own.set(name, this.scope.kept(name, binding));
  }

  /** Binds a name that may keep what it had. */
  mayBind(name: string, binding: Binding): void {
    const had = this.possible(name) ?? [this.scope.unbound(name)];
    this.#own.set(name, union([...had, ...this.scope.kept(name, binding)]));
  }

  /** From here a name may also be something not read. */
  doubt(name: string): void {
    this.mayBind(name, UNKNOWN);
  }

  /** From here each name bound so far that this holds for may also be something not read. */
  doubtThose(may: (name: string) => boolean): void {
    const bound = new Set<string>();
    let at: Names | undefined = this;
    while (at !== undefined) {
      for (const name of at.#own.keys()) bound.add(name);
      at = at.before;
    }
    for (const name of bound) if (may(name)) this.doubt(name);
  }

  meaningOf(name: string): Meaning {
    const possible = this.possible(name) ?? [];
    const made = possible.flatMap((each) => (each === ABSENT ? [] : [each.meaning]));
    // Bound on one way through and by nothing on another: only an application is still that one.
    if (made.length < possible.length && !made.every((each) => each.kind === 'application')) return oneOf([...made, UNREAD]);
    return oneOf(made);
  }

  fork(): Names {
    return new Names(this.scope, this);
  }

  /** After these branches: what each left, and what was there where one bound nothing. */
  join(branches: readonly Names[]): void {
    const open = branches.filter((branch) => !branch.ended);
    if (open.length === 0) {
      this.ended = true;
      return;
    }
    for (const name of new Set(open.flatMap((branch) => [...branch.#own.keys()]))) {
      this.#own.set(name, union(open.flatMap((branch) => branch.possible(name) ?? [this.scope.unbound(name)])));
    }
  }

  /** A branch taken from anywhere inside another: a handler, from somewhere in its `try`. */
  forkFromWithin(branch: Names): Names {
    const out = this.fork();
    for (const name of branch.#own.keys()) {
      out.#own.set(name, union([...(this.possible(name) ?? [this.scope.unbound(name)]), ...(branch.possible(name) ?? [])]));
    }
    return out;
  }
}

const union = (bindings: readonly Binding[]): readonly Binding[] => {
  const all = [...new Set(bindings)];
  return all.length > MANY ? [...all.slice(0, MANY), UNKNOWN] : all;
};
