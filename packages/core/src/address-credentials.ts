import type { RepoGraph, Unresolved } from './model/graph.js';
import type { GraphEdge } from './model/edges.js';
import type { GraphNode } from './model/nodes.js';
import type { TypeRegistry } from './model/types.js';
import { cleanedByPart } from './held-keys.js';
import { normalizePath, PARAM_PLACEHOLDER } from './ids.js';
import { mayNameSecret, nextWithNothingBetween, pastPrefix, withoutSecretQueries, withoutSecretValues } from './secret-values.js';
import { isSecretUnder, looksSecret } from './setting-files.js';

/**
 * The user name and password an address may be written with, taken out (R247).
 *
 * `http://user:secret@orders/items` says where a request goes and who it goes
 * as. Only the first is the graph's: a graph is written to files, printed and
 * handed to a team, so a password in it is a password given away. The scheme,
 * the host, the port and the path stay as they are written, because those are
 * what a request is joined to a route by.
 *
 * Three things use this, and all are needed:
 *
 * - The readers of addresses, before they cut one into its host and its path.
 *   Cut first, a password with a slash in it is half host and half path, and
 *   nothing afterwards can tell it is one.
 * - {@link graphWithoutCredentials}, which every graph passes through on its
 *   way out of the builder and out of the linker, over every text in it: the
 *   code a row quotes, a type that is an address, the name of a channel. A
 *   reader that forgets the first is caught here.
 * - {@link writtenWithoutCredentials}, where a file is written: a graph no
 *   builder made, a manifest, an index.
 *
 * A text with no user name and no password in it comes back as it is, always:
 * a project that writes none has the graph it had. So an `@` alone is not
 * enough, nor a `name:text`; each rule below says what tells the two apart.
 *
 * It is read once, front to back, whatever is in it: a build passes every
 * text of a project through here, a minified file's among them.
 */

/** What stands where an address was, when it cannot be told where its password ends. */
const LEFT_OUT = '…';

/** The last part of the scheme of an address cut the way a URL is, `git+https` too: what stands before its `@` is a token as often as a name. */
const WEB_SCHEME = /(?:^|[+.-])(?:https?|wss?)$/i;

/** The schemes whose address names a server it signs in to, as whoever knows them says. */
const serverSchemes = new Set<string>();

/**
 * Says which schemes name a server with a user name and a password, as a
 * store's and a broker's do, which the core cannot name. In `a:b/c@d` nothing
 * else tells the opening of a password from a name with a path: for these it
 * is a password, and for any other scheme only where a dot, a port or a path
 * after the `@` says that a host stands there.
 */
export const rememberServerSchemes = (schemes: readonly string[]): void => {
  for (const scheme of schemes) serverSchemes.add(scheme);
};

/** Whether a scheme is one of those, what it adds after a `+` aside. */
const isServerScheme = (scheme: string): boolean => serverSchemes.has((/^[^+]*/.exec(scheme)?.[0] ?? '').toLowerCase());

/** The next address of a list, `,ws://two`: the host before it has ended. */
const NEXT_IN_LIST = /^[,;|]\s*[a-z][a-z0-9+.-]*:\/\//i;
/** As much of a text as {@link NEXT_IN_LIST} is asked about. */
const NEXT_LOOKED_AT = 40;

const QUOTES = new Set(["'", '"', '`']);

/** What a `${…}` is read as: one character no address holds. */
const HOLE = '\u0001';

const isSchemeChar = (char: string): boolean => /[a-z0-9+.-]/i.test(char);

/** How many characters a reading looked at, for the test that says it is a bounded number of times each. */
export interface Steps {
  taken: number;
}

/** A stretch of a text up to where something ends it. */
interface Stretch {
  readonly from: number;
  readonly end: number;
  /** Where its last `@` is, or -1. */
  readonly at: number;
}

/**
 * What ends an address: the quote that opens it, any quote where that one was
 * itself written in a quoted text (`"{\"url\":\"http://…\"}"`), a space in a
 * sentence, or the end of a text that is one address.
 */
type Ending = "'" | '"' | '`' | 'escaped' | 'space' | 'alone';

/** A `${…}` with an address in it: where it opens, and where what it holds ends. The whole text is one that opens at -1. */
interface Hole {
  readonly opens: number;
  readonly end: number;
}

/** The longest piece of code between two `+` that is looked through for its end, and the most pieces joined. */
const PIECE_LOOKED_AT = 200;
const PIECES_JOINED = 32;

/** A text with what its reading remembers, so that no part of it is read again for every address in it. */
class Reading {
  /** Every `${…}`: where it opens, and just after it closes. */
  private readonly holes = new Map<number, number>();
  private readonly opens: number[] = [];
  /** The holes the place asked last is in, innermost last, and the next one that opens. */
  private readonly around: number[] = [];
  private nextHole = 0;
  /** The stretch after a host read last, by the hole it is in and what ends it. */
  private readonly rests = new Map<string, Stretch & { readonly toHost: boolean }>();

