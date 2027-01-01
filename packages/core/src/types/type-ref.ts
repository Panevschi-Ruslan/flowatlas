/**
 * Type references.
 *
 * A reference is a string, because it has to travel inside a graph that stays
 * readable and small. Anything with a name lives in the registry once and is
 * referenced by id; everything else is written out in place.
 *
 * Grammar:
 *
 *   ref         := union
 *   union       := intersection ( '|' intersection )*
 *   intersection:= postfix ( '&' postfix )*
 *   postfix     := primary ( '[]' )*
 *   primary     := '(' ref ')'
 *                | '[' place ( ',' place )* ']'              tuple; place := '...'? ref
 *                | '{' field ( ';' field )* '}'              inline object
 *                | "'" text "'" | number | 'true' | 'false'  literal
 *                | 'type:' <repo> '#' <Name> ( '<' args '>' )?
 *                | name ( '<' args '>' )?                    primitive or generic
 *   field       := key '?'? ':' ref
 *   key         := name | quoted
 *   quoted      := "'" ( text | '\' any )* "'"
 *
 * Primitives are written verbatim. A promise never appears: an asynchronous
 * return is unwrapped before it is recorded.
 *
 * A key is quoted whenever it is not a name, and that rule exists because the
 * writer used to emit keys as they were written and the reader refused them.
 * An object with a key of `<=` is ordinary in anything that carries a rule or a
 * filter as data — `{ '<=': number }` is one JsonLogic operator — and such a
 * type reached the registry as `{<=:number}`, which is text this grammar cannot
 * read. Nothing noticed until a dependency declared one and every command that
 * parses a reference threw on it. So the two halves are written against one
 * another here: `formatFieldKey` quotes exactly what `#name` could not read
 * back, and a property test over the writer's own output holds them to it.
 *
 * Quoted text carries a backslash escape, for the same reason: without one
 * there is no way to write a key or a literal containing a quote. The cost is
 * that a backslash in text written before this change reads as an escape now.
 * That is the one direction the change is not backwards compatible in, and it
 * is the narrow one: a literal type whose value contains a backslash.
 */

export type TypeRef = string;

export const PRIMITIVES = [
  'string',
  'number',
  'boolean',
  'bigint',
  'symbol',
  'null',
  'undefined',
  'void',
  'any',
  'unknown',
  'never',
  'Date',
  'Buffer',
  'object',
] as const;

export type PrimitiveName = (typeof PRIMITIVES)[number];

const PRIMITIVE_SET: ReadonlySet<string> = new Set(PRIMITIVES);

export const isPrimitiveName = (name: string): name is PrimitiveName => PRIMITIVE_SET.has(name);

export interface TypeRefField {
  name: string;
  optional: boolean;
  type: TypeRefAst;
}

export type TypeRefAst =
  | { kind: 'primitive'; name: string }
  | { kind: 'literal'; value: string | number | boolean }
  | { kind: 'id'; id: string; args?: TypeRefAst[] }
  | { kind: 'array'; element: TypeRefAst }
  | { kind: 'union'; members: TypeRefAst[] }
  | { kind: 'intersection'; members: TypeRefAst[] }
  /** `rest` is the place that may be taken any number of times, `X` of `[string,...X[]]`. */
  | { kind: 'tuple'; elements: TypeRefAst[]; rest?: number }
  | { kind: 'generic'; name: string; args: TypeRefAst[] }
  | { kind: 'object'; fields: TypeRefField[] };

export class TypeRefParseError extends Error {
  readonly ref: string;
  readonly position: number;

  constructor(ref: string, position: number, message: string) {
    super(`${message} at ${position} in ${JSON.stringify(ref)}`);
    this.name = 'TypeRefParseError';
    this.ref = ref;
    this.position = position;
  }
}

/** Characters that end an unquoted name or id. */
const DELIMITERS = new Set([...'<>,;:?[]{}|&()', ' ', '\t', '\n']);

