import { PARAM_PLACEHOLDER } from './ids.js';
import { isOfASecret, isSecretLike, isSecretUnder, looksSecret } from './setting-files.js';

/**
 * The values code writes for what is named as a secret, taken out of a text
 * (R249): `?token=secret` in an address, `'x-api-key': 'secret'` among the
 * headers of a request, `config.get('DB_PASS', 'secret')`.
 *
 * The name stays, since it is what a request is held against a route by, and
 * `…` stands where the value was. Which name says so is the one list settings
 * go by ({@link looksSecret}); `?page=1` and `accept: 'text/csv'` stay as they
 * are written, and so does a value that is code (`?token=${token}`), which
 * gives nothing away.
 *
 * Only what is written next to its name is known to be a secret. A field of an
 * object that is no header, no query and no `auth` (`{ password: 'secret' }`) is left,
 * because most fields so named hold the name of something: a queue's `key`,
 * the `token` something is provided under.
 */

/** What stands where a value was. */
const LEFT_OUT = '…';

/** A value that is a place for one: a value of the code, a parameter, a variable of a shell. */
const PLACES = new RegExp(
  String.raw`^(?:${PARAM_PLACEHOLDER}|…|\$\{[^'"\x60{}]*\}|\{\{?[\w.$ -]*\}?\}|<[\w .-]+>|%[sdv]|\*|\$[A-Z_][A-Z0-9_]*|\u0000[\ue000-\uf8ff]?)+$`,
);

const isPlace = (value: string): boolean => value === '' || PLACES.test(value);

const isQuote = (char: string | undefined): boolean => char === "'" || char === '"' || char === '`';

/** Asked at every letter, so compared and not looked up. */
const isOpening = (char: string): boolean => char === '(' || char === '[' || char === '{';
const isClosing = (char: string): boolean => char === ')' || char === ']' || char === '}';

/** What a value written in a type is,`authorization: string`: no value. */
const TYPE_WORD = /^(?:string|number|boolean|bigint|symbol|undefined|unknown|any|null|never|object|void|true|false)\b/i;

/** How much of the code before a text says what it is there for. */
const BEFORE_A_TEXT = 60;
/** The most of a text one value is looked through for its end, and the most pieces joined with `+`. */
const LOOKED_AT = 4000;
/** How far before an argument its call is looked for. */
const A_LONG_CALL = 2000;
/** How far the code around a name is looked through for what it belongs to. */
const NEAR = 400;
const PIECES_JOINED = 32;

/** The headers that sign a request in and are named by no word of the list. */
const SIGNS_IN = /^(?:(?:proxy-)?authorization|x-auth|(?:set-)?cookie)$/i;

/** What says how an `Authorization` is written, with the secret after it; those that write several things after it. */
const ONE_AFTER = /^(?:bearer|basic|token|api-?key|key|jwt|negotiate|dpop)\s+/i;
const SEVERAL_AFTER = /^(?:digest|oauth|hawk|hmac|signature|[\w-]*hmac[\w-]*)\s+/i;

/** A name that is a header's wherever it stands, and no service's. */
const IS_A_HEADER = /^x-|(?:^|-)(?:api-?key|(?:auth|access)-?token|signature)$/i;

const isHeader = (name: string): boolean => SIGNS_IN.test(name) || (name.includes('-') && looksSecret(name));

/** A stretch of the text that is left out. */
interface Left {
  readonly from: number;
  readonly end: number;
}

/** A text without the stretches that are left out, given in the order they stand in. */
const without = (text: string, left: readonly Left[]): string => {
  let out = '';
  let done = 0;
  for (const { from, end } of left) {
    if (from < done) continue;
    // As many lines as before: an answer shows a part of a file by its lines.
    out += text.slice(done, from) + LEFT_OUT + text.slice(from, end).replace(/[^\n]+/g, '');
    done = end;
  }
  return left.length === 0 ? text : out + text.slice(done);
};

const isEscaped = (text: string, at: number): boolean => {
  let slashes = 0;
  while (text[at - 1 - slashes] === '\\') slashes += 1;
  return slashes % 2 === 1;
};

/** Just after the `}` of the `${` at `from`, or the end of its line where none closes it. */
const holeEnd = (text: string, from: number): number => {
  const most = Math.min(text.length, from + LOOKED_AT);
  let depth = 0;
  let line = -1;
  for (let at = from + 1; at < most; at += 1) {
    const char = text[at];
    if (char === '{') depth += 1;
    else if (char === '}' && (depth -= 1) === 0) return at + 1;
    else if (char === '\n' && line === -1) line = at;
  }
  return line === -1 ? most : line;
};

/** What opened the quotes a place stands in: the quote, and whether it is one written inside another's text (`\"`). */
interface Opened {
  readonly quote: string;
  readonly escaped: boolean;
  /** Whether three of it open the text, `"""`: then three close it, and it goes over lines. */
  readonly isTriple?: boolean;
}

/** The end of a quoted text whose content starts at `from`: where its closing quote is (its `\` for an escaped one), or the end of the text. */
const contentEnd = (text: string, from: number, opened: Opened): number => {
  const most = Math.min(text.length, from + LOOKED_AT);
  if (opened.isTriple === true) {
    for (let at = from; at < most; at += 1) {
      if (text[at] === '\\') at += 1;
      else if (text[at] === opened.quote && text[at + 1] === opened.quote && text[at + 2] === opened.quote) return at;
    }
    return most;
  }
  for (let at = from; at < most; at += 1) {
    const char = text[at];
    if (char === '$' && opened.quote === '`' && text[at + 1] === '{') at = holeEnd(text, at) - 1;
    else if (char === '\\') {
      if (opened.escaped && isQuote(text[at + 1])) return at;
      at += 1;
    } else if (opened.escaped ? isQuote(char) : char === opened.quote) return at;
    else if (char === '\n' && opened.quote !== '`') return at;
  }
  return most;
};

