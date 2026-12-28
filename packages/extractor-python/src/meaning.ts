/**
 * What a name, or an expression, can stand for (P435, P436), as far as a
 * reading that runs nothing can say it.
 */
import type { CallExpression, ClassStatement, Expression, FunctionStatement } from './syntax/index.js';

/** A route as registered, wherever that was: by a decorator on the function, by one kept in a name first, or by a call. */
export interface Registration {
  readonly on: Meaning;
  /** `get`, `api_route`, … */
  readonly method: string;
  /** `app.get`, as written. */
  readonly text: string;
  readonly path: Meaning;
  /** The path as a row spells it. */
  readonly pathText: string;
  readonly methods: { readonly read: readonly string[]; readonly all: boolean };
  /** `dependencies=[…]`, where the call has any. */
  readonly dependencies: Meaning | undefined;
  readonly call: CallExpression;
  readonly reads: Reads;
}

/** One application or router, told from the others by the call that made it and the time that ran. */
export interface Making {
  readonly kind: 'application' | 'router';
  readonly call: Expression;
  readonly file: string;
  readonly line: number;
  /** The name it was given first; empty before it has one. */
  name: string;
  /** What a router puts in front of every path of its own. */
  prefix: Meaning;
  readonly dependencies: Meaning | undefined;
  /** Whether its routes are of a class of their own, which may do anything before one is answered. */
  readonly ownRoutes: boolean;
  /** The functions it was made in that were read with nobody seen calling them. */
  readonly roots: readonly FunctionInfo[];
}

/** A function or a method, where it is defined. */
export interface FunctionInfo {
  readonly fn: FunctionStatement;
  readonly file: string;
  readonly id: string;
  /** `name`, `Class.name` or `outer.name`. */
  readonly label: string;
  readonly owner: ClassInfo | undefined;
  /** Whether a decorator stands on it that may hand back anything. */
  readonly decorated: boolean;
  /** Its decorators, each by the last of its name. */
  readonly marks: readonly string[];
  /** What the decorators are that may hand back anything. */
  readonly wrappers: readonly Meaning[];
  /** The same decorators, each with its place among all of them and what it was handed. */
  readonly decorations: readonly Decoration[];
  /** The function it is written in. */
  readonly outer: FunctionInfo | undefined;
  /** What a name around it stands for, the time it was defined. */
  readonly around: (name: string) => Meaning;
  readonly reads: Reads;
  /** What its parameters depend on. */
  readonly depends: readonly Dependency[];
  /** The same, of one of them. */
  readonly dependsOf: (parameter: string) => readonly Dependency[];
  /** The class its annotation says it gives back. */
  readonly returns: Meaning | undefined;
  /** Runs its body with what a call handed it, and says what comes back. */
  readonly run: (given: Given) => Meaning;
  /** For each call of it that was followed, the functions around that call with nobody seen calling them. */
  readonly callers: (readonly FunctionInfo[])[];
}

/** What a call hands over, `open` where a `*` or `**` hands more. */
export interface Handed {
  readonly placed: readonly Meaning[];
  readonly named: ReadonlyMap<string, Meaning>;
  readonly open: boolean;
}

/** A decorator above a function, as written. */
export interface Decoration {
  /** Its place above the function, the topmost first. */
  readonly place: number;
  readonly what: Meaning;
  readonly text: string;
  readonly line: number;
  /** What it was called with; absent where it is no call. */
  readonly handed?: Handed;
}

export interface Reads {
  readonly file: string;
  readonly of: (expression: Expression) => Meaning;
  readonly isFree: (name: string) => boolean;
  readonly isLocal: (name: string) => boolean;
}

export interface ClassInfo {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly id: string;
  readonly statement: ClassStatement;
  readonly bases: readonly Meaning[];
  /** What a name is in the body of the class, once all of it ran. */
  readonly member: (name: string) => Meaning | undefined;
  /** The fields of an object nobody was seen making. */
  readonly anyone: Fields;
  readonly reads: Reads;
}

/** What an object keeps under each name. */
export type Fields = Map<string, Meaning>;

/** Where a call is made from. */
export interface Calling {
  readonly roots: readonly FunctionInfo[];
  readonly depth: number;
  readonly conditional: boolean;
}