  constructor(
    readonly text: string,
    private readonly steps: Steps,
  ) {
    if (text.includes('${')) this.findHoles();
  }

  private findHoles(): void {
    const { text } = this;
    const open: number[] = [];
    this.steps.taken += text.length;
    /** Up to where each kind of quote is known to be closed by none on its line, so that no line is searched twice for one. */
    const unclosed: Record<string, number> = {};
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index] as string;
      // What a hole holds is code: a `}` in a text of it, `${pass ?? 'a}b'}`, closes nothing.
      if (open.length > 0 && (char === "'" || char === '"') && index >= (unclosed[char] ?? 0)) {
        let close = index + 1;
        while (close < text.length && text[close] !== char && text[close] !== '\n') close += text[close] === '\\' ? 2 : 1;
        this.steps.taken += close - index;
        if (text[close] === char && !text.slice(index, close).includes('${')) index = close;
        else unclosed[char] = close + 1;
        continue;
      }
      if (char === '$' && text[index + 1] === '{') {
        this.opens.push(index);
        open.push(index);
        index += 1;
      } else if (char === '{' && open.length > 0) open.push(-1);
      else if (char === '}') {
        const opened = open.pop();
        if (opened !== undefined && opened !== -1) this.holes.set(opened, index + 1);
      }
    }
    // One cut short holds the rest of its line.
    let line = text.length;
    for (let index = text.length - 1; index >= 0 && open.length > 0; index -= 1) {
      if (text[index] === '\n') line = index;
      if (open.at(-1) === -1) open.pop();
      if (open.at(-1) === index) this.holes.set(open.pop() as number, line);
    }
  }

  /** Where the innermost hole around a place opens and ends; places are asked in order. */
  holeAround(at: number): Hole {
    while (this.nextHole < this.opens.length && (this.opens[this.nextHole] as number) < at) this.around.push(this.opens[this.nextHole++] as number);
    for (let last = this.around.at(-1); last !== undefined; last = this.around.at(-1)) {
      const end = this.holes.get(last) as number;
      if (end > at) return { opens: last, end: this.text[end - 1] === '}' ? end - 1 : end };
      this.around.pop();
    }
    return { opens: -1, end: this.text.length };
  }

  private endsAt(char: string, ending: Ending, at: number): boolean {
    // No address goes over a line, whatever opened it.
    if (char === '\n' || char === '\r') return true;
    if (ending === 'alone') return false;
    // A line that ends inside a text, as code spells it.
    if (char === '\\' && /[nrt]/.test(this.text[at + 1] ?? '')) return true;
    if (ending === 'escaped') return QUOTES.has(char) || (char === '\\' && QUOTES.has(this.text[at + 1] ?? ''));
    // A quote written inside the quoted text, `'http://user:sec\'ret@orders'`, does not end it.
    return ending === 'space' ? /[\s<>]/.test(char) || QUOTES.has(char) : char === ending && this.text[at - 1] !== '\\';
  }

  private isNext(char: string, at: number): boolean {
    if (char !== ',' && char !== ';' && char !== '|') return false;
    this.steps.taken += NEXT_LOOKED_AT;
    return NEXT_IN_LIST.test(this.text.slice(at, at + NEXT_LOOKED_AT));
  }

  /** A host with what stands before it, from just after the `//`; `read` is it with every hole one character. */
  authority(from: number, ending: Ending, limit: number): Stretch & { readonly read: string; readonly hole: number } {
    const { text } = this;
    let first = -1;
    let last = -1;
    let read = '';
    let kept = from;
    let index = from;
    while (index < limit) {
      const char = text[index] as string;
      this.steps.taken += 1;
      const hole = char === '$' ? this.holes.get(index) : undefined;
      if (hole !== undefined) {
        read += text.slice(kept, index) + HOLE;
        if (first === -1) first = index;
        index = hole;
        kept = index;
        continue;
      }
      if (char === '/' || char === '?' || char === '#' || this.endsAt(char, ending, index) || this.isNext(char, index)) break;
      if (char === '@') last = index;
      index += 1;
    }
    return { from, end: index, at: last, read: read + text.slice(kept, index), hole: first };
  }

  /**
   * What follows a host up to where its address ends, and whether the last
   * `@` in it is followed by what reads as a host: a dot, a port or a path
   * after a name. Remembered: a later address inside it ends where it ends.
   */
  rest(from: number, ending: Ending, hole: Hole): Stretch & { readonly toHost: boolean } {
    const { text } = this;
    const key = `${hole.opens} ${ending}`;
    const known = this.rests.get(key);
    if (known !== undefined && known.from <= from && from <= known.end) return known.at >= from ? known : { ...known, at: -1, toHost: false };
    let last = -1;
    let index = from;
    while (index < hole.end) {
      const char = text[index] as string;
      this.steps.taken += 1;
      const inner = char === '$' ? this.holes.get(index) : undefined;
      if (inner !== undefined) {
        index = inner;
        continue;
      }
      if (this.endsAt(char, ending, index) || this.isNext(char, index)) break;
      if (char === '@') last = index;
      index += 1;
    }
    const end = Math.min(index, hole.end);
    const found = { from, end, at: last, toHost: last !== -1 && this.isHostAhead(last + 1, end) };
    this.rests.set(key, found);
    return found;
  }

  /** Whether a name with a dot, a port, or a path after it stands at `from`: a host, and not the rest of a path. */
  isHostAhead(from: number, end: number): boolean {
    const { text } = this;
    let index = from;
    while (index < end && /[\w.\-:[\]]/.test(text[index] as string)) index += 1;
    this.steps.taken += index - from + 1;
    return text[index] === '/' || (text[index] === '$' && index === from) || /\.|:\d|^localhost$/.test(text.slice(from, index));
  }

  /**
   * An address code puts together with `+`, or of texts with nothing between
   * them (`"http://user:" "secret@orders"`), from just after the quote that
   * closes its first piece: what the pieces are joined, a piece that is no
   * text one {@link HOLE}, and where the last one ends. Nothing where no
   * other piece follows.
   */
  joined(from: number, first: string): { readonly read: string; readonly end: number } | undefined {
    const { text } = this;
    let read = first;
    let end = from;
    let hasNothingBetween = false;
    for (let pieces = 0; pieces < PIECES_JOINED; pieces += 1) {
      let index = nextWithNothingBetween(text, end);
      this.steps.taken += NEXT_LOOKED_AT;
      if (index === -1) {
        index = this.pastSpace(end);
        if (text[index] !== '+' || text[index + 1] === '+' || text[index + 1] === '=') break;
        index = this.pastSpace(index + 1);
      } else hasNothingBetween = true;
      index = pastPrefix(text, index);
      const quote = text[index];
      if (quote !== undefined && QUOTES.has(quote)) {
        let close = index + 1;
        while (close < text.length && text[close] !== quote && !(quote !== '`' && text[close] === '\n')) {
          const hole = text[close] === '$' && quote === '`' ? this.holes.get(close) : undefined;
          read += hole === undefined ? (text[close] as string) : HOLE;
          close = hole ?? close + 1;
        }
        this.steps.taken += close - index;
        end = Math.min(close + 1, text.length);
      } else {
        const close = this.pieceEnd(index);
        if (close === index) break;
        read += HOLE;
        end = close;
      }
    }
    // Where texts are put together so, `{user}` in one is a value of the code.
    return end === from ? undefined : { read: hasNothingBetween ? read.replace(/\{[^{}]*\}/g, HOLE) : read, end };
  }

  private pastSpace(from: number): number {
    let index = from;
    while (index < this.text.length && /\s/.test(this.text[index] as string)) index += 1;
    this.steps.taken += index - from + 1;
    return index;
  }

  /** Where a piece that is no text ends: at the next `+`, or at what closes or parts the call it is in. */
  private pieceEnd(from: number): number {
    const { text } = this;
    const most = Math.min(text.length, from + PIECE_LOOKED_AT);
    let depth = 0;
    let quote: string | undefined;
    let index = from;
    for (; index < most; index += 1) {
      const char = text[index] as string;
      if (quote !== undefined) {
        if (char === quote) quote = undefined;
      } else if (QUOTES.has(char)) quote = char;
      else if (char === '(' || char === '[' || char === '{') depth += 1;
      else if (depth > 0 && (char === ')' || char === ']' || char === '}')) depth -= 1;
      else if (depth === 0 && /[+,;)\]}\n]/.test(char)) break;
    }
    this.steps.taken += index - from;
    return index;
  }
}