/** Letters of an expression that say nothing of where it ends, but for the last ones, which may be written before a quote. */
const PLAIN = /[\w .=]{1,400}(?=[\w .=]{3})/y;

/** What some languages write before a quote to say how the text is read, `f"…"`, `rb'…'`. */
const HOW_IT_IS_READ = /(?:[bfru]|[bf]r|r[bf])(?=["'])/iy;

/** Just after what is written before a quote to say how the text is read; the place itself where nothing is. */
export const pastPrefix = (text: string, at: number): number => {
  // Asked at every letter of an expression: what no quote follows soon is none.
  if (!isQuote(text[at + 1]) && !isQuote(text[at + 2])) return at;
  HOW_IT_IS_READ.lastIndex = at;
  return HOW_IT_IS_READ.test(text) ? HOW_IT_IS_READ.lastIndex : at;
};

/** The quoted text that opens at a place, or nothing. */
const quotedAt = (text: string, place: number): { readonly from: number; readonly end: number; readonly after: number; readonly opened: Opened } | undefined => {
  const at = pastPrefix(text, place);
  const escaped = text[at] === '\\';
  const quote = text[escaped ? at + 1 : at];
  if (quote === undefined || !isQuote(quote)) return undefined;
  const isTriple = !escaped && quote !== '`' && text[at + 1] === quote && text[at + 2] === quote;
  const size = escaped ? 2 : isTriple ? 3 : 1;
  const opened = { quote, escaped, isTriple };
  const from = at + size;
  const end = contentEnd(text, from, opened);
  return { from, end, after: Math.min(text.length, end + size), opened };
};

const pastSpace = (text: string, from: number): number => {
  let at = from;
  while (at < text.length && /\s/.test(text[at] as string)) at += 1;
  return at;
};

/** Where the bracket a place stands in opens, looked for no further back than {@link NEAR}. What a text holds is not told from code. */
const bracketAround = (text: string, at: number): number | undefined => {
  let depth = 0;
  for (let back = at - 1; back >= Math.max(0, at - NEAR); back -= 1) {
    const char = text[back] as string;
    if (isClosing(char)) depth += 1;
    else if (isOpening(char) && (depth -= 1) < 0) return back;
  }
  return undefined;
};

/** A place looked at, and the bracket it stands in. */
type StandsIn = { readonly at: number; readonly by: string | undefined };

/**
 * The bracket a place stands in, looked for as far back as a long call goes,
 * without the brackets in the texts on the way. What was found for the place
 * before it holds here too where nothing was closed in between.
 */
const openedAround = (text: string, at: number, last: StandsIn | undefined): string | undefined => {
  const least = Math.max(0, at - A_LONG_CALL);
  let depth = 0;
  for (let back = at - 1; back >= least; back -= 1) {
    if (last !== undefined && depth === 0 && back === last.at - 1) return last.by;
    const char = text[back] as string;
    if (isQuote(char)) {
      let opens = back - 1;
      while (opens >= least && text[opens] !== '\n' && (text[opens] !== char || isEscaped(text, opens))) opens -= 1;
      if (text[opens] === char) back = opens;
    } else if (isClosing(char)) depth += 1;
    else if (isOpening(char) && (depth -= 1) < 0) return char;
  }
  return undefined;
};

/** Whether a quote was opened on the line before a place and not closed; it may have been where the line starts too far back to be looked at. */
const isOpenOnLine = (text: string, at: number, quote: string): boolean => {
  let isOpen = false;
  let back = at - 1;
  for (; back >= 0 && back >= at - NEAR && text[back] !== '\n'; back -= 1) if (text[back] === quote && !isEscaped(text, back)) isOpen = !isOpen;
  return isOpen || (back >= 0 && text[back] !== '\n');
};

/** The most white space between two texts that are one. */
const APART = 200;

/**
 * Where a text opens that is one with the text that ended at `from`, as some
 * languages put them together with nothing between, `"a" "b"`; or -1. On
 * another line only where a bracket is open or a `\` carries the line on:
 * otherwise it is a statement of its own.
 */
export const nextWithNothingBetween = (text: string, from: number): number => {
  const [space = ''] = /^(?:\s|\\\r?\n)*/.exec(text.slice(from, from + APART)) ?? [];
  const at = from + space.length;
  const quote = text[pastPrefix(text, at)];
  if (quote !== "'" && quote !== '"') return -1;
  // One that is open since before closes a text around: `'"a"'`, `'"a" '`.
  if (quote !== text[from - 1] && isOpenOnLine(text, from, quote)) return -1;
  return !space.includes('\n') || space.includes('\\') || bracketAround(text, from) !== undefined ? at : -1;
};

/** What a literal in an expression is written after when it stands in for the value, or is made into it. */
const STANDS_IN = /(?:\?\?|\|\||[?:+]|\bor|\b(?:btoa|atob|from|b64encode|encode\w*)\()\s*$/;
/** What it is written after where a call takes it by name, `getenv("API_KEY", default="secret")`. */
const BY_KEYWORD = /\bdefault\s{0,4}=\s*$/;
/** What takes the default of a field first, `Field("…")`, `Header("…")`, or makes a secret of it. */
const TAKES_A_DEFAULT = String.raw`\b(?:\w*(?:Field|Secret|Str|Bytes)|field|str|bytes|Header|Query|Cookie|Form|Body)\(`;
/** What it is written after in the default of a field whose type is said: `= Secret("…")`, `= Field(default="…")`, `= given or "…"`; a function that makes one is opened by a word and a `:`. */
const IS_GIVEN = new RegExp(String.raw`(?:${TAKES_A_DEFAULT}|\b(?:default|default_factory)\s{0,4}=(?:\s{0,4}[a-z]{1,10}\s{0,4}:)?|\b(?:or|else))\s*$`);
/** What it is written after in the schema a setting is held to: `z.string().default('secret')`. */
const IS_THE_DEFAULT = /\.(?:default|catch)\(\s*$/;
/** The same where the schema is an object, `API_KEY: str({ default: 'secret' })`; asked of a setting alone, since a field named `rowKey` has a default too. */
const IS_A_DEFAULT = /(?:\.(?:default|catch)\(|(?<![\w$.])["']?default["']?\s{0,4}:)\s*$/;

/** Reads the code after a name: which of its texts are the value. */
class Values {
  readonly left: Left[] = [];
  /** The name asked about where it only says something of a secret, `TOKEN_FILE`: a value that reads like one is left out, and no other. */
  doubtful: string | undefined = undefined;

  private lastOpened: StandsIn | undefined = undefined;

  constructor(private readonly text: string) {}

  /** The bracket a place stands in; asked from the start of the text to its end. */
  openedAround(at: number): string | undefined {
    const by = openedAround(this.text, at, this.lastOpened);
    this.lastOpened = { at, by };
    return by;
  }

  private leave(from: number, end: number): void {
    const value = this.text.slice(from, end);
    if (!isPlace(value) && (this.doubtful === undefined || isSecretUnder(this.doubtful, value))) this.left.push({ from, end });
  }

  /** The value of a header between two places: how it signs in stays, and what it signs in with is left out. */
  private headerValue(name: string, from: number, end: number): void {
    const value = this.text.slice(from, end);
    const scheme = SIGNS_IN.test(name) ? (ONE_AFTER.exec(value) ?? SEVERAL_AFTER.exec(value))?.[0] : undefined;
    this.leave(from + (scheme?.length ?? 0), end);
  }

  /** The texts of a value put together with `+`, or with nothing between them, from just after its first. `isPart` where a `&` ends it. */
  joined(from: number, isPart: boolean): number {
    const { text } = this;
    let end = from;
    for (let pieces = 0; pieces < PIECES_JOINED; pieces += 1) {
      let at = nextWithNothingBetween(text, end);
      if (at === -1) {
        at = pastSpace(text, end);
        if (text[at] !== '+' || text[at + 1] === '+' || text[at + 1] === '=') return end;
        at = pastSpace(text, at + 1);
      }
      const quoted = quotedAt(text, at);
      if (quoted === undefined) {
        end = this.expression(at, true);
        if (end === at) return end;
        continue;
      }
      const cut = isPart ? text.slice(quoted.from, quoted.end).search(/[&#]/) : -1;
      this.leave(quoted.from, cut === -1 ? quoted.end : quoted.from + cut);
      if (cut !== -1) return quoted.from + cut;
      end = quoted.after;
    }
    return end;
  }

  /** The texts that stand in for a value that is code, `key ?? 'secret'`; where the code ends. `isList` where a comma does not end it. */
  expression(from: number, isPiece = false, standsIn = STANDS_IN, isList = false): number {
    const { text } = this;
    const most = Math.min(text.length, from + NEAR);
    let depth = 0;
    let at = from;
    while (at < most) {
      PLAIN.lastIndex = at;
      if (PLAIN.test(text)) {
        at = Math.min(most, PLAIN.lastIndex);
        continue;
      }
      const char = text[at] as string;
      const quoted = isQuote(char) || pastPrefix(text, at) !== at ? quotedAt(text, at) : undefined;
      if (quoted !== undefined) {
        const isLeft = standsIn.test(text.slice(Math.max(from, at - BEFORE_A_TEXT), at));
        at = quoted.after;
        if (!isLeft) continue;
        this.leave(quoted.from, quoted.end);
        for (let next = nextWithNothingBetween(text, at); next !== -1 && at < most; next = nextWithNothingBetween(text, at)) {
          const more = quotedAt(text, next);
          if (more === undefined) break;
          this.leave(more.from, more.end);
          at = more.after;
        }
        continue;
      }
      if (isOpening(char)) depth += 1;
      else if (isClosing(char)) {
        if (depth === 0) break;
        depth -= 1;
      } else if (depth === 0 && ((char === ',' && !isList) || char === ';' || (isPiece && char === '+'))) break;
      else if (depth === 0 && char === '\n' && !/[?|:+&(]\s*$/.test(text.slice(Math.max(from, at - 24), at)) && !/^\s*[?|:+&.]/.test(text.slice(at, at + 80))) break;
      at += 1;
    }
    return at;
  }

  /** The value written at a place in code: a text, a number, or code a text stands in for. */
  code(name: string, at: number): void {
    const { text } = this;
    const quoted = quotedAt(text, at);
    if (quoted === undefined) {
      const digits = /^\d[\d_]*(?![\w.])/.exec(text.slice(at, at + 40));
      if (digits !== null) this.leave(at, at + digits[0].length);
      else this.expression(at);
      return;
    }
    // `'x-kind-key': 'a' | 'b'` is a type.
    if (/^\s*\|(?!\|)/.test(text.slice(quoted.after, quoted.after + 20))) return;
    this.headerValue(name, quoted.from, quoted.end);
    if (!quoted.opened.escaped) this.joined(quoted.after, false);
  }

  /** The default of a field whose type is said, `= "secret"`, `= Field(default="secret")`. */
  given(name: string, at: number): void {
    const { text } = this;
    const from = at + (/^(?:\s|\\\r?\n|\()*/.exec(text.slice(at, at + APART))?.[0].length ?? 0);
    const quoted = quotedAt(text, from);
    if (quoted === undefined) {
      this.expression(from, false, IS_GIVEN);
      return;
    }
    this.headerValue(name, quoted.from, quoted.end);
    // `= "secret" if live else "another"`
    this.expression(this.joined(quoted.after, false), false, IS_GIVEN);
  }

  /** The value of a header written as text, `x-api-key: secret`, `Authorization: Bearer secret`. */
  words(name: string, at: number, isWhole: boolean): void {
    const { text } = this;
    const line = /^[^\n'"`\\]*/.exec(text.slice(at, at + LOOKED_AT))?.[0] ?? '';
    const signs = SIGNS_IN.test(name);
    const one = signs ? ONE_AFTER.exec(line)?.[0] : undefined;
    const several = signs ? SEVERAL_AFTER.exec(line)?.[0] : undefined;
    if (several !== undefined || (signs && /cookie/i.test(name) && isWhole)) return this.leave(at + (several?.length ?? 0), at + line.length);
    if (signs && one === undefined && !isWhole) return;
    const from = at + (one?.length ?? 0);
    const word = (/^(?:\$\{[^}]*\}|\S)+/.exec(line.slice(one?.length ?? 0))?.[0] ?? '').replace(/[).,;:!\]}]+$/, (end) => (end.includes('}') ? end : ''));
    if (TYPE_WORD.test(word)) return;
    this.leave(from, from + word.length);
  }
}

/**
 * A name in a query with what parts it from the one before and from its
 * value, as it is and as another address holds it, once or more deeply. A
 * query is put together of texts too, `'/items?' + 'token=secret'`, and sent
 * as a form, `curl -d token=secret`: then a quote or the flag opens it.
 */
const IN_A_QUERY =
  /(?:[?&#]|&amp;|%(?:25){0,3}3F|%(?:25){0,3}26|(?<=["'`])|(?<=\s(?:-d|-F|--data|--data-raw|--data-urlencode|--form)[\s=]))([\w.~$[\]%-]{1,80}?)(=|%(?:25){0,3}3D)(?![=>])/gi;

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** What opened the quotes around a place, where nothing but the address stands between: then only that ends it. */
const openedBefore = (text: string, at: number): Opened | undefined => {
  for (let back = at - 1; back >= 0 && back > at - LOOKED_AT; back -= 1) {
    const char = text[back] as string;
    if (isQuote(char)) return { quote: char, escaped: isEscaped(text, back) };
    if (/\s/.test(char)) return undefined;
  }
  return undefined;
};

/** Where a value in a query ends. */
const queryValueEnd = (text: string, from: number, opened: Opened | undefined, isEncoded: boolean): number => {
  const most = Math.min(text.length, from + LOOKED_AT);
  let at = from;
  while (at < most) {
    const char = text[at] as string;
    if (char === '$' && text[at + 1] === '{') {
      at = holeEnd(text, at);
      continue;
    }
    if (char === '\\') {
      const next = text[at + 1];
      if (next === undefined || /[nrt]/.test(next) || (isQuote(next) && (opened === undefined || opened.escaped))) break;
      at += 2;
      continue;
    }
    if (char === '&' || char === '#' || char === '\n' || char === '\r') break;
    if (opened === undefined || opened.escaped ? /[\s'"`<>]/.test(char) : char === opened.quote) break;
    if (isEncoded && /^%(?:25){0,3}(?:26|23)/.test(text.slice(at, at + 9))) break;
    at += 1;
  }
  return Math.min(at, most);
};

const withoutQueryValues = (text: string): string => {
  if (!/[?&#%"'`]|\s-/.test(text)) return text;
  const values = new Values(text);
  IN_A_QUERY.lastIndex = 0;
  for (let match = IN_A_QUERY.exec(text); match !== null; match = IN_A_QUERY.exec(text)) {
    if (!looksSecret(decoded(match[1] as string)) && !SIGNS_IN.test(match[1] as string)) continue;
    const from = match.index + match[0].length;
    const opened = openedBefore(text, match.index);
    let end = queryValueEnd(text, from, opened, match[2] !== '=');
    // In a sentence what follows an address closes it: `(see http://orders/items?token=secret).`
    if (opened === undefined) end = from + (/[).,;:!\]]+$/.exec(text.slice(from, end))?.index ?? end - from);
    if (!isPlace(text.slice(from, end))) values.left.push({ from, end });
    // `'/items?token=' + 'secret'`
    if (opened !== undefined && !opened.escaped && text[end] === opened.quote) end = values.joined(end + 1, true);
    IN_A_QUERY.lastIndex = Math.max(end, from);
  }
  return without(text, values.left);
};

/**
 * What may close a name before what follows it: `config.get('KEY')`, and what
 * its type is said to be, `(env.KEY as string)`, `env.KEY!`.
 */
const CLOSES = String.raw`(?:\s{0,20}(?:[\])!]|as\s{1,4}[\w.]{1,40})){0,4}\s{0,20}`;

/** A name in code or in a sentence, with what follows it where a value may be written after that. */
const NAMED = new RegExp(String.raw`(?<![\w$.\\-])(\\?["'\x60]?)([A-Za-z_$][\w$.-]{0,80})(\\?["'\x60]?)(${CLOSES})(:|,|=(?![=>])|\?\?=?|\|\|=?|\?(?![?.:])|(?<![\w$])(?:or|if)(?=[\s("'])|(?:\.\w{1,40}\([^()'"\x60]{0,60}\)\s{0,40}){0,4}\.default\()\s{0,40}`, 'g');

/** What stands in for the answer of a call, after what else it is asked with: `, { infer: true }) ?? 'secret'`. */
const OR_ELSE = new RegExp(String.raw`^${CLOSES}(?:\?\?|\|\||\bor\b)\s{0,40}`);

/** The name of a setting as an environment writes it. */
const IS_SETTING = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
/** A call that asks for a name, or gives it a value, and takes the value beside it. */
const TAKES_A_VALUE = /\b(?:\w*[gs]et\w*|append|header|env|query|param)(?:<[^<>()]{0,60}>)?\(\s*$/i;

/** What holds the headers of a request or the fields of its query, and the parts of its headers a client keeps apart. */
const FIELDS = 'headers|cookies|params|query|searchParams|qs';
const PART_OF_FIELDS = 'common|get|post|put|patch|delete|head';
/** What stands before the `{` of such an object, `headers: signed ? {`, of what a request signs in with, `auth: {`, and of what is made into one, `new Headers({`. */
const OPENS_FIELDS = new RegExp(String.raw`(?:${FIELDS}|auth)["']?\s*[:=](?!=)(?![\s\S]*[\w$]\([^()]*$)|(?:Headers|Params)\(\s*$`, 'i');
/** What stands before one that is part of the object around it: `common: {`, `...(signed && {`. */
const OPENS_A_PART = new RegExp(String.raw`^\s*(?:["']?(?:${PART_OF_FIELDS})["']?\s*:|\.\.\.)`, 'i');
/** What stands before the name of a field that is given a value: `headers.common.`, `headers[`. */
const BEFORE_A_FIELD = new RegExp(String.raw`(?:${FIELDS})(?:\.(?:${PART_OF_FIELDS}))?(?:\.|\[\s*)$`, 'i');

/** The `{` around a place, or -1 where none is near. */
const braceAround = (text: string, at: number, least: number): number => {
  let depth = 0;
  for (let back = at - 1; back >= least; back -= 1) {
    if (text[back] === '}') depth += 1;
    else if (text[back] === '{' && (depth -= 1) < 0) return back;
  }
  return -1;
};

/** A line that ends a piece of code: nothing is left open on it, and the next does not go on with it. */
const ENDS_A_LINE = /(?<![:=?(&|]\s{0,40})\n(?!\s*(?:[?:&|(]|$))/;

/** What is written before a `{`, back to the field or the statement it is the value of, without what is in brackets on the way. */
const writtenBefore = (text: string, brace: number, least: number): string => {
  let depth = 0;
  let written = '';
  for (let back = brace - 1; back >= least; back -= 1) {
    const char = text[back] as string;
    if (char === '}' || char === ')' || (char === '>' && text[back - 1] !== '=')) depth += 1;
    else if (depth > 0) {
      if (char === '{' || char === '(' || char === '<') depth -= 1;
    } else if (char === '{' || char === ',' || char === ';') break;
    else written = char + written;
  }
  return written.split(ENDS_A_LINE).at(-1) as string;
};

/** Whether the object a place stands in holds headers, the fields of a query, or what a request signs in with. */
const isAmongFields = (text: string, at: number): boolean => {
  const least = Math.max(0, at - NEAR);
  for (let brace = braceAround(text, at, least); brace !== -1; brace = braceAround(text, brace, least)) {
    const before = writtenBefore(text, brace, least);
    if (OPENS_FIELDS.test(before)) return true;
    if (!OPENS_A_PART.test(before)) return false;
  }
  return false;
};

/** The `)` of the call a place stands in, or the end of the text. */
const closeOf = (text: string, from: number): number => {
  const most = Math.min(text.length, from + NEAR);
  let depth = 0;
  for (let at = from; at < most; at += 1) {
    const char = text[at] as string;
    if (isQuote(char)) at = (quotedAt(text, at)?.after ?? at + 1) - 1;
    else if (isOpening(char)) depth += 1;
    else if (isClosing(char) && (depth -= 1) < 0) return at;
  }
  return text.length;
};

/** One name with what is written around it. */
interface Named {
  readonly values: Values;
  readonly text: string;
  /** The name as it is written, `process.env.KEY`, and the last of it where nothing quotes it. */
  readonly written: string;
  readonly name: string;
  readonly isQuoted: boolean;
  /** Whether it opens a quoted text, `'x-api-key: secret'`. */
  readonly isInText: boolean;
  readonly isBare: boolean;
  readonly header: boolean;
  /** The brackets that close after it. */
  readonly closes: string;
  readonly from: number;
  /** Where what follows it starts, and whether a space is before that. */
  readonly at: number;
  readonly isApart: boolean;
}

/** `'x-api-key': 'secret'`, `x-api-key: secret`, `API_KEY: z.string().default('secret')`. */
const afterColon = ({ values, text, written, name, isQuoted, isInText, isBare, header, closes, from, at, isApart }: Named): void => {
  if (closes === ']' && !/\[\s*$/.test(text.slice(Math.max(0, from - 5), from))) return;
  const isCode = isQuoted || quotedAt(text, at) !== undefined;
  if (isCode || (isBare && !written.includes('-') && from !== 0)) {
    // `const { API_KEY: key = 'secret' } = process.env`
    const renamed = IS_SETTING.test(name) ? /^[\w$]{1,80}\s{0,20}=(?![=>])\s{0,20}/.exec(text.slice(at, at + 130)) : null;
    if (renamed !== null) values.code(written, at + renamed[0].length);
    else if (header || (!written.includes('.') && isAmongFields(text, from))) values.code(written, at);
    else values.expression(at, false, IS_SETTING.test(name) ? IS_A_DEFAULT : IS_THE_DEFAULT);
    // `send Authorization: Bearer secret`: the word before the secret says what it is.
    if (!isCode && SIGNS_IN.test(written)) values.words(written, at, false);
    return;
  }
  if (!header) values.expression(at, false, IS_THE_DEFAULT);
  // An id has names in it too, `entry:issued-tokens:http:GET:/`, and so has a sentence: `issued-tokens: 3 rows`.
  else if (isInText || (isBare && (SIGNS_IN.test(written) || (isApart && IS_A_HEADER.test(written))))) values.words(written, at, true);
};

/** `config.get('DB_PASS', 'secret')`, `config.get('DB_PASS', { infer: true }) ?? 'secret'`. */
const afterComma = ({ values, text, written, isQuoted, header, closes, from, at }: Named): void => {
  if (!isQuoted || closes !== '') return;
  const before = text.slice(Math.max(0, from - 100), from);
  if (!TAKES_A_VALUE.test(before) && !(/\(\s*$/.test(before) && (header || IS_SETTING.test(written)))) return;
  values.code(written, at);
  // `getenv("API_KEY", default="secret")`, after what else it is asked with too.
  values.expression(at, false, BY_KEYWORD, true);
  const end = closeOf(text, at);
  const orElse = OR_ELSE.exec(text.slice(end, end + 200));
  if (orElse !== null) values.code(written, end + orElse[0].length);
};

/** `key` with nothing before it names what something is found by, more often than a secret. */
const isKeyAlone = (name: string): boolean => /^key$/i.test(name);

/** What stands before an argument of a call: its `(` or a comma, and the remarks on the lines between. */
const BEFORE_AN_ARGUMENT = /[(,]\s*(?:#[^\n]*\n\s*){0,5}$/;
/** What stands before a name that opens its line. */
const OPENS_A_LINE = /(?:^|\n)[^\S\n]*$/;

/**
 * `connect(password="secret")`, `def connect(password="secret")`: a name and a
 * text with no space around the `=`, after the `(` or a comma of a call. An
 * attribute of an element, `(<Input token="…" />)`, stands after neither; a
 * default of a parameter where a type is said otherwise has the spaces.
 */
const isArgument = ({ values, text, written, name, from, at }: Named): boolean =>
  at === from + written.length + 1 && !isKeyAlone(name) && BEFORE_AN_ARGUMENT.test(text.slice(Math.max(0, from - NEAR), from)) && values.openedAround(from) === '(';

/** `api_key = Field("secret")`: a field whose type is not said, where a call says that it is one. */
const isFieldOfACall = ({ values, text, from, at }: Named): boolean =>
  GIVEN_BY_A_CALL.test(text.slice(at, at + APART)) && OPENS_A_LINE.test(text.slice(Math.max(0, from - APART), from)) && values.openedAround(from) === undefined;

/** `headers['x-api-key'] = 'secret'`, `headers.common.token = 'secret'`, `const { API_KEY = 'secret' } = process.env`. */
const afterEquals = (named: Named): void => {
  const { values, text, written, name, isQuoted, isBare, header, closes, from, at } = named;
  if (isQuoted) {
    const before = text.slice(Math.max(0, from - 60), from);
    if (closes === ']' && (header || BEFORE_A_FIELD.test(before) || /\benviron\[\s*$/.test(before))) values.code(written, at);
    return;
  }
  if (isBare && closes === '' && !written.includes('.') && (isArgument(named) || isFieldOfACall(named))) {
    values.given(name, at);
    return;
  }
  if (!isBare || closes !== '') return;
  if (written.includes('.')) {
    if (header || BEFORE_A_FIELD.test(written.slice(0, -name.length))) values.code(name, at);
    return;
  }
  if (!IS_SETTING.test(name) || !/[{,]\s*$/.test(text.slice(Math.max(0, from - 40), from))) return;
  const end = quotedAt(text, at)?.after;
  if (end !== undefined && /^[^{}]*\}[\s}]*=(?![=>])/.test(text.slice(end, end + NEAR))) values.code(name, at);
};

/** Whether a name is asked for its value: `process.env.DB_PASS`, `config.get('DB_PASS')`, `env['DB_PASS']`. */
const isAsked = ({ name, isQuoted, isBare, closes }: Named): boolean => (isQuoted ? closes !== '' : isBare && IS_SETTING.test(name));

/** `process.env.DB_PASS ?? 'secret'`, `config.get('DB_PASS') || 'secret'`. */
const afterOr = (named: Named): void => {
  if (isAsked(named)) named.values.code(named.written, named.at);
};

/** `environ.get("DB_PASS") or "secret"`, `environ["DB_PASS"] or "secret"`. A name nothing asks for may be in a sentence. */
const afterOrInWords = (named: Named): void => {
  if (named.isQuoted) afterOr(named);
};

/** `getenv("DB_PASS") if live else "secret"`. */
const afterIf = (named: Named): void => {
  if (named.isQuoted && isAsked(named)) named.values.expression(named.at, false, /\belse\s*$/);
};

/**
 * What a type is written with where the name of a field stands before it and
 * its default after it, `api_key: str = "secret"`: the words of the languages
 * that write one so and are no words of a type elsewhere.
 */
const TYPE_OF_A_TEXT = /\b(?:str|bytes|None|[A-Z]\w*(?:Str|Bytes))\b|\b(?:Optional|Union|Annotated|Final|ClassVar|Literal)\[/;
/** An object taken apart, `const { key: str = 'id' } =`, `({ key: str = 'id' }) =>`: what stands after the `:` is a name. */
const TAKES_APART = /(?:\b(?:const|let|var)|[(,])\s*$/;
/** A default given by one of these, `= Field("…")`, says as much whatever the type, where the field opens its line and no `{` holds it. */
const GIVEN_BY_A_CALL = new RegExp(String.raw`^\s*(?:\w{1,40}\.){0,4}${TAKES_A_DEFAULT}`);
/** A type that holds what its field is given, `Annotated[str, Field(default="…")]`. */
const HOLDS_A_DEFAULT = /^\s*(?:\w{1,40}\.){0,4}Annotated\[/;

/** The type a name is given from just after its `:`, and where the default after it starts; -1 where there is none. */
const typeAt = (text: string, from: number): { readonly type: string; readonly given: number } => {
  const most = Math.min(text.length, from + NEAR);
  let depth = 0;
  let at = from;
  for (; at < most; at += 1) {
    const char = text[at] as string;
    if (depth > 0 && (isQuote(char) || pastPrefix(text, at) !== at)) at = (quotedAt(text, at)?.after ?? at + 1) - 1;
    else if (char === '[' || char === '(') depth += 1;
    else if (char === ']' || char === ')') {
      if ((depth -= 1) < 0) break;
    } else if (depth === 0) {
      if (char === '=') return { type: text.slice(from, at), given: /[=>]/.test(text[at + 1] ?? '') ? -1 : at + 1 };
      if (/[\n,;:{}'"`]/.test(char)) break;
    }
  }
  return { type: text.slice(from, at), given: -1 };
};

/**
 * `api_key: str = "secret"`, `password: Optional[str] = Field(default="secret")`,
 * in a class or among the parameters of a function.
 */
const typedDefault = ({ values, text, name, from, at }: Named): boolean => {
  if (isKeyAlone(name)) return false;
  const { type, given } = typeAt(text, at);
  const holds = HOLDS_A_DEFAULT.test(type);
  const isOfText = given !== -1 && TYPE_OF_A_TEXT.test(type);
  const isMade = !isOfText && given !== -1 && GIVEN_BY_A_CALL.test(text.slice(given, given + APART)) && /(?:^|\n)\s*$/.test(text.slice(Math.max(0, from - APART), from));
  const isGiven = isOfText || isMade;
  if (!holds && !isGiven) return false;
  const around = bracketAround(text, from);
  if (around !== undefined && text[around] === '{' && (isMade || TAKES_APART.test(text.slice(Math.max(0, around - BEFORE_A_TEXT), around)))) return false;
  if (holds) values.expression(at, false, IS_GIVEN);
  if (isGiven) values.given(name, given);
  return true;
};

/** `process.env.DB_PASS ? process.env.DB_PASS : 'secret'`: the value itself where there is one, and what stands in for it. */
const afterQuestion = (named: Named): void => {
  const { values, text, written, name, at } = named;
  if (!isAsked(named)) return;
  const first = quotedAt(text, at);
  // `!process.env.DB_PASS ? 'secret' : process.env.DB_PASS`
  if (first !== undefined) {
    const other = /^\s*:\s*([^;,{}?\n]*)/.exec(text.slice(first.after, first.after + NEAR))?.[1] ?? '';
    if (other.includes(name)) values.code(written, at);
    return;
  }
  const [taken = '', value = ''] = /^([^;,{}?:]*):\s*/.exec(text.slice(at, at + NEAR)) ?? [];
  if (value.includes(name)) values.code(written, at + taken.length);
};

const BY_SIGN: Readonly<Record<string, (named: Named) => void>> = {
  ':': afterColon,
  ',': afterComma,
  '=': afterEquals,
  '?': afterQuestion,
  '??': afterOr,
  '??=': afterOr,
  '||': afterOr,
  '||=': afterOr,
  or: afterOrInWords,
  if: afterIf,
};

/** Reads one name with its value, where it says the value is a secret. */
const readNamed = (values: Values, text: string, match: RegExpExecArray): void => {
  const [whole, open = '', written = '', close = '', between = '', sign = ''] = match;
  const isQuoted = open !== '' && open === close;
  const name = isQuoted ? written : (written.split('.').at(-1) as string);
  const header = isHeader(name);
  values.doubtful = header || looksSecret(name) ? undefined : name;
  if (values.doubtful !== undefined && !isOfASecret(name)) return;
  // `token!: string` is a field that is set later, and `token != 'none'` compares.
  if (between.includes('!') && (sign === ':' || sign === '=')) return;
  // `env.get('API_KEY').required().default('secret')`
  const read = sign.endsWith('(') ? afterOr : BY_SIGN[sign];
  const named: Named = {
    values,
    text,
    written,
    name,
    isQuoted,
    isInText: open !== '' && !isQuoted,
    isBare: open === '' && close === '',
    header,
    closes: between.replace(/\bas\s+[\w.]+/g, '').replace(/[^\])]/g, ''),
    from: match.index,
    at: match.index + whole.length,
    isApart: /\s$/.test(whole),
  };
  if (sign === ':' && named.isBare && named.closes === '' && /^\w+$/.test(written) && typedDefault(named)) return;
  read?.(named);
};

/** A token written after how it signs in, with no name beside it: `const auth = 'Bearer 1a2b…'`. */
const BEARS = /\b(Bearer\s{1,4})([\w.~+/=-]{8,})/gi;

/** What a command signs in with, `curl -u user:secret`, quoted or not. */
const SIGNS_IN_WITH =
  /(\bcurl\b(?:[^\n\\]|\\[\s\S]){0,400}?\s(?:-u\s{0,4}|--user[\s=]\s{0,4}))(?:(\\?["'][^\s:"'\\]{1,80}:)([^"'\\\n]+)|([^\s:"'\\]{1,80}:)([^\s"'\\]+))/g;

const withoutCommandPasswords = (text: string): string =>
  text.includes('curl')
    ? text.replace(SIGNS_IN_WITH, (whole, before: string, quotedUser: string | undefined, quoted: string | undefined, user: string | undefined, secret: string | undefined) =>
        isPlace(quoted ?? secret ?? '') ? whole : `${before}${quotedUser ?? user ?? ''}${LEFT_OUT}`,
      )
    : text;

/** What a request signs in with, `request.auth('user', 'secret')`, `request.auth('secret', { type: 'bearer' })`. */
const SIGNS_IN_BY_CALL = /(\.auth\(\s{0,40})(?:([^,()\n]{1,80},\s{0,40})(["'`])([^"'`\n]{1,400})\3(?=\s{0,40}[,)])|(["'`])([^"'`\n]{1,400})\5(?=\s{0,40},\s{0,40}\{\s{0,40}type:\s{0,4}["'`]bearer))/g;

const withoutCallPasswords = (text: string): string =>
  text.includes('.auth(')
    ? text.replace(SIGNS_IN_BY_CALL, (whole, before: string, user: string | undefined, quote: string | undefined, secret: string | undefined, tokenQuote: string | undefined, token: string | undefined) =>
        isPlace(secret ?? token ?? '') ? whole : `${before}${user ?? ''}${quote ?? tokenQuote ?? ''}${LEFT_OUT}${quote ?? tokenQuote ?? ''}`,
      )
    : text;

/** The same given as a pair, `auth=("user", "secret")`, or to what is made of one, `BasicAuth("user", "secret")`. */
const SIGNS_IN_AS_A_PAIR =
  /((?:(?<![\w$])(?:\w{1,40}_)?auth\s{0,4}=\s{0,4}\(|(?<![\w$@])(?:[A-Z]\w{0,40})?(?:Basic|Digest)Auth\()(?:[^,()]|\([^()]{0,80}\)){1,160},\s{0,80}(?:password\s{0,4}=\s{0,4})?(?:[bfruBFRU]{1,2})?)(["'])((?:(?!\2)[^\\\n]|\\[^\n]){1,400})\2/g;

const withoutPairs = (text: string): string =>
  /auth\s{0,4}=|Auth\(/.test(text)
    ? text.replace(SIGNS_IN_AS_A_PAIR, (whole, before: string, quote: string, secret: string) => (isPlace(secret) ? whole : `${before}${quote}${LEFT_OUT}${quote}`))
    : text;

/** `"secret" if testing else getenv("DB_PASS")`: what stands in for a setting that is asked for after it. */
const BEFORE_IT_IS_ASKED = /(["'])((?:(?!\1)[^\\\n]|\\[^\n]){1,400})\1(\s{1,40}if\s[^;]{1,200}?\selse\s{1,40}[\w.]{1,60}[([]\s{0,20}["']([\w.-]{1,80})["'])/g;

const withoutThoseBefore = (text: string): string =>
  /\sif\s/.test(text) && /\selse\s/.test(text)
    ? text.replace(BEFORE_IT_IS_ASKED, (whole, quote: string, secret: string, rest: string, name: string) =>
        isPlace(secret) || !(looksSecret(name) || isSecretUnder(name, secret)) ? whole : `${quote}${LEFT_OUT}${quote}${rest}`,
      )
    : text;

/** The path of a webhook's address after what says it is one, `//hooks.example.com/services/…`, `/api/webhooks/…`. */
const OF_A_WEBHOOK = /(\/\/[^\s'"`/?#]{0,120}hook[^\s'"`/?#]{0,120}|\/(?:web)?hooks?)((?:\/[^\s'"`/?#]{1,400}){1,8})/gi;

/** A webhook's address is asked by whoever has it, so a part of its path that reads like a secret is one; the rest of it says where it is. */
const withoutHookSecrets = (text: string): string =>
  /hook/i.test(text) ? text.replace(OF_A_WEBHOOK, (_whole, hook: string, path: string) => hook + path.split('/').map((part) => (isSecretLike(part) ? LEFT_OUT : part)).join('/')) : text;

const withoutNamedValues = (text: string): string => {
  const values = new Values(text);
  NAMED.lastIndex = 0;
  for (let match = NAMED.exec(text); match !== null; match = NAMED.exec(text)) {
    readNamed(values, text, match);
    // What follows may be the next name: `'x-api-key', 'secret'`.
    NAMED.lastIndex = match.index + (match[1] as string).length + (match[2] as string).length + (match[3] as string).length;
  }
  const named = withoutThoseBefore(withoutPairs(withoutCallPasswords(withoutCommandPasswords(without(text, values.left.sort((a, b) => a.from - b.from))))));
  if (!/bearer/i.test(named)) return named;
  return named.replace(BEARS, (whole, bears: string, token: string) => (/\d/.test(token) ? `${bears}${LEFT_OUT}` : whole));
};

/** What a text with anything to take out has in it: a query, or a word of the list. Nearly none has either. */
const MAY_NAME = /[?&#;F6][\w.~$[\]%-]{1,80}(?:=|%(?:25){0,3}3D)|secret|token|passw|pass\b|pwd|pw\b|passphrase|private|credential|key|sig|salt|dsn|hook|auth\(|auth\s{0,4}=|cookie|jwt|otp|cert|sas|session|hmac|appid|authorization|x-auth|bearer|\bcurl\b/i;

/** Whether a text may hold the value of something named as a secret. */
export const mayNameSecret = (text: string): boolean => MAY_NAME.test(text);

/** An address, or a text with addresses in it, without the values its queries give what is named as a secret, and without the secret in the path of a webhook's. */
export const withoutSecretQueries = (text: string): string => withoutHookSecrets(/=|%(?:25){0,3}3D/i.test(text) ? withoutQueryValues(text) : text);

/**
 * A text without the value of anything it names as a secret: in the query of
 * an address, among the headers of a request, as what stands in for a
 * setting. The text itself where there is none.
 */
export const withoutSecretValues = (text: string): string => (mayNameSecret(text) ? withoutNamedValues(withoutSecretQueries(text)) : text);
