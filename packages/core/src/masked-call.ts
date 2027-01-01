/**
 * What is called, as a graph keeps it: without a value that is written in it
 * (R254). `open({ password: 'x' }).publish` is `open({ password: '…' }).publish`.
 *
 * Asked of a text and not of what a parser made of it, since a graph of an
 * earlier version is asked as well: its calls are compared with those kept now,
 * and are said by the same words. So a text that is masked stays as it is, and
 * one that was cut within a value is masked to its end.
 */

const HIDDEN = '…';
const QUOTES: ReadonlySet<string> = new Set(["'", '"', '`']);

/** A method taken by its name in text, at the end of what is called: `out["publish"]`, `getattr(out, "publish")`. */
const NAMED_LAST = /(?:\[|, )(['"`])(?:s?publish|publish_?batch|p?subscribe|emit|produce|consume|send|send_?message(?:_?batch)?|send_?to_?queue|send_?and_?wait|basic_?(?:publish|consume)|put_?events|put_?records?)\1[\])]$/i;
/** `import 'house-bus'`, which stands for every call to a library: the graph has the name beside it. */
const IMPORT = /^import '[^']*'$/;

/** What stands before a regular expression and never before a division. */
const BEFORE_PATTERN = /(?:^|[(,=:[&|?{;>]|(?<!\+)\+|(?<![\w$)\]!])!|(?<![\w$.])(?:return|typeof|case|delete|void|throw|new|else|do|in|instanceof))\s*$/;
/**
 * What may stand before either: `if (key) /a/.test(key)` and `size(key) / 2`,
 * a word that is a name in one place and none in another, `key! / 2`.
 */
const BEFORE_EITHER = /(?:[)}+\-*%<~^!/]|(?<![\w$.])(?:of|await|yield|async))\s*$/;
const NUMBER = /(?<![\w$])\d\w*(?:\.\d\w*)?/g;

/** Where a value that begins at `start` ends, or the end of the text. Some languages have three quotes for one that may hold a quote. */
const endOfQuoted = (text: string, start: number): number => {
  const quote = text[start] ?? '';
  const closing = quote !== '`' && text.startsWith(quote.repeat(3), start) ? quote.repeat(3) : quote;
  let at = start + closing.length;
  while (at < text.length) {
    if (text[at] === '\\') at += 2;
    else if (text.startsWith(closing, at)) return at + closing.length;
    else if (quote === '`' && text.startsWith('${', at)) at = endOfHole(text, at + 2);
    else at += 1;
  }
  return text.length;
};

/** Past the brace that closes what a template has filled in. */
const endOfHole = (text: string, start: number): number => {
  let [at, depth] = [start, 1];
  while (at < text.length) {
    const each = text[at] ?? '';
    if (QUOTES.has(each)) {
      at = endOfQuoted(text, at);
      continue;
    }
    depth += each === '{' ? 1 : each === '}' ? -1 : 0;
    at += 1;
    if (depth === 0) return at;
  }
  return text.length;
};

const endOfPattern = (text: string, start: number): number => {
  let isInClass = false;
  for (let at = start + 1; at < text.length; at += 1) {
    const each = text[at];
    if (each === '\\') at += 1;
    else if (each === '[') isInClass = true;
    else if (each === ']') isInClass = false;
    else if (each === '/' && !isInClass) return at + 1;
  }
  return text.length;
};

interface CallRead {
  readonly masked: string;
  /** What was taken out, in order, and each text for itself: a mark of one is never of what stands beside it. A comment between two others is none. */
  readonly values: readonly string[];
}

/** Code of which nobody knows where its texts begin, cut at every quote: each text is then a piece, whichever side of it is the text. */
const piecesOfCode = (code: string): string[] => code.split(/(?<!\\)['"`]/);

/**
 * What stands before a parenthesis that holds a value together and hands
 * nothing over. A word is one of these only where no function can have it as
 * its name: `of('x')`, `async('x')` and, in a script, `await('x')` are calls,
 * and so is a member of any name, `keys.delete('x')`, `this.#delete('x')`.
 */
const BEFORE_GROUP = /(?:^|[=([{,;:?&|+\-*/%<~^]|=>|(?<![\p{ID_Continue}$)\]!])!|(?<![\p{ID_Continue}$.#]|\.\s+)(?:return|typeof|void|in|instanceof|case|new|delete|throw|else|do))$/u;
/** Before one in a sentence, where a quote is as well an apostrophe and nothing else is code. */
const CALLED_IN_PROSE = /[\p{ID_Continue}$)\]>]$/u;
/** What it is handed is the pattern or the address itself. */
const NAME_MADE = /(?<![\p{ID_Continue}$.#])(?:RegExp|URL|import|require)$/u;
/**
 * The first thing it is handed is the name of what is read, in a chain a query
 * is written as. Much else is made `from` something, `Readable.from('x')`, so
 * that word is one of a query behind a call, `select('id').from('orders')`, or
 * behind what is called as a store is.
 */
const PLACE_NAMED = /\.(?:collection|table)(?:<[^()]*>)?$|(?:\)|(?<![\p{ID_Continue}$])(?:db|database|sql|trx|tx|transaction|em|manager|conn|connection|client|query|qb|builder|store|schema))\s*[?!]?\.(?:from|into)(?:<[^()]*>)?$/u;
/** The parts of a request's options that may be its address, of which the first that is there is, and what goes before one. */
const ADDRESS_FIELDS = ['url', 'uri', 'href', 'path'];
const BASE_FIELDS = ['baseURL', 'baseUrl'];
const FIELD = /^\s*([\w$]+)\s*(?:[:,}]|$)/;
const VERB = /^\s*(['"`])(?:get|head|post|put|patch|delete|options)\1\s*$/i;
/** `this.config.get('ORDERS_TOPIC')`: what is first is the name of a setting, which is where a reader has to look. What stands in for it is a value. */
const SETTING_READ = /(?:config(?:service)?|env)[?!]?\.(?:get|getOrThrow|require)(?:<[^()]*>)?$/i;
const SETTING = /^\s*(['"`])[\w.:-]+\1(?=\s*[,)])/;

/**
 * What is quoted, which says what of it is a name and stays:
 * - `code`: a name that could not be read, or what is called. Every value that is handed to a call is out.
 * - `request`: a whole call that names an address. That argument is read as a name is.
 * - `query`: what a query is made on. What a chain says it reads from is a name.
 * - `prose`: a sentence with code in it, whose own quotes are none of code.
 * - `prose that names`: the same, with what is handed to the call it quotes read as a name.
 */
export type QuotedAs = 'code' | 'request' | 'query' | 'prose' | 'prose that names';

type Hides = 'all' | 'address' | QuotedAs;

/** Code that a value which stands in it for itself is a name in. */
const isName = (hides: Hides): boolean => hides === 'code' || hides === 'request' || hides === 'query' || hides === 'address';
const isProse = (hides: Hides): boolean => hides === 'prose' || hides === 'prose that names';

/** Values that were taken out, and where in what is left of the text what stands for them is. */
export interface LeftOut {
  readonly at: number;
  readonly values: readonly string[];
}

class CodeReader {
  readonly left: LeftOut[] = [];
  masked = '';
  /** Whether the text ends within something that was begun in it. */
  isOpen = false;
  /** Whether that is a value which was left out, so there may have been more of it. */
  isValueOpen = false;
  /** Where each call begins to be handed something, of those that stand in no other, and where the last one ends. */
  readonly calls: number[] = [];
  callsEnd = 0;
  #from: number;

  /** One that is nested reads to the bracket which closes what it stands in, or to the comma behind it. */
  constructor(
    private readonly code: string,
    private readonly hides: Hides,
    private at = 0,
    private readonly nested: 'no' | 'whole' | 'to a comma' = 'no',
    private readonly requestAt = -1,
  ) {
    this.#from = at;
  }

  read(): this {
    const { code, nested, hides } = this;
    const start = this.at;
    let depth = 0;
    while (this.at < code.length) {
      const each = code[this.at] ?? '';
      if (nested !== 'no' && depth === 0 && (')]}'.includes(each) || (nested === 'to a comma' && each === ','))) {
        this.#flush();
        return this;
      }
      if (hides !== 'all' && this.#isHanded(each)) this.#within(each, start);
      else if (hides === 'all' && each === '(' && SETTING_READ.test(this.#before)) {
        // The name of a setting is no value wherever it is read.
        depth += 1;
        this.at += 1;
        this.#flush();
        this.at += SETTING.exec(code.slice(this.at))?.[0].length ?? 0;
        this.masked += code.slice(this.#from, this.at);
        this.#from = this.at;
      } else if (isProse(hides) || !this.#value(each)) {
        depth += '([{'.includes(each) ? 1 : ')]}'.includes(each) ? -1 : 0;
        this.at += 1;
      }
    }
    this.#flush();
    this.isOpen ||= nested !== 'no' || depth > 0;
    return this;
  }

  get #before(): string {
    return this.masked + this.code.slice(this.#from, this.at);
  }

  /** What is written in an object is handed on as much as an argument is. */
  #isHanded(each: string): boolean {
    if (isProse(this.hides)) return each === '(' && CALLED_IN_PROSE.test(this.#before);
    return each === '{' || (each === '(' && !BEFORE_GROUP.test(this.#before.trimEnd()));
  }

  #flush(): void {
    const plain = this.code.slice(this.#from, this.at);
    let from = 0;
    for (const { 0: number, index } of this.hides === 'all' ? plain.matchAll(NUMBER) : []) {
      this.masked += plain.slice(from, index);
      this.left.push({ at: this.masked.length, values: [number] });
      this.masked += HIDDEN;
      from = index + number.length;
    }
    this.masked += plain.slice(from);
    this.#from = this.at;
  }

  #hide(end: number, by: string, piecesOf = (value: string): string[] => [value]): void {
    this.#flush();
    const { code, at } = this;
    if (by !== '') {
      this.left.push({ at: this.masked.length + by.indexOf(HIDDEN), values: piecesOf(code.slice(at, end)) });
      // One that ends with the text and is not closed would take in what is written behind it.
      this.isValueOpen ||= end >= code.length && (code.endsWith(HIDDEN) || code[at] === '/' || endOfQuoted(`${code} `, at) > end);
    }
    this.masked += by;
    [this.at, this.#from] = [end, end];
  }

  /** Past a bracket, what is in it, and the one that closes it. */
  #within(each: string, start: number): void {
    const [{ code, hides }, before] = [this, this.#before];
    const isCall = each === '(';
    if (isCall) this.calls.push(this.at);
    const isRequest = isCall && this.at === this.requestAt;
    const isAddress = hides === 'address' && each === '{' && code.slice(start, this.at).trim() === '';
    const isSetting = isName(hides) && isCall && SETTING_READ.test(before);
    this.at += 1;
    if (isSetting) this.at += SETTING.exec(code.slice(this.at))?.[0].length ?? 0;
    this.#flush();
    if (isRequest) {
      const [first = ''] = this.#partsAhead();
      const addressAt = VERB.test(first) ? 1 : 0;
      this.#parts((index) => (index <= addressAt ? 'address' : 'all'));
    } else if (isAddress) {
      const fields = this.#partsAhead().map((part) => FIELD.exec(part)?.[1] ?? '');
      const address = ADDRESS_FIELDS.find((each) => fields.includes(each)) ?? '';
      this.#parts((index) => ([address, ...BASE_FIELDS].includes(fields[index] || '-') ? 'code' : 'all'));
    } else if (hides === 'query' && isCall && PLACE_NAMED.test(before)) this.#parts((index) => (index === 0 ? 'code' : 'all'));
    else if (isCall && isName(hides) && NAME_MADE.test(before)) this.#inside(hides, 'whole');
    else this.#inside(hides === 'prose that names' ? 'code' : 'all', 'whole');
    if (isCall) this.callsEnd = Math.min(this.at + 1, code.length);
    this.#from = this.at;
    this.at = Math.min(this.at + 1, code.length);
  }

  /** What is between two commas, each read as it is told to be. */
  #parts(hidesOf: (index: number) => Hides): void {
    for (let index = 0; ; index += 1) {
      this.#inside(hidesOf(index), 'to a comma');
      if (this.code[this.at] !== ',') return;
      this.masked += ',';
      this.at += 1;
    }
  }

  /** The same as they are written, before any is read. */
  #partsAhead(): string[] {
    const parts: string[] = [];
    for (let from = this.at; ; ) {
      const { at } = new CodeReader(this.code, 'all', from, 'to a comma').read();
      parts.push(this.code.slice(from, at));
      if (this.code[at] !== ',') return parts;
      from = at + 1;
    }
  }

  #inside(hides: Hides, to: 'whole' | 'to a comma'): void {
    const inner = new CodeReader(this.code, hides, this.at, to).read();
    for (const { at, values } of inner.left) this.left.push({ at: this.masked.length + at, values });
    this.masked += inner.masked;
    this.isOpen ||= inner.isOpen;
    this.isValueOpen ||= inner.isValueOpen;
    this.at = inner.at;
  }

  #value(each: string): boolean {
    const { code, at } = this;
    const isKept = isName(this.hides);
    if (each === '`' && isKept && BEFORE_GROUP.test(this.#before.trimEnd())) this.#template();
    else if (isKept && each !== '`' && QUOTES.has(each)) {
      this.at = endOfQuoted(code, at);
      this.isOpen ||= endOfQuoted(`${code} `, at) > this.at;
    }
    // `"x"` and `'x'` are one text, and which of them was written is no change.
    else if (each === '`') this.#handedTemplate();
    else if (QUOTES.has(each)) this.#hide(endOfQuoted(code, at), `'${HIDDEN}'`);
    else if (code.startsWith('/*', at)) this.#hide(code.includes('*/', at + 2) ? code.indexOf('*/', at + 2) + 2 : code.length, '');
    else if (code.startsWith('//', at)) this.#hide(code.length, HIDDEN, piecesOfCode);
    else if (each === '/') return this.#slash();
    else return false;
    return true;
  }

  /** A slash that may be either is a division where no other could end a pattern; else all behind it is left out, since where its texts begin is not known. */
  #slash(): boolean {
    const { code, at } = this;
    const mayEnd = code.includes('/', at + 1) || code.endsWith(HIDDEN);
    if (BEFORE_PATTERN.test(this.#before)) {
      if (isName(this.hides)) this.at = endOfPattern(code, at);
      else this.#hide(endOfPattern(code, at), `/${HIDDEN}/`);
    } else if (mayEnd && BEFORE_EITHER.test(this.#before)) this.#hide(code.length, `/${HIDDEN}`, piecesOfCode);
    else return false;
    return true;
  }

  /** Of a template that is handed over the texts are values, and what is filled in is code. */
  #handedTemplate(): void {
    const { code } = this;
    this.#flush();
    this.masked += '`';
    this.at += 1;
    let [from, isEmpty] = [this.at, true];
    const hide = (isLast = false): void => {
      if (this.at > from || (isLast && isEmpty)) {
        this.left.push({ at: this.masked.length, values: [`\`${code.slice(from, this.at)}\``] });
        this.masked += HIDDEN;
      }
      isEmpty = false;
    };
    while (this.at < code.length && code[this.at] !== '`') {
      if (code.startsWith('${', this.at)) {
        hide();
        this.masked += '${';
        this.at += 2;
        this.#inside('all', 'whole');
        if (this.at < code.length) this.masked += '}';
        this.at = Math.min(this.at + 1, code.length);
        from = this.at;
      } else this.at = Math.min(this.at + (code[this.at] === '\\' ? 2 : 1), code.length);
    }
    const isClosed = this.at < code.length;
    hide(true);
    if (isClosed) this.masked += '`';
    this.isOpen ||= !isClosed;
    this.isValueOpen ||= !isClosed && this.masked.endsWith(HIDDEN);
    this.at = Math.min(this.at + 1, code.length);
    this.#from = this.at;
  }

  /** The texts of a template are parts of the name it is, and what is filled in is read as the rest is. */
  #template(): void {
    this.at += 1;
    while (this.at < this.code.length) {
      if (this.code[this.at] === '\\') this.at += 2;
      else if (this.code.startsWith('${', this.at)) {
        this.at += 2;
        this.#flush();
        this.#inside('code', 'whole');
        this.#from = this.at;
        this.at = Math.min(this.at + 1, this.code.length);
      } else if (this.code[this.at] === '`') {
        this.at += 1;
        return;
      } else this.at += 1;
    }
    this.isOpen = true;
  }
}

const read = (text: string): CallRead => {
  if (IMPORT.test(text)) return { masked: text, values: [] };
  const last = NAMED_LAST.exec(text)?.index ?? text.length;
  const { masked, left } = new CodeReader(text.slice(0, last), 'all').read();
  return { masked: masked + text.slice(last), values: left.flatMap(({ values }) => values) };
};

/**
 * A text without the values that are handed to a call in it, and with every
 * other: `` `orders.${key('x')}` `` is `` `orders.${key('…')}` ``. In an object
 * nothing says which text is the name of a channel, so all of them are out.
 *
 * Which call of a request names the address is told by the text alone, so that
 * a text of an earlier version is read as one of today is: it is the last one,
 * which ends the text or was cut within it.
 */
export const readHanded = (text: string, as: QuotedAs = 'code'): Pick<CodeReader, 'masked' | 'left' | 'isOpen' | 'isValueOpen'> => {
  if (as !== 'request') return new CodeReader(text, as).read();
  const { calls, callsEnd } = new CodeReader(text, as).read();
  return new CodeReader(text, as, 0, 'no', callsEnd >= text.trimEnd().length ? calls.at(-1) : undefined).read();
};

export const maskedCall = (text: string): string => read(text).masked;

/** The values `maskedCall` leaves out of a text. */
export const valuesInCall = (text: string): readonly string[] => read(text).values;

/** Whether a value is what `maskedCall` left in the place of one, also where the text was cut behind it. */
export const isLeftOut = (value: string): boolean => /^(?:(['"`])…+\1?|\/…+\/?|…+)$/.test(value);
