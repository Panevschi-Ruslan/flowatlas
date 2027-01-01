import { Node, type CallExpression, type NewExpression, type Node as TsNode } from 'ts-morph';
import { quotedCode } from './address-credentials.js';
import { readHanded, type LeftOut, type QuotedAs } from './masked-call.js';
import { markOfValues } from './message-calls.js';

/**
 * Code as anything a graph keeps quotes it (R264): a value that is handed to a
 * call in it is left out, since it may be a password, and a graph, a baseline
 * and an uploaded log are shared. `open({ password: 'x' }).topic` is
 * `open({ password: '…' }).topic …#3f`. The mark is what is left to compare by:
 * a row is told from another by what it says.
 *
 * Every reader quotes by one of the functions here that take a node, and by no
 * `getText()` of its own.
 */

/** How much of the code a row quotes. */
const QUOTE = 60;
/** How much of a request: its address is further in. */
const REQUEST = 80;
/** How much of it is looked at: a call may hold a file's worth of code. */
const MOST_READ = 4000;

const MARK = / …#[0-9a-f]{2}(?![0-9a-z])/g;
const MARK_LAST = / …#[0-9a-f]{2}$/;
const ARROW = ' -> ';

/** Whether a text was quoted here before: it stays as it is. */
const isMarked = (text: string): boolean => text.search(MARK) >= 0;

/** A text of a row without the marks in it, for where nothing at all is to be said of a value. */
export const withoutMarks = (text: string): string => text.replaceAll(MARK, '');

export const marksIn = (text: string): readonly string[] => text.match(MARK) ?? [];

/** A text and the mark it ends in,for whoever shortens it. */
export const markApart = (text: string): readonly [string, string] => {
  const [mark = ''] = MARK_LAST.exec(text) ?? [];
  return [text.slice(0, text.length - mark.length), mark];
};

const onOneLine = (code: string): string => code.replace(/\s+/g, ' ');

/** What is before the code in a text of a row, and the code: `Orders.place -> open(key).topic`. */
export const partsOfRowText = (text: string): readonly [string, string] => {
  const at = text.indexOf(ARROW);
  return at < 0 ? ['', text] : [text.slice(0, at + ARROW.length), text.slice(at + ARROW.length)];
};

/** The mark of what was left out, a value on several lines as on one: a key has it on one. */
export const markOf =(left: readonly LeftOut[]): string | undefined => markOfValues(left.flatMap(({ values }) => values.map(onOneLine)));

/** At most `length` of code, without the values handed to a call in it, and the mark of those of which it shows that they were there. */
const quoted = (code: string, length: number, as: QuotedAs): string => {
  if (isMarked(code)) return code;
  const { masked, left } = readHanded(quotedCode(code, MOST_READ), as);
  const mark = markOf(left.filter(({ at }) => at < length));
  return `${masked.slice(0, length)}${mark === undefined ? '' : ` …#${mark}`}`;
};

export const quotedWithoutValues = (code: string, length = QUOTE): string => quoted(code, length, 'code');

/** A piece of code: what a name could not be read from, or what is called. */
export const quoteOf = (node: TsNode, length?: number): string => quotedWithoutValues(node.getText(), length);

/** The same on one line. */
export const quoteOnOneLine = (node: TsNode, length?: number): string => quotedWithoutValues(onOneLine(node.getText()), length);

/**
 * A whole call that names an address. The address stays readable, and what is
 * handed to a call in it does not. It is the request itself that is handed in,
 * and never the address of one: `nameFor('x')` alone would be read as asking
 * for `x`.
 */
export const quoteOfRequest = (request: CallExpression | NewExpression, length = REQUEST, isOnOneLine = false): string =>
  quoted(isOnOneLine ? onOneLine(request.getText()) : request.getText(), length, 'request');

/** What a query is made on, of the call that makes it. What it says it reads from is a name: `` db.collection(`orders_${region}`) ``. */
export const quoteOfReceiver = (query: CallExpression, length = QUOTE): string => {
  const callee = query.getExpression();
  return Node.isPropertyAccessExpression(callee) || Node.isElementAccessExpression(callee) ? quoted(callee.getExpression().getText(), length, 'query') : quoteOf(callee, length);
};

/** The same with what is called on it: `this.orders.find`. */
export const quoteOfQuery = (query: CallExpression, length?: number): string => {
  const callee = query.getExpression();
  const [said, mark] = markApart(quoteOfReceiver(query, length));
  return Node.isPropertyAccessExpression(callee) ? `${said}.${callee.getName()}${mark}` : `${said}${mark}`;
};

/** An address with code in it, `/orders/${idFor('…')}`. */
export const quotedAddress = (address: string): string => {
  const [said, mark] = markApart(quotedWithoutValues(`\`${address}\``, Number.POSITIVE_INFINITY));
  return `${said.slice(1, -1)}${mark}`;
};

/** What a call calls, whole, as every reader of calls names it: a member is written behind what it is of, on whichever line it stands. */
export const quoteOfCallee = (callee: TsNode): string => {
  if (!Node.isPropertyAccessExpression(callee)) return quoteOf(callee, Number.POSITIVE_INFINITY);
  const [said, mark] = markApart(quoteOf(callee.getExpression(), Number.POSITIVE_INFINITY));
  return `${said}.${callee.getName()}${mark}`;
};

/** The first line of code, for a sentence that names it. */
export const quoteOfFirstLine = (node: TsNode): string => quotedWithoutValues(node.getText().split(/\r?\n/)[0] ?? '', Number.POSITIVE_INFINITY);

/** Code on one line that says where it was cut: `bucketNameFor(stage, region...`. */
export const shortened = (code: string, length: number): string => {
  const flat = onOneLine(code);
  const [said] = markApart(quotedWithoutValues(flat, Number.POSITIVE_INFINITY));
  if (said.length <= length) return quotedWithoutValues(flat, length);
  const [cut, mark] = markApart(quotedWithoutValues(flat, length - 3));
  return `${cut}...${mark}`;
};

/**
 * Code around names that are known, on one line: `bus.emit('ORDER_PAID', { pin: '…' })`. They stay, wherever
 * they stand, and no mark says that anything else was left out: it is for a person to find the place by.
 */
export const quotedAround = (code: string, names: readonly string[], length: number): string => {
  const written = names.filter((name) => name !== '').flatMap((name) => (name.startsWith('/') ? [name] : [`'${name}'`, `"${name}"`, `\`${name}\``]));
  const held = written.reduce((text, each, at) => text.replaceAll(each, () => `$kept_${at}$`), onOneLine(code));
  const masked = withoutMarks(quotedWithoutValues(held, Number.POSITIVE_INFINITY));
  return masked.replace(/\$kept_(\d+)\$/g, (all, at: string) => written[Number(at)] ?? all).slice(0, length);
};

/** Code in the id of a node, on one line and without a mark: where it stands tells two apart. */
export const quoteInId = (node: TsNode, length?: number): string => withoutMarks(quoteOnOneLine(node, length));