/** A port no one would take for a password: digits, a value, a word in capitals, or one that says it is a port. */
const isPort = (port: string): boolean => (/^\d+$/.test(port) ? Number(port) < 65536 : PORT_WORD.test(port) || PORT_NAME.test(port));
const PORT_WORD = /^(?:[\d\u0001]+|\{[^{}]*\}|\{\{[^{}]*\}\}|%[sdiv]|<[^<>]*>|\$?[A-Z][A-Z0-9_]*)$/;
const PORT_NAME = /^(?:https?|wss?|(?:[\w-]+[_-])?port|[a-z]+Port)$/;

/**
 * Whether what stands before the path can be hosts alone: no `name:text`
 * where the text is no port. `user:pa` in `http://user:pa/ss@host` is a user
 * name and the opening of a password. `isOpen` where more may follow, so that
 * a `:` with nothing after it says nothing yet.
 */
const areHosts = (read: string, isOpen: boolean): boolean =>
  read
    // A value nobody read, as some readers mark it.
    .replace(/\u0000[\ue000-\uf8ff]?/g, HOLE)
    .split(',')
    .every((host) => {
      // A value nobody read, written as a route's parameter, which is no `name:text`.
      if (host === PARAM_PLACEHOLDER || host.endsWith(`:${PARAM_PLACEHOLDER}`)) return true;
      const alone = host.replace(/^\[[^\]]*\]/, '');
      const colon = alone.lastIndexOf(':');
      if (colon === -1) return true;
      const port = alone.slice(colon + 1);
      return !alone.slice(0, colon).includes(':') && (port === '' ? isOpen : isPort(port));
    });