/** What a call hands a function. `open` where a `*` or `**` hands it more. */
export interface Given {
  readonly self: Meaning | undefined;
  readonly placed: readonly Meaning[];
  readonly named: ReadonlyMap<string, Meaning>;
  readonly open: boolean;
  readonly by: Calling;
}

/** `Depends(…)`, as written somewhere. */
export interface Dependency {
  /** What it is handed; absent where the annotation beside it says. */
  readonly on: Meaning | undefined;
  /** `Security(…)`. */
  readonly security: boolean;
  /** What it is handed, as written. */
  readonly text: string;
  readonly file: string;
  readonly line: number;
  readonly asked?: { readonly value: Expression; readonly reads: Reads };
}

/** Where a thing was made, and the name it was given there. */
export interface Site {
  readonly file: string;
  readonly line: number;
  readonly call?: CallExpression;
  name: string;
}

export type Meaning =
  /** A dotted path, a relative one with its dots in front, as the file it is imported in says it. */
  | { readonly kind: 'import'; readonly path: string; readonly file: string }
  /** One application; each of several where more than one call may have made it. */
  | { readonly kind: 'application'; readonly made: readonly Making[] }
  /** An application inside a middleware that changes no address. */
  | { readonly kind: 'around'; readonly made: readonly Making[] }
  | { readonly kind: 'router'; readonly made: readonly Making[] }
  /** The list of routes an application or a router keeps. */
  | { readonly kind: 'routes' }
  /** `own` are the methods it defines itself; `open` where it is built on something that may have more. */
  | { readonly kind: 'class'; readonly own: ReadonlySet<string>; readonly open: boolean; readonly info: ClassInfo }
  /** `typed` where only an annotation says so. `handed` is what it was made with, by name. */
  | {
      readonly kind: 'instance';
      readonly of: Meaning;
      readonly fields?: Fields;
      readonly site?: Site;
      readonly handed?: ReadonlyMap<string, Meaning>;
      readonly typed?: true;
      /** What an exception of the framework was made to answer with. */
      readonly status?: Meaning;
      /** `partial(check, "admin")`: the function, and what it is handed already. */
      readonly bound?: Handed & { readonly of: Meaning };
    }
  /** What an object keeps under a name, asked before it was known. */
  | { readonly kind: 'field'; readonly on: Meaning; readonly name: string }
  /** A method that registers routes, not called yet. */
  | { readonly kind: 'method'; readonly on: Meaning; readonly name: string; readonly text: string }
  | { readonly kind: 'registration'; readonly registration: Registration }
  /**
   * `registers` where its body has a way to register a route, which it may give
   * back; `gives` is the place of the parameter that is all it ever gives back.
   */
  | { readonly kind: 'function'; readonly registers: boolean; readonly gives?: number; readonly info: FunctionInfo; readonly self?: Meaning }
  /** `super()` in a method. */
  | { readonly kind: 'super'; readonly of: ClassInfo; readonly self: Meaning | undefined }
  /** `assumed` names the settings that may put another text in its place. */
  | { readonly kind: 'text'; readonly text: string; readonly assumed?: readonly string[] }
  /** Text put together of parts, one of which was not read when it was. */
  | { readonly kind: 'sum'; readonly parts: readonly Meaning[] }
  /** A list, a tuple or a set written out; `whole` where nothing else can be in it. */
  | { readonly kind: 'sequence'; readonly items: readonly Meaning[]; readonly whole: boolean; readonly fixed: boolean }
  | { readonly kind: 'table'; readonly entries: readonly (readonly [key: Meaning, value: Meaning])[]; readonly whole: boolean }
  | { readonly kind: 'depends'; readonly dependency: Dependency }
  /** `Annotated[T, …]`. */
  | { readonly kind: 'annotated'; readonly type: Meaning | undefined; readonly depends: readonly Dependency[] }
  /** A whole number; each of several where a condition says which. */
  | { readonly kind: 'number'; readonly values: readonly number[] }
  /** Known not to be the framework's: `None`, a thing of a library that is something else. `said` is a constant as written, `among` as below. */
  | { readonly kind: 'other'; readonly among?: readonly Meaning[]; readonly said?: string }
  /** `among` are the things it is one of, where a condition says which. */
  | { readonly kind: 'unread'; readonly among?: readonly Meaning[] };

