/** What a walk of a module notes on its way (P435, P436), to be written once every module was walked. */
import type { Catching } from './catching.js';
import type { FunctionInfo, Meaning, Registration } from './meaning.js';
import type { Expression, FunctionStatement, Position } from './syntax/index.js';

interface At {
  readonly at: Position;
  /** Its place in the order everything ran in. */
  readonly order: number;
  /** The functions around it that were read with nobody seen calling them. */
  readonly roots: readonly FunctionInfo[];
  /** Under an `if`, a `try`, a loop or a `match`: it may not run. */
  readonly conditional: boolean;
}

/** A route: what it is registered as, and what answers it. */
export interface RouteNote extends At {
  readonly kind: 'route';
  readonly registration: Registration;
  /** A function or a method; anything else is a handler that was not read. */
  readonly handler: Meaning;
  /** The handler as written. */
  readonly answers: string;
  /** The place of its decorator above the function: only what stands below it is around what answers. */
  readonly place?: number;
}

/** A call that serves an application, or the routes of a router, under an address of its own. */
export interface JoinNote extends At {
  readonly kind: 'join';
  /** `include_router`, whose argument is hardly ever an application, or `mount`. */
  readonly how: 'include_router' | 'mount' | 'host';
  /** What it is served under, where the call says. */
  readonly under?: { readonly meaning: Meaning; readonly expression: Expression };
  readonly handed: readonly { readonly meaning: Meaning; readonly expression: Expression }[];
  readonly prefix: Meaning;
  readonly dependencies: Meaning | undefined;
  /** The function the call is in. */
  readonly within: FunctionStatement | undefined;
  readonly text: string;
  /** The call itself is made elsewhere, with who knows what: `partial(app.mount, path)`. */
  readonly open?: true;
  /** What else is wrong with it, said by a row of its own. */
  readonly said?: true;
}

/** A name given what a call made of the application it was. */
export interface WrapNote extends At {
  readonly kind: 'wrap';
  readonly meanings: readonly Meaning[];
  readonly by: string;
}

/** A decorator that is a name of another module, or a function, which may give a route's. `addressed` where it is handed an address. */
export interface ImportedNote extends At {
  readonly kind: 'imported';
  readonly meaning: Meaning;
  readonly symbol: string;
  readonly addressed: boolean;
}

/** Something shaped like a route, or a call that registers some, that is not followed. */
export interface RowNote extends At {
  readonly kind: 'row';
  readonly on: Meaning;
  readonly method: string;
  readonly symbol: string;
  readonly why: string;
  readonly join?: JoinNote;
}

/** A router handed to a call that is not followed, which may include it. */
export interface HandedNote extends At {
  readonly kind: 'handed';
  readonly meanings: readonly Meaning[];
  readonly by: string;
}

/** Something installed in front of every route of an application. */
export interface MiddlewareNote extends At {
  readonly kind: 'middleware';
  readonly on: Meaning;
  readonly what: Meaning;
  /** As written: `app.add_middleware`. */
  readonly source: string;
  readonly text: string;
}

export type Note = RouteNote | JoinNote | WrapNote | ImportedNote | RowNote | HandedNote | MiddlewareNote;

/** A call written in a function. */
export interface CallNote {
  readonly from: FunctionInfo;
  readonly callee: Meaning;
  /** What the method is called on, where it is one. */
  readonly on: Meaning | undefined;
  /** As written. */
  readonly text: string;
  readonly name: string;
  readonly line: number;
  /** How it is handed over, where it is not called there: `add_task`. */
  readonly via?: string;
  /** `raise unauthorized` and `raise Unauthorized()`: what is raised is `callee`, and a call of it has a note of its own. */
  readonly raised?: true;
  /** What is raised, where it is one of Python's own. */
  readonly builtIn?: string;
  /** The call, or what is raised, as written; absent where nobody wrote it. */
  readonly written?: Expression;
  /** It runs once the handler has: after a `yield`. */
  readonly after?: true;
  /** What may stop an exception raised here, the nearest first. */
  readonly within: readonly Catching[];
  /** What is called has no name to say in a row or to draw an edge by: `checks[kind](token)`. */
  readonly nameless?: true;
}

/** A thing used in a way that may run a method nobody wrote a call of: by an operator, a test, a loop, or a property by its `name`. */
export interface TouchNote {
  readonly from: FunctionInfo;
  readonly on: Meaning;
  readonly name?: string;
  readonly after: boolean;
}