/**
 * A registry id inside other text, the way the parser reads one: up to a
 * delimiter, and after `@` (the declaring file) a non-empty `(..)` or `[..]` as
 * part of the path, so a route folder never cuts the id short while an empty
 * `[]` stays the array postfix. A fresh global expression each call, because
 * one carries `lastIndex` between uses.
 */
export const typeIdPattern = (): RegExp =>
  /type:[^\s"',;()[\]{}<>|&#]+(?:#[^\s"',;()[\]{}<>|&@]*(?:@(?:[^\s"',;()[\]{}<>|&]|\([^()\s]+\)|\[[^[\]\s]+\])+)?)?/g;

class Parser {
  readonly #text: string;
  #at = 0;

  constructor(text: string) {
    this.#text = text;
  }

  parse(): TypeRefAst {
    const value = this.#union();
    this.#skip();
    if (this.#at < this.#text.length) this.#fail('unexpected trailing text');
    return value;
  }

  #fail(message: string): never {
    throw new TypeRefParseError(this.#text, this.#at, message);
  }

  #skip(): void {
    while (this.#at < this.#text.length && /\s/.test(this.#text[this.#at] ?? '')) this.#at += 1;
  }

  #peek(): string | undefined {
    this.#skip();
    return this.#text[this.#at];
  }