/** A token of a kind no host is written like, with nothing after it: small letters, capitals and digits. */
const isTokenLike = (read: string): boolean => /^[\w-]{12,}$/.test(read) && /[a-z]/.test(read) && /[A-Z]/.test(read) && /\d/.test(read);

/** A digest, or a version: `sha256:9f…`, `v2`, `1.2`. */
const AT_A_VERSION = /^(?:sha\d{1,3}:[0-9a-f]+|v\d+(?:\.\d+)*|\d+(?:\.\d+){0,2})$/i;
/** Hosts with a dot and no user name, and a comma after them. */
const HOSTS_BEFORE = /^(?:[\w-]+(?:\.[\w-]+)+(?::\d+)?,)+[\w-]*:[^,]*$/;

/** One address found in a text: what is written in its place, and where the reading goes on. */
interface Cut {
  readonly text: string;
  readonly end: number;
  readonly leftOut?: true;
}

/** The address opening at `start`, whose host starts at `from`, without its user name and password. */
const cutAt = (reading: Reading, start: number, from: number, scheme: string | undefined): Cut => {
  const { text } = reading;
  const before = text[start - 1] ?? '';
  const quote = QUOTES.has(before) ? (before as Ending) : undefined;
  // A user name alone is taken out of a web address, where it is a token as
  // often as a name; `s3://bucket@region`, `app://@scope/a` and `ssh://git@host` name a place.
  // `${scheme}://` is read as one; `//` with nothing before it is so only in part.
  const isBare = scheme === undefined && before !== ':';
  const isWeb = scheme === undefined ? !isBare : WEB_SCHEME.test(scheme.slice(-6));
  const isServer = scheme !== undefined && isServerScheme(scheme);
  const hole = reading.holeAround(from);
  /** Nothing of the address, its closing quote where it had one, and as many lines as it took. */
  const leftOut = (end: number, close = ''): Cut => ({ text: `${LEFT_OUT}${close}${'\n'.repeat(linesIn(text, start, end))}`, end, leftOut: true });

  // The whole text is the address, or a quote in quoted code opens it: then a
  // space does not end it. In a sentence a space or a quote does.
  let ending: Ending = (quote !== undefined && text[start - 2] === '\\' ? 'escaped' : quote) ?? (start === 0 && (scheme !== undefined || !/\s/.test(text)) ? 'alone' : 'space');
  let authority = reading.authority(from, ending, hole.end);
  const space = authority.read.search(/\s/);
  if (space !== -1) {
    const first = authority.read.slice(0, space);
    if (!first.includes('@')) {
      // `user:sec ret@host`, or `user name:secret@host`: a password's end cannot be told.
      const lastWord = authority.at === -1 ? '' : (text.slice(from, authority.at).split(/\s/).at(-1) as string);
      const rest = reading.rest(authority.end, ending, hole);
      const isOpened = !areHosts(first, true) && (authority.at !== -1 || rest.at !== -1);
      if (isOpened || lastWord.includes(':')) return leftOut(rest.end);
    }
    // A sentence that opens with an address, or a quoted one: the address ends at the space.
    ending = 'space';
    authority = reading.authority(from, ending, hole.end);
  }
  const { read, end } = authority;
  /** The address as it is; what a `${…}` in its host holds is read next, since it may be an address of its own. */
  const keep = (): Cut => {
    const upTo = authority.hole === -1 ? end : authority.hole + 2;
    return { text: text.slice(start, upTo), end: upTo };
  };
  // A `//` that nothing quotes is a comment in code: `//todo:name@later`.
  if (isBare && ending === 'space' && quote === undefined && !/[(=]/.test(before)) return keep();

  if (authority.at !== -1) {
    const at = read.lastIndexOf('@');
    const user = read.slice(0, at);
    if (isWeb ? user === '' : !user.includes(':')) return keep();
    const host = read.slice(at + 1);
    // `oci://img:1.2@sha256:abc`, `bus://eu:orders@v2`: a name at a version of it, which no host is written like.
    if (!isWeb && !isServer && AT_A_VERSION.test(host)) return keep();
    // `https://a.test,b:c@d`: the address is a host, and what a comma parts from it is another thing's name.
    if (isWeb && HOSTS_BEFORE.test(user) && /^\w+$/.test(host) && !/^localhost$/i.test(host) && !/^[/?#]/.test(text.slice(end, end + 1))) return keep();
    // A store's address with an `@` again after its host: which of the two
    // ends the password, only the driver that reads it decides.
    if (!isWeb && !isBare) {
      const rest = reading.rest(end, ending, hole);
      if (rest.at !== -1 && (isServer || rest.toHost)) return leftOut(rest.end);
    }
    return { text: text.slice(start, from), end: authority.at + 1 };
  }

  // `'http://user:' + password + '@host'`: put together in code, piece by piece.
  if (quote !== undefined && text[end] === quote) {
    const joined = reading.joined(end + 1, read);
    if (joined !== undefined) return holdsCredentials(joined.read, isWeb) ? leftOut(joined.end, quote) : keep();
  }

  // Quoted code is cut to a length, and an `@` cut off cannot be seen.
  const isHost = areHosts(read, true);
  if (isHost && !read.endsWith(':')) return quote !== undefined && end === text.length && isWeb && isTokenLike(read) ? leftOut(end) : keep();
  // `name:text` with no `@` yet: the opening of a password with a slash in it, or of nothing.
  const rest = reading.rest(end, ending, hole);
  if (rest.at !== -1) return isWeb || isServer || rest.toHost ? leftOut(rest.end) : keep();
  if (isHost || quote === undefined) return keep();
  if (text[rest.end] !== quote) return leftOut(rest.end);
  const joined = reading.joined(rest.end + 1, `${read}/`);
  return joined?.read.includes('@') === true ? leftOut(joined.end, quote) : keep();
};

/** Whether the pieces of an address, joined, hold a user name or a password, or may: `user:sec` that something follows. */
const holdsCredentials = (joined: string, isWeb: boolean): boolean => {
  const slash = joined.search(/[/?#]/);
  const read = slash === -1 ? joined : joined.slice(0, slash);
  const at = read.lastIndexOf('@');
  if (at !== -1) {
    const user = read.slice(0, at);
    // Values of the code alone, `'http://' + user + ':' + pass + '@orders'`: nothing of them is written.
    return (isWeb ? user !== '' : user.includes(':')) && /[^\u0001:]/.test(user);
  }
  return !areHosts(read, true) && (slash === -1 ? isWeb : joined.includes('@', slash));
};

const linesIn = (text: string, from: number, end: number): number => {
  let lines = 0;
  for (let at = text.indexOf('\n', from); at !== -1 && at < end; at = text.indexOf('\n', at + 1)) lines += 1;
  return lines;
};

/** Where the scheme before a `//` starts, looking back no further than `floor`; -1 for none. */
const schemeStart = (text: string, slashes: number, floor: number, steps: Steps): number => {
  if (text[slashes - 1] !== ':') return -1;
  let start = -1;
  let index = slashes - 2;
  for (; index >= floor && isSchemeChar(text[index] as string); index -= 1) if (/[a-z]/i.test(text[index] as string)) start = index;
  steps.taken += slashes - index;
  return start;
};

/** What a `//` with no scheme does not open: one in the middle of a path (`a//b@c`), or closing a regular expression (`\//`). */
const IN_A_PATH = /[\w./\\%~+-]/;

/** {@link withoutCredentials} with whether an address was left out, and how many characters were looked at. */
export const cutCredentials = (text: string, steps: Steps = { taken: 0 }): { text: string; leftOut: boolean } => {
  let slashes = text.indexOf('//');
  if (slashes === -1) return { text, leftOut: false };
  const reading = new Reading(text, steps);
  let out = '';
  let done = 0;
  let leftOut = false;
  while (slashes !== -1) {
    const opens = schemeStart(text, slashes, done, steps);
    const start = opens === -1 ? slashes : opens;
    if (opens === -1 && start > 0 && IN_A_PATH.test(text[start - 1] as string)) {
      slashes = text.indexOf('//', slashes + 1);
      continue;
    }
    const piece = cutAt(reading, start, slashes + 2, opens === -1 ? undefined : text.slice(opens, slashes - 1));
    out += text.slice(done, start) + piece.text;
    done = piece.end;
    leftOut ||= piece.leftOut === true;
    slashes = text.indexOf('//', piece.end);
  }
  steps.taken += text.length;
  return { text: out + text.slice(done), leftOut };
};

/**
 * A text with the user name and password taken out of every address in it: a
 * message, code a row quotes, an address alone. An address whose password
 * cannot be told from its host is left out whole, `…` in its place. The value
 * of what is named as a secret, in a query or a header or as what stands in
 * for a setting, is left out too, and its name stays (R249).
 */
export const withoutCredentials = (text: string): string => withoutSecretValues(cutCredentials(withoutUnhosted(text)).text);

/** `The path after user:secret@ is a value`: a user name and a password whose host an earlier version did not read, with no scheme beside them (R249). */
const UNHOSTED = /(?<![\w.%~+:@/-])[\w.%~+-]{1,80}:[^\s:@/'"`(){}<>,;$]{1,200}@(?= )/g;
const mayBeUnhosted = (text: string): boolean => text.includes('@ ');
const withoutUnhosted = (text: string): string => (mayBeUnhosted(text) ? text.replace(UNHOSTED, LEFT_OUT) : text);

/**
 * Lines of a source file as an answer shows them, as many as there were. Read
 * whole, so that an address put together over two lines is read as one: a
 * part of a file is cleaned with what stands around it, and cut afterwards.
 */
export const codeWithoutCredentials = (code: string): string => withoutCredentials(code);

/** How much further than it quotes a row reads: an address is whole by then, and a call may hold a file's worth of code. */
const PAST_THE_QUOTE = 2000;

/** Code as a row quotes it, at most `length` of it: cleaned first, since a password cut in half is told by nothing. */
export const quotedCode = (code: string, length: number): string => withoutCredentials(code.slice(0, length + PAST_THE_QUOTE)).slice(0, length);

/**
 * An address without its user name and password, and without the values of
 * its query that are named as a secret; or nothing where it cannot be told
 * where the password ends: part of a password is not an address.
 */
export const addressWithoutCredentials = (address: string): string | undefined => {
  const { text, leftOut } = cutCredentials(address);
  return leftOut ? undefined : withoutSecretQueries(text);
};

/** An address without its user name and password alone: whether its host was cut right is told by those. */
const addressWithoutUser = (address: string): string | undefined => {
  const { text, leftOut } = cutCredentials(address);
  return leftOut ? undefined : text;
};

/** The id of a third party, by its host. */
const EXTERNAL_API = 'external_api:';

/**
 * A host with what stood before it in its address, which had no scheme beside
 * it to say more: `orders:3000` of `user:secret@orders:3000`.
 */
const hostAfterUser = (host: string): string => {
  if (host.startsWith(LEFT_OUT)) return host;
  const at = host.lastIndexOf('@');
  return at !== -1 && host.slice(0, at).includes(':') ? host.slice(at + 1) : host;
};

const cleanPart = (text: string): string =>
  text.startsWith(EXTERNAL_API) ? `${EXTERNAL_API}${hostAfterUser(text.slice(EXTERNAL_API.length))}` : withoutCredentials(text);

/** Any text of a report: a sentence, code, an id, or a key made of those, whose parts are cleaned one by one. */
const cleanText = (text: string): string => cleanedByPart(text, cleanPart) ?? cleanPart(text);

/** Whether a value holds a text that may have an address or a secret in it: few do, and those are not copied. */
const mayHoldSecret = (value: unknown): boolean => {
  if (typeof value === 'string') return value.includes('//') || value.startsWith(EXTERNAL_API) || mayBeUnhosted(value) || mayNameSecret(value);
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(mayHoldSecret);
  for (const key in value) if (mayHoldSecret(key) || mayHoldSecret((value as Record<string, unknown>)[key])) return true;
  return false;
};

type Clean = (text: string) => string;

const cleanValue = <Value>(value: Value, clean: Clean): Value => {
  if (typeof value === 'string') return clean(value) as Value;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => cleanValue(item, clean));
    return items.some((item, index) => item !== value[index]) ? (items as Value) : value;
  }
  let changed = false;
  const entries = Object.entries(value).map(([key, item]) => {
    const kept: [string, unknown] = [clean(key), cleanValue(item as unknown, clean)];
    changed ||= kept[0] !== key || kept[1] !== item;
    return kept;
  });
  return changed ? (Object.fromEntries(entries) as Value) : value;
};

/**
 * A value read from a graph with every text in it cleaned, keys too; the
 * value itself where there was nothing to take out.
 */
export const valueWithoutCredentials = <Value>(value: Value, clean: Clean = cleanText): Value => (mayHoldSecret(value) ? cleanValue(value, clean) : value);

/** What the addresses of a graph's requests say of the hosts cut from them. */
class Hosts {
  /** What a host became with its address. */
  private readonly now = new Map<string, string | null>();
  /** Hosts of an address that had nothing to take out, which are hosts whatever they look like. */
  private readonly whole = new Set<string>();

  constructor(nodes: readonly GraphNode[]) {
    for (const node of nodes) {
      const { url, host } = node.meta ?? {};
      if (typeof url !== 'string' || typeof host !== 'string') continue;
      const address = addressWithoutUser(url);
      if (address === url) this.whole.add(host);
      else this.now.set(host, address === undefined ? null : (hostAndPathOf(address)?.host ?? null));
    }
  }

  /** A host without the user name and password it was cut with, or `…` for the opening of a password with a slash in it. */
  clean(host: string): string {
    // Named already, by what uses it.
    if (host.startsWith(LEFT_OUT)) return host;
    if (this.now.has(host)) return this.now.get(host) ?? LEFT_OUT;
    if (this.whole.has(host)) return host;
    const alone = hostAfterUser(host);
    return areHosts(alone.replace(/\$\{[^}]*\}/g, HOLE), true) ? alone : LEFT_OUT;
  }
}

/**
 * An id that stands apart from its graph, in a file a person keeps, or a key
 * made of ids, cleaned as the graph's own is. No request says there what a
 * third party's host was cut from, so one that is no host is left out.
 */
export const idWithoutCredentials = (id: string): string => cleanedByPart(id, cleanId) ?? cleanId(id);

const cleanId = (id: string): string =>
  id.startsWith(EXTERNAL_API) ? `${EXTERNAL_API}${new Hosts([]).clean(id.slice(EXTERNAL_API.length))}` : withoutCredentials(id);

const hostAndPathOf = (address: string): { readonly host: string; readonly path: string } | undefined => {
  const [, host, path = ''] = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)([^?#]*)/i.exec(address) ?? [];
  return host === undefined ? undefined : { host: host.toLowerCase(), path };
};

/**
 * A setting whose name says it is a secret, without what stands in for it,
 * which is one too: that there is a default is said, and not what it is. Here
 * and not where the setting is read, so that a graph stored by a version that
 * kept it is cleaned as well.
 */
const withoutSecretDefault = (node: GraphNode): GraphNode => {
  if (node.type !== 'config_key' || node.meta?.['defaultValue'] === undefined) return node;
  const name = String(node.meta['key'] ?? node.label);
  if (!looksSecret(name) && !isSecretUnder(name, String(node.meta['defaultValue']))) return node;
  const { defaultValue: _default, ...meta } = node.meta;
  return { ...node, meta: { ...meta, fallback: true } };
};

/**
 * A node, cleaned. Its address may have been cut into a host and a path by a
 * reader that did not take the password out first, and then a piece of the
 * password is in either: they are cut again from the clean address, or go
 * with it where there is none.
 */
const cleanNode = (node: GraphNode, hosts: Hosts, clean: Clean): GraphNode => {
  let cleaned = valueWithoutCredentials(node, clean);
  const url = node.meta?.['url'];
  const address = typeof url === 'string' ? addressWithoutUser(url) : undefined;
  if (typeof url === 'string' && address !== url) {
    const { host, path = '' } = (address === undefined ? undefined : hostAndPathOf(address)) ?? {};
    const wasPath = node.meta?.['path'];
    const isCutWrong = typeof wasPath === 'string' && wasPath.includes('@') && !path.includes('@');
    const nowPath = address === undefined ? null : isCutWrong ? normalizePath(path) : wasPath;
    const meta = { ...cleaned.meta, url: address === undefined ? null : withoutSecretQueries(address), path: nowPath, ...(cleaned.meta?.['host'] === undefined ? {} : { host: host ?? null }) };
    const label = typeof wasPath === 'string' && nowPath !== wasPath ? node.label.replace(wasPath, () => (typeof nowPath === 'string' ? nowPath : '?')) : cleaned.label;
    return { ...cleaned, label: withoutCredentials(label), meta };
  }
  const host = cleaned.meta?.['host'];
  if (typeof host === 'string' && hosts.clean(host) !== host) cleaned = { ...cleaned, meta: { ...cleaned.meta, host: hosts.clean(host) } };
  if (cleaned.type === 'external_api' && hosts.clean(cleaned.label) !== cleaned.label) cleaned = { ...cleaned, label: hosts.clean(cleaned.label) };
  return cleaned;
};

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The first of every key, what the later ones add to its `meta` under it, as
 * the builder merges two contributions.
 */
const merged = <Item extends { meta?: Record<string, unknown> }>(items: readonly Item[], keyOf: (item: Item) => string): Item[] => {
  const byKey = new Map<string, Item>();
  for (const item of items) {
    const first = byKey.get(keyOf(item));
    if (first === undefined) byKey.set(keyOf(item), item);
    else if (item.meta !== undefined) byKey.set(keyOf(item), { ...first, meta: { ...item.meta, ...first.meta } });
  }
  return [...byKey.values()];
};

/** What a repository's graph and a project's have in common. */
type Graph = Pick<RepoGraph, 'nodes' | 'edges' | 'types' | 'unresolved'>;

/**
 * What each id that changes becomes. Two that differed only in who asked are
 * one thing, and get one id. Two whose address was left out are told apart by
 * nothing that is left, and are not one thing: each is named after what uses
 * it, `channel:… of shop#src/a.ts:Orders.send`, so that no two meet.
 */
const idsAfter = (graph: Graph, hosts: Hosts): ReadonlyMap<string, string> => {
  const ids = new Map<string, string>();
  const unnamed: Array<{ readonly node: GraphNode; readonly left: string }> = [];
  for (const node of graph.nodes) {
    if (!mayHoldSecret(node.id)) continue;
    const host = node.id.startsWith(EXTERNAL_API) ? hosts.clean(node.id.slice(EXTERNAL_API.length)) : undefined;
    const cut = host === undefined ? cutCredentials(node.id) : undefined;
    const { text, leftOut } = cut === undefined ? { text: `${EXTERNAL_API}${host}`, leftOut: host === LEFT_OUT } : { text: withoutSecretValues(cut.text), leftOut: cut.leftOut };
    if (leftOut) unnamed.push({ node, left: text });
    else if (text !== node.id) ids.set(node.id, text);
  }
  if (unnamed.length === 0) return ids;
  const wanted = new Set(unnamed.map(({ node }) => node.id));
  const users = new Map<string, string>();
  for (const { from, to } of graph.edges) {
    for (const [id, other] of [[from, to], [to, from]] as const) {
      if (wanted.has(id) && !wanted.has(other) && (users.get(id) === undefined || other < (users.get(id) as string))) users.set(id, other);
    }
  }
  const taken = new Set(graph.nodes.map((node) => node.id));
  for (const { node, left } of unnamed.sort((a, b) => cmp(a.node.id, b.node.id))) {
    const name = `${left} of ${withoutCredentials(users.get(node.id) ?? node.repo)}`;
    let id = name;
    for (let count = 2; taken.has(id); count += 1) id = `${name} (${count})`;
    taken.add(id);
    ids.set(node.id, id);
  }
  return ids;
};

/**
 * A graph no text of which holds the user name or the password of an address,
 * nor the value of anything named as a secret: the default of a setting, a
 * field of a query, a header in quoted code.
 *
 * The one place all of a graph passes through: the builder's and the
 * linker's last step. An id may hold an address (a channel's name, a third
 * party's host), so ids are cleaned with everything that names them. A graph
 * with nothing to take out comes back as it was, the same object.
 */
export const graphWithoutCredentials = <Whole extends Graph>(graph: Whole): Whole => {
  const hosts = new Hosts(graph.nodes);
  const ids = idsAfter(graph, hosts);
  // An id of a third party that stays was judged with its host, which its text alone does not say.
  const clean: Clean = (text) => ids.get(text) ?? (text.startsWith(EXTERNAL_API) ? `${EXTERNAL_API}${hosts.clean(text.slice(EXTERNAL_API.length))}` : withoutCredentials(text));
  const nodes = graph.nodes.map((node) => cleanNode(withoutSecretDefault(node), hosts, clean));
  const edges = graph.edges.map((edge) => valueWithoutCredentials(edge, clean));
  // What a type is made of is no value: `authorization: string` is held against another's.
  const types: TypeRegistry = valueWithoutCredentials(graph.types, (text) => ids.get(text) ?? withoutSecretQueries(cutCredentials(text).text));
  const unresolved: Unresolved[] = valueWithoutCredentials(graph.unresolved, clean);
  const isSame =
    types === graph.types &&
    unresolved === graph.unresolved &&
    nodes.every((node, index) => node === graph.nodes[index]) &&
    edges.every((edge, index) => edge === graph.edges[index]);
  if (isSame) return graph;
  const edgeKey = (edge: GraphEdge): string => `${edge.from}\u0000${edge.to}\u0000${edge.type}`;
  return {
    ...graph,
    nodes: merged(nodes, (node) => node.id).sort((a, b) => cmp(a.id, b.id)),
    edges: merged(edges, edgeKey).sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.type, b.type)),
    types,
    unresolved,
  };
};

const isGraph = (value: unknown): value is Graph => {
  if (value === null || typeof value !== 'object') return false;
  const { nodes, edges, types, unresolved } = value as Partial<Record<keyof Graph, unknown>>;
  return Array.isArray(nodes) && Array.isArray(edges) && Array.isArray(unresolved) && types !== null && typeof types === 'object';
};

/**
 * What a file is written from, without the user name and password of any
 * address in it: a graph as {@link graphWithoutCredentials} answers it, its
 * other fields too, and anything else text by text. For whoever writes a file
 * under the output directory, whatever made what is written.
 */
export const writtenWithoutCredentials = <Value>(value: Value): Value => {
  if (!isGraph(value)) return valueWithoutCredentials(value);
  const graph = graphWithoutCredentials(value);
  const { nodes: _nodes, edges: _edges, types: _types, unresolved: _unresolved, ...beside } = graph;
  const clean = valueWithoutCredentials(beside);
  return clean === beside ? graph : { ...graph, ...clean };
};