export const UNREAD: Extract<Meaning, { kind: 'unread' }> = { kind: 'unread' };
export const OTHER: Extract<Meaning, { kind: 'other' }> = { kind: 'other' };

const PLAIN: ReadonlySet<Meaning['kind']> = new Set(['other', 'number', 'text', 'sum', 'sequence', 'table', 'depends', 'annotated']);

/** Whether a thing is a plain value, which registers no route. */
export const isPlain = ({ kind }: Meaning): boolean => PLAIN.has(kind);

const NAMED_STATUS: Readonly<Record<string, number>> = { UNAUTHORIZED: 401, FORBIDDEN: 403 };

/** The numbers a thing is, a status of the framework or of Python by its name included. One of Python's that is neither 401 nor 403 is only told from those. */
export const numbersOf = (meaning: Meaning): readonly number[] | undefined => {
  if (meaning.kind === 'number') return meaning.values;
  if (meaning.kind !== 'import') return undefined;
  const [, ours] = /^(?:fastapi|starlette)\.status\.(?:HTTP|WS)_(\d+)_\w+$/.exec(meaning.path) ?? [];
  if (ours !== undefined) return [Number(ours)];
  const [, name] = /^http\.HTTPStatus\.([A-Z_]+)(?:\.value)?$/.exec(meaning.path) ?? [];
  return name === undefined ? undefined : [NAMED_STATUS[name] ?? 0];
};

const areSame = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((each) => b.includes(each));

const isSame = (a: Meaning, b: Meaning): boolean => {
  if (a === b) return true;
  switch (a.kind) {
    case 'other':
      return b.kind === 'other' && a.said === b.said;
    case 'import':
      return b.kind === 'import' && a.path === b.path && a.file === b.file;
    case 'text':
      return b.kind === 'text' && a.text === b.text;
    case 'number':
      return b.kind === 'number' && areSame(a.values, b.values);
    case 'class':
      return b.kind === 'class' && a.info === b.info;
    case 'instance':
      return b.kind === 'instance' && a.fields === undefined && b.fields === undefined && isSame(a.of, b.of);
    case 'field':
      return b.kind === 'field' && a.name === b.name && isSame(a.on, b.on);
    case 'application':
    case 'router':
      return b.kind === a.kind && areSame(a.made, b.made);
    default:
      return false;
  }
};

/** Things past this many are not told apart. */
const MAX_AMONG = 8;

/** The things a condition chooses from; the thing itself where none does. */
export const amongOf = (meaning: Meaning): readonly Meaning[] => ('among' in meaning && meaning.among !== undefined ? meaning.among : [meaning]);

const together = (all: readonly Meaning[]): { readonly among?: readonly Meaning[] } => {
  const among: Meaning[] = [];
  for (const each of all.flatMap(amongOf)) if (!among.some((had) => isSame(had, each))) among.push(each);
  return among.length > MAX_AMONG ? {} : { among };
};

/** The one thing several may be: nothing read where they differ, unless they are all applications, or all plain values. */
export const oneOf = (all: readonly Meaning[]): Meaning => {
  const [first, ...rest] = all;
  if (first === undefined) return UNREAD;
  if (rest.every((each) => isSame(first, each))) return first;
  // `app` made one way in production and another at home is the application, whichever it is.
  if (all.every((each) => each.kind === 'application')) {
    return { kind: 'application', made: [...new Set(all.flatMap((each) => ('made' in each ? each.made : [])))] };
  }
  const numbers = all.map(numbersOf);
  if (numbers.every((each) => each !== undefined)) return { kind: 'number', values: [...new Set(numbers.flat())] };
  if (all.every(isPlain)) return all.some((each) => each.kind === 'sequence' || each.kind === 'depends' || 'among' in each) ? { ...OTHER, ...together(all) } : OTHER;
  // One of several, but a way to register a route is one of them, and that is not to be lost.
  for (const each of all) {
    if (each.kind === 'method') return { ...each, on: UNREAD };
    if (each.kind === 'registration') return { kind: 'registration', registration: { ...each.registration, on: UNREAD } };
  }
  return { ...UNREAD, ...together(all) };
};

/** The same list or table, where something nobody can follow may have changed what is in it. */
export const loosened = (meaning: Meaning): Meaning =>
  meaning.kind === 'table' || (meaning.kind === 'sequence' && !meaning.fixed) ? { ...meaning, whole: false } : meaning;