  #eat(char: string): boolean {
    if (this.#peek() === char) {
      this.#at += 1;
      return true;
    }
    return false;
  }

  #expect(char: string): void {
    if (!this.#eat(char)) this.#fail(`expected ${JSON.stringify(char)}`);
  }

  /**
   * Text between quotes, with the escapes undone.
   *
   * One reading for both places quotes appear — a string literal and a key that
   * is not a name — because they are the same lexeme and two readings of it
   * would differ the first time one of them was changed.
   */
  #quoted(): string {
    this.#at += 1;
    let out = '';
    for (;;) {
      const char = this.#text[this.#at];
      if (char === undefined) this.#fail('unterminated quoted text');
      this.#at += 1;
      if (char === "'") return out;
      if (char !== '\\') {
        out += char;
        continue;
      }
      const escaped = this.#text[this.#at];
      if (escaped === undefined) this.#fail('unterminated escape');
      this.#at += 1;
      out += escaped;
    }
  }

  #union(): TypeRefAst {
    const members = [this.#intersection()];
    while (this.#eat('|')) members.push(this.#intersection());
    return members.length === 1 ? (members[0] as TypeRefAst) : { kind: 'union', members };
  }

  #intersection(): TypeRefAst {
    const members = [this.#postfix()];
    while (this.#eat('&')) members.push(this.#postfix());
    return members.length === 1 ? (members[0] as TypeRefAst) : { kind: 'intersection', members };
  }

  #postfix(): TypeRefAst {
    let value = this.#primary();
    for (;;) {
      const save = this.#at;
      if (!this.#eat('[')) break;
      if (!this.#eat(']')) {
        this.#at = save;
        break;
      }
      value = { kind: 'array', element: value };
    }
    return value;
  }

  #args(): TypeRefAst[] {
    const args = [this.#union()];
    while (this.#eat(',')) args.push(this.#union());
    this.#expect('>');
    return args;
  }

  #name(): string {
    this.#skip();
    const start = this.#at;
    while (this.#at < this.#text.length && !DELIMITERS.has(this.#text[this.#at] ?? '')) {
      this.#at += 1;
    }
    if (this.#at === start) this.#fail('expected a name');
    return this.#text.slice(start, this.#at);
  }

  /**
   * A registry id, read as one token.
   *
   * It contains a colon, which otherwise separates a field name from its type,
   * so it cannot be read by the general name rule.
   */
  #typeId(): string | undefined {
    this.#skip();
    if (!this.#text.startsWith('type:', this.#at)) return undefined;
    this.#at += 'type:'.length;
    const start = this.#at;
    // After `@` the id names the declaring file (two types of one name), and a
    // path may hold brackets: a route folder `(app)` or `[id]`. Inside the file
    // part a balanced `(..)` or `[..]` is part of the id; an empty `[]` at the
    // top is the array postfix, never a folder, and ends it.
    // (An `@` before the `#` is a scoped package's, `type:@scope/pkg#Name`.)
    let named = false;
    let inFile = false;
    let depth = 0;
    while (this.#at < this.#text.length) {
      const char = this.#text[this.#at] ?? '';
      if (char === '#') named = true;
      if (char === '@' && named) inFile = true;
      if (inFile && (char === '(' || char === '[')) {
        if (depth === 0 && char === '[' && this.#text[this.#at + 1] === ']') break;
        depth += 1;
      } else if (inFile && depth > 0 && (char === ')' || char === ']')) {
        depth -= 1;
      } else if (DELIMITERS.has(char)) {
        break;
      }
      this.#at += 1;
    }
    if (this.#at === start) this.#fail('expected a type id');
    return `type:${this.#text.slice(start, this.#at)}`;
  }

  #primary(): TypeRefAst {
    const next = this.#peek();
    if (next === undefined) this.#fail('unexpected end');

    if (next === '(') {
      this.#at += 1;
      const inner = this.#union();
      this.#expect(')');
      return inner;
    }

    if (next === '[') {
      this.#at += 1;
      const elements: TypeRefAst[] = [];
      let rest: number | undefined;
      const place = (): void => {
        this.#skip();
        const isRest = this.#text.startsWith('...', this.#at);
        if (isRest) this.#at += 3;
        const element = this.#union();
        if (isRest) rest = elements.length;
        elements.push(isRest && element.kind === 'array' ? element.element : element);
      };
      if (!this.#eat(']')) {
        place();
        while (this.#eat(',')) place();
        this.#expect(']');
      }
      return { kind: 'tuple', elements, ...(rest === undefined ? {} : { rest }) };
    }

    if (next === '{') {
      this.#at += 1;
      const fields: TypeRefField[] = [];
      if (!this.#eat('}')) {
        for (;;) {
          // A key the writer had to quote, or a bare name. Asked in this order
          // because a quote can never open a name: `formatFieldKey` quotes every
          // key that starts with one, so a key read here as quoted text was
          // written as quoted text.
          const name = this.#peek() === "'" ? this.#quoted() : this.#name();
          const optional = this.#eat('?');
          this.#expect(':');
          fields.push({ name, optional, type: this.#union() });
          if (this.#eat(';') || this.#eat(',')) {
            if (this.#peek() === '}') break;
            continue;
          }
          break;
        }
        this.#expect('}');
      }
      return { kind: 'object', fields };
    }

    if (next === "'") return { kind: 'literal', value: this.#quoted() };

    if (/[0-9-]/.test(next)) {
      const start = this.#at;
      this.#at += 1;
      while (this.#at < this.#text.length && /[0-9._eE+-]/.test(this.#text[this.#at] ?? '')) {
        this.#at += 1;
      }
      return { kind: 'literal', value: Number(this.#text.slice(start, this.#at)) };
    }

    const id = this.#typeId();
    if (id !== undefined) {
      if (this.#eat('<')) return { kind: 'id', id, args: this.#args() };
      return { kind: 'id', id };
    }

    const name = this.#name();
    if (name === 'true') return { kind: 'literal', value: true };
    if (name === 'false') return { kind: 'literal', value: false };

    if (this.#eat('<')) return { kind: 'generic', name, args: this.#args() };
    if (isPrimitiveName(name)) return { kind: 'primitive', name };
    // A name with no arguments that is not a primitive is still a name; keeping
    // it verbatim beats losing it.
    return { kind: 'primitive', name };
  }
}

/**
 * An object written with no fields: `{}` in the code, sent as it is (R243).
 * `object` is one nothing is known of, and `{}` any value that is not null.
 */
export const EMPTY_OBJECT_REF = 'Record<string,never>';

export const isEmptyObject = (ast: TypeRefAst): boolean =>
  ast.kind === 'generic' && ast.name === 'Record' && ast.args.length === 2 && ast.args[1]?.kind === 'primitive' && ast.args[1].name === 'never';

export const parseTypeRef = (ref: TypeRef): TypeRefAst => new Parser(ref).parse();

const needsParens = (ast: TypeRefAst): boolean =>
  ast.kind === 'union' || ast.kind === 'intersection';

/** Text between quotes, with a backslash in front of anything that would end it. */
const quoteText = (value: string): string => `'${value.replace(/[\\']/g, '\\$&')}'`;

/**
 * A key the reader can read back, which is not always the key as it was written.
 *
 * A name is anything `#name` will read as one: a run of characters holding none
 * of the grammar's delimiters, no whitespace, and no quote — a quote is excluded
 * because a key that merely began with one would otherwise be written bare and
 * read back as quoted text, which is the same bug in the other direction.
 * Everything else is quoted, and that is most of what a rule engine, a query
 * language or a header map declares: `<=`, `$in`, `a.b`, `content-type`, the
 * empty string.
 */
const PLAIN_KEY = /^[^<>,;:?[\]{}|&()'\\\s]+$/;

export const formatFieldKey = (name: string): string =>
  PLAIN_KEY.test(name) ? name : quoteText(name);

export const formatTypeRef = (ast: TypeRefAst): TypeRef => {
  switch (ast.kind) {
    case 'primitive':
      return ast.name;
    case 'literal':
      return typeof ast.value === 'string' ? quoteText(ast.value) : String(ast.value);
    case 'id':
      return ast.args === undefined || ast.args.length === 0
        ? ast.id
        : `${ast.id}<${ast.args.map(formatTypeRef).join(',')}>`;
    case 'array': {
      const inner = formatTypeRef(ast.element);
      return needsParens(ast.element) ? `(${inner})[]` : `${inner}[]`;
    }
    case 'union':
      return ast.members.map(formatTypeRef).join('|');
    case 'intersection':
      // `(Card|Cash)&Paid` without them is `Card`, or `Cash` with what `Paid` has.
      return ast.members.map((member) => (member.kind === 'union' ? `(${formatTypeRef(member)})` : formatTypeRef(member))).join('&');
    case 'tuple':
      return `[${ast.elements.map((element, at) => (at === ast.rest ? `...${formatTypeRef({ kind: 'array', element })}` : formatTypeRef(element))).join(',')}]`;
    case 'generic':
      return `${ast.name}<${ast.args.map(formatTypeRef).join(',')}>`;
    case 'object':
      return `{${ast.fields
        .map(
          (field) =>
            `${formatFieldKey(field.name)}${field.optional ? '?' : ''}:${formatTypeRef(field.type)}`,
        )
        .join(';')}}`;
  }
};

/**
 * The shape that is known of an open one: `{name:string}`, of `{name:string}&object` (R239).
 * For who asks which fields there are; who asks which there are not has to look at the whole.
 */
export const knownPartOf = (ast: TypeRefAst): TypeRefAst => {
  if (ast.kind !== 'intersection') return ast;
  const known = ast.members.filter((member) => member.kind !== 'primitive' || (member.name !== 'object' && member.name !== 'unknown'));
  return known.length === 1 ? (known[0] as TypeRefAst) : ast;
};

/** Every registry id a reference mentions, at any depth. */
export const idsOfTypeRef = (ast: TypeRefAst, out: string[] = []): string[] => {
  switch (ast.kind) {
    case 'id':
      out.push(ast.id);
      for (const argument of ast.args ?? []) idsOfTypeRef(argument, out);
      break;
    case 'array':
      idsOfTypeRef(ast.element, out);
      break;
    case 'union':
    case 'intersection':
      for (const member of ast.members) idsOfTypeRef(member, out);
      break;
    case 'tuple':
      for (const element of ast.elements) idsOfTypeRef(element, out);
      break;
    case 'generic':
      for (const argument of ast.args) idsOfTypeRef(argument, out);
      break;
    case 'object':
      for (const field of ast.fields) idsOfTypeRef(field.type, out);
      break;
    default:
      break;
  }
  return out;
};
