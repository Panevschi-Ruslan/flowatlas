import {
  addressWithoutCredentials,
  atPortPlace,
  choosesASegment,
  constantPropertyValue,
  continuesHost,
  endsAtHost,
  holeIn,
  joinedByRule,
  nameOfBase,
  normalizePath,
  numberAfterHost,
  PARAM_PLACEHOLDER,
  UNREAD_SPAN,
  urlMadeOf,
  writtenNumber,
  withoutCredentials,
  writtenSpan,
  type BasePathDropped,
  type NumberAfterHost,
  type UrlMade,
} from '@flowatlas/core';
import type { Node as TsNode } from 'ts-morph';
import { Node } from 'ts-morph';
import { evaluateExpression } from '@flowatlas/extractor-nestjs';
import { readConfig } from './config.js';
import { deref, rootConfigAddress, type SplitAddress } from './trace.js';
import type { SettingAddress } from '@flowatlas/core';

export interface UrlInfo {
  /** The address as written, with interpolations shown as `${…}`. */
  url: string | null;
  /** Path only, with parameters normalised, or null when it could not be read. */
  path: string | null;
  /** Environment key the address is rooted at, when it is. */
  baseUrlEnv: string | null;
  /**
   * What the code falls back to where that key is not set, when it writes one:
   * `process.env.ORDERS_URL ?? 'http://orders:3000'` (P77).
   */
  baseUrlDefault?: string;
  /** The module that fallback is written in, as the compiler names it (P296). */
  baseUrlDefaultFile?: string;
  /** The settings a chain of `||` reads after that key, in order (P296). */
  baseUrlAlso?: readonly string[];
  /** The settings of a condition's branches nobody settles, as equal candidates (P309). */
  baseUrlEither?: readonly string[];
  /** The settings of `baseUrlAlso` in the tiers they are read in, where a tier holds more than one (P325). */
  baseUrlAlsoTiers?: readonly (readonly string[])[];
  /** What of the setting's own path the request's takes the place of (R248). */
  basePathDropped?: BasePathDropped;
  /** What stands where the base should and was not read, as the code writes it; empty where that has no name (R245). */
  baseUnread?: string;
  /** Host, when the address names one outright. */
  host: string | null;
  /**
   * A number written straight after the host with no colon before it, read
   * as the address spells it - `localhost4600`, no port (P324).
   */
  portWithoutColon?: Pick<NumberAfterHost, 'number' | 'host'>;
}

/** The setting an address is rooted at, with what the code falls back to and the settings read after it. */
type Root = Pick<SettingAddress, 'key' | 'otherwise' | 'otherwiseFile' | 'also' | 'either' | 'alsoTiers'> & { readonly prefix?: string };

/** What a root says beyond its key, as an address carries it (P77, P296). */
const extrasOf = (root: Omit<Root, 'key'>): Pick<UrlInfo, 'baseUrlDefault' | 'baseUrlDefaultFile' | 'baseUrlAlso' | 'baseUrlEither' | 'baseUrlAlsoTiers'> => ({
  ...(root.otherwise === undefined ? {} : { baseUrlDefault: root.otherwise }),
  ...(root.otherwise === undefined || root.otherwiseFile === undefined ? {} : { baseUrlDefaultFile: root.otherwiseFile }),
  ...(root.also === undefined || root.also.length === 0 ? {} : { baseUrlAlso: root.also }),
  ...(root.either === undefined || root.either.length === 0 ? {} : { baseUrlEither: root.either }),
  ...(root.alsoTiers === undefined || root.alsoTiers.length === 0 ? {} : { baseUrlAlsoTiers: root.alsoTiers }),
});

const EMPTY: UrlInfo = { url: null, path: null, baseUrlEnv: null, host: null };

/**
 * The route part of an address.
 *
 * A query string and a fragment are arguments to a route rather than part of
 * it, so they are kept in the address as written and dropped from the path a
 * route is matched on.
 */
export const routePathOf = (address: string): string =>
  normalizePath(address.split(/[?#]/)[0] ?? '');

/** How a hole is shown in the address a person reads. */
const HOLE = '${…}';

/**
 * An address of its own host, read; nothing for one with no host. The user
 * name and the password go first, while what they end at can be told: cut
 * into host and path with them, a password with a slash in it is in both
 * (R247). One whose end cannot be told is no address that was read.
 */
const fromAbsolute = (written: string): UrlInfo | null => {
  const text = addressWithoutCredentials(written);
  if (text === undefined) return EMPTY;
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)([^?#]*)/i.exec(text);
  if (match === null) return null;
  const authority = match[2] ?? '';
  const path = match[3] ?? '';
  // `'https://shop.example' + path`, `` `https://shop.example${path}` ``
  // (P308): a value nobody read straight after the host, with nothing after
  // it, is what follows the host - the path - and the path is unread, never
  // the host's root. A host itself built from values is read as it was.
  // A port's place, `https://shop.example:${port}`, and the middle of the
  // host's name, `https://calendar.example.${region}`, are the host's (P312).
  const before = authority.endsWith(UNREAD_SPAN) && path === '' ? authority.slice(0, -UNREAD_SPAN.length) : '';
  if (before !== '' && endsAtHost(`${match[1] ?? ''}://${before}`)) return { url: text, path: UNREAD_SPAN, baseUrlEnv: null, host: before.toLowerCase() };
  return { url: text, path: routePathOf(path), baseUrlEnv: null, host: authority.toLowerCase() };
};

/**
 * An address {@link fromAbsolute} finds no host in: a path, or `//host/path`,
 * which can still hold a user name and a password (R247). `rest` is what its
 * path is read from, where that is not the address as it is shown.
 */
const hostless = (written: string, rest = written): UrlInfo => ({
  url: withoutCredentials(written),
  path: routePathOf(withoutCredentials(rest)),
  baseUrlEnv: null,
  host: null,
});

/** {@link fromAbsolute} of `rest`, shown as `written`, or nothing for one with no host. */
const fromAbsoluteShown = (rest: string, written: string): UrlInfo | null => {
  const absolute = fromAbsolute(rest);
  return absolute === null || absolute.url === null ? absolute : { ...absolute, url: withoutCredentials(written) };
};

/**
 * The hole a value nobody read leaves straight after the host, a path
 * written after it (P312): the opening of the path, unless everything the
 * value is followed to is the host's own - its port, the rest of its name -
 * then it is part of the host as before. The host is the text before a path
 * or a value nothing reads.
 */
const holeAfterHost = (before: string, after: string, expression: TsNode): string | undefined =>
  endsAtHost(before) && after.startsWith('/') && !continuesHost(expression) ? `/${UNREAD_SPAN}` : undefined;

/**
 * Works out what address a call reaches.
 *
 * The case that matters is an address rooted at a configuration key, because
 * that is what lets one service's outgoing call be matched to another service's
 * route later. Everything else is recorded as far as it can be read, and a fully
 * computed address is reported rather than guessed at.
 */
export const analyzeUrl = (node: TsNode, options: { readonly whole?: boolean } = {}): UrlInfo => {
  const info = readUrl(node, options);
  // A number written straight after the host with no colon (P324): the
  // address as it spells it, which is said.
  const glued = info.host === null ? undefined : numberAfterHost(node);
  return glued === undefined ? info : { ...info, portWithoutColon: { number: glued.number, host: glued.host } };
};

const readUrl = (node: TsNode, options: { readonly whole?: boolean }): UrlInfo => {
  // An address is often given a name before it is used; the name is not the
  // address, so follow it to what it was given.
  const argument = deref(node);
  const made = urlMadeOf(node);
  if (made !== undefined) return made === 'moved' ? EMPTY : readUrlMade(made);
  const literal = evaluateExpression(argument);
  if (literal.resolved && typeof literal.value === 'string') {
    return fromAbsolute(literal.value) ?? hostless(literal.value);
  }

  if (Node.isBinaryExpression(argument)) return fromConcatenation(argument);
  // The whole address is a setting: `fetch(process.env.REINDEX_URL)` asks for
  // whatever the setting holds, path and all, and nothing more (P91). The path
  // is empty rather than unread: it is the value's, which the linker reads.
  // Only for the address a request is made to (`whole`): a setting handed to a
  // helper as one piece of an address is that piece, not an address.
  // Read where it stands, not followed: a helper that builds an address on a
  // setting has written a path of its own, which following it would lose.
  if (!Node.isTemplateExpression(argument)) {
    const whole = options.whole === true ? readConfig(argument) : null;
    if (whole === null || whole.dynamic === true) return EMPTY;
    const otherwise = typeof whole.defaultValue === 'string' && whole.defaultValue !== '' ? whole.defaultValue : undefined;
    return {
      url: `\${${whole.key}}`,
      path: '',
      baseUrlEnv: whole.key,
      host: null,
      ...(otherwise === undefined ? {} : { baseUrlDefault: otherwise }),
    };
  }

  const head = argument.getHead().getLiteralText();
  const spans = argument.getTemplateSpans();

  let baseUrlEnv: string | null = null;
  let rooted: Root | null = null;
  let rest = head;
  let written = head;
  let start = 0;

  // An address that begins with a configuration value is rooted at it. The
  // value is rarely read where the request is made — it arrives as a
  // constructor argument and is kept in a property — so where it came from is
  // followed rather than only looked for in place.
  const [firstSpan] = spans;
  if (head === '' && firstSpan !== undefined) {
    const root = rootOf(firstSpan.getExpression());
    if (root !== null) {
      baseUrlEnv = root.key;
      rooted = root;
      const key = root.key;
      // The path a constant writes after the setting it is rooted at is the address's too (P296).
      rest = (root.prefix ?? '') + firstSpan.getLiteral().getLiteralText();
      written = `\${${key}}${rest}`;
      start = 1;
    }
  }

  for (let index = start; index < spans.length; index += 1) {
    const span = spans[index];
    if (span === undefined) continue;
    const value = evaluateExpression(span.getExpression());
    const text = span.getLiteral().getLiteralText();
    // What a hole is depends on what stands before it, a user name and a password aside (R247).
    rest = whileInHost(rest);
    // A number in the host's port place, or straight after the whole host,
    // is read as the address spells it (P324); in the path's place it is a
    // value a route parameter takes.
    const read =
      value.resolved && typeof value.value === 'string'
        ? value.value
        : (constantPropertyValue(span.getExpression(), { allowHost: index === 0 && rest === '' }) ??
          (atPortPlace(rest) || endsAtHost(rest) ? writtenNumber(span.getExpression()) : null));
    // A hole that fills a segment is a route parameter; one that could run over
    // a separator is a hole in what was read, and the address it sits in matches
    // no route at all. Both used to become `:param`, which is how an address
    // nobody could read became an edge marked `static`.
    const hole =
      holeAfterHost(rest, text, span.getExpression()) ??
      (choosesASegment(span.getExpression()) ? UNREAD_SPAN : holeIn(rest, text, index === spans.length - 1));
    rest += (read ?? hole) + text;
    // The address as written keeps every hole a hole, whichever it turned out
    // to be. It is what a person reads; the path is what a route is matched on.
    written += (read ?? HOLE) + text;
  }

  const fallback = rooted === null ? {} : extrasOf(rooted);
  const absolute = fromAbsoluteShown(rest, written);
  if (absolute !== null) return absolute.url === null ? EMPTY : { ...absolute, baseUrlEnv, ...fallback };
  // `${url}/predict`: what is asked is written, and only the base is not (R245).
  const isBaseUnread = baseUrlEnv === null && firstSpan !== undefined && head === '' && rest.startsWith(`${UNREAD_SPAN}/`);
  return { ...hostless(written, rest), baseUrlEnv, ...fallback, ...(isBaseUnread ? { baseUnread: nameOfBase(firstSpan.getExpression()) ?? '' } : {}) };
};

/**
 * `new URL(path, base)` (R245, R248), joined by the platform's own rule. The
 * base is read as the front of a template is: a setting where it stands, or
 * followed to where it was kept.
 */
const readUrlMade = ({ written, base }: UrlMade): UrlInfo => {
  if (base === undefined) return readUrl(written, { whole: true });
  const said = deref(base);
  // `X ?? 'http://orders'` is a setting with a fallback, `X + '/api'` an address put together.
  const isJoined = Node.isTemplateExpression(said) || (Node.isBinaryExpression(said) && said.getOperatorToken().getText() === '+');
  const isWritten = isJoined || urlMadeOf(base) !== undefined;
  const root = isWritten ? null : rootOf(base);
  const under: UrlInfo =
    root === null
      ? readUrl(base, { whole: true })
      : { url: `\${${root.key}}${root.prefix ?? ''}`, path: routePathOf(root.prefix ?? ''), baseUrlEnv: root.key, host: null, ...extrasOf(root) };
  const joined = joinedByRule(under, readUrl(written, { whole: true })) ?? EMPTY;
  return joined.host === null && joined.baseUrlEnv === null && joined.path !== null ? { ...joined, baseUnread: under.baseUnread ?? nameOfBase(base) ?? '' } : joined;
};

/**
 * The settings key a value is rooted at, read where it stands first and then
 * followed back, with what the code falls back to where it writes one.
 */
const rootOf = (expression: TsNode): Root | null => {
  const direct = readConfig(expression);
  if (direct !== null && direct.dynamic !== true) {
    return {
      key: direct.key,
      ...(typeof direct.defaultValue === 'string' && direct.defaultValue !== ''
        ? { otherwise: direct.defaultValue, otherwiseFile: expression.getSourceFile().getFilePath() }
        : {}),
    };
  }
  return rootConfigAddress(expression);
};

/**
 * `process.env.X + '/loans'`: an address rooted at a setting, joined with
 * `+` rather than written as a template (P54). Only a setting followed by text
 * that is read is an address; anything else is not read as one.
 */
const fromConcatenation = (argument: TsNode): UrlInfo => {
  if (!Node.isBinaryExpression(argument) || argument.getOperatorToken().getText() !== '+') return EMPTY;
  // `` `${process.env.CATALOG_URL}/search?` + params.toString() `` (P262): what
  // is added after a `?` is the query, and the address the text before it.
  if (!evaluateExpression(argument.getRight()).resolved) {
    const before = analyzeUrl(argument.getLeft());
    if (before.url !== null && before.path !== null && before.url.includes('?')) return { ...before, url: `${before.url}${HOLE}` };
  }
  const root = rootOf(argument.getLeft());
  const rest = evaluateExpression(argument.getRight());
  if (root === null) return fromWrittenConcatenation(argument);
  if (!rest.resolved || typeof rest.value !== 'string') return EMPTY;
  return {
    url: `\${${root.key}}${rest.value}`,
    path: routePathOf(rest.value),
    baseUrlEnv: root.key,
    host: null,
    ...extrasOf(root),
  };
};

/** The pieces of `a + b + c`, left to right. */
const piecesOf = (node: TsNode): TsNode[] =>
  Node.isBinaryExpression(node) && node.getOperatorToken().getText() === '+'
    ? [...piecesOf(node.getLeft()), ...piecesOf(node.getRight())]
    : [node];

/**
 * `'https://catalog/items/' + id`: an address written out and joined with `+`
 * to a value read at run time (P91). Read as the same address written as a
 * template would be - text that is read, and a hole where it is not - so long
 * as it opens with text that is read.
 */
const fromWrittenConcatenation = (argument: TsNode): UrlInfo => {
  const [first, ...more] = piecesOf(argument);
  const textOf = (piece: TsNode | undefined): string | undefined => {
    const value = piece === undefined ? undefined : evaluateExpression(piece);
    return value?.resolved === true && typeof value.value === 'string' ? value.value : undefined;
  };
  const opening = textOf(first);
  // `url + '/predict'`: what is asked is written, and only the base is not (R245).
  const isBaseUnread = first !== undefined && !evaluateExpression(first).resolved && textOf(more[0])?.startsWith('/') === true && rootOf(first) === null;
  if (!isBaseUnread && (opening === undefined || opening === '')) return EMPTY;
  let rest = opening ?? UNREAD_SPAN;
  let written = opening ?? HOLE;
  more.forEach((piece, index) => {
    const value = evaluateExpression(piece);
    if (value.resolved && (typeof value.value === 'string' || typeof value.value === 'number')) {
      rest += String(value.value);
      written += String(value.value);
      return;
    }
    const next = more[index + 1];
    const after = next === undefined ? undefined : evaluateExpression(next);
    const text = after?.resolved === true && typeof after.value === 'string' ? after.value : '';
    rest = whileInHost(rest);
    rest += holeAfterHost(rest, text, piece) ?? holeIn(rest, text, index === more.length - 1);
    written += HOLE;
  });
  return fromAbsoluteShown(rest, written) ?? { ...hostless(written, rest), ...(isBaseUnread ? { baseUnread: nameOfBase(first) ?? '' } : {}) };
};

/** `scheme://host` at the start of an address, and the host inside it. */
const ORIGIN = /^([a-z][a-z0-9+.-]*:\/\/([^/?#]+))/i;

/** `scheme://` and whatever of the host is written before a value, nothing after it. */
const HOST_OPEN = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)$/i;

/**
 * What is read of an address so far, without its user name and password while
 * more of its host may follow. After that nothing of them is left to find, and
 * an address of a hundred parts is not read again for each.
 */
const whileInHost = (rest: string): string => (/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*$/i.test(rest) ? (addressWithoutCredentials(rest) ?? rest) : rest);

/**
 * The text a caller hands, as it fills a hole in a host (P318): a number it
 * hands, text with no setting behind it, or a constant a class keeps,
 * `Ports.stock`, read as a span written in place is.
 */
const handedText = (info: UrlInfo, argument: TsNode | undefined): string | null => {
  // A number, written or kept by a class, `Ports.stock` (P324).
  const number = argument === undefined ? null : writtenNumber(argument);
  if (number !== null) return number;
  if (info.url !== null) return info.baseUrlEnv === null ? info.url : null;
  return argument === undefined ? null : writtenSpan(argument, false);
};

/**
 * A caller's value as it fills the hole, which is the text it is and not a
 * path: reading `'desk-bot'` as a path starts it with a separator, and
 * `bot${token}` filled with it read `/bot/desk-bot`, a route the request never
 * reaches. Only a value with no root of its own; one rooted at a setting is
 * an address, and a separator follows the root.
 */
const asWritten = (info: UrlInfo, path: string): string =>
  info.baseUrlEnv === null && info.url !== null && !info.url.startsWith('/') && path.startsWith('/')
    ? path.slice(1)
    : path;

/**
 * Puts an address back together from its two halves.
 *
 * The request knew the fixed half and a caller knew the part it fills in;
 * neither knew the whole address, and the request is only useful once they are
 * joined. What the fixed half states - a settings key it is rooted at, or a
 * host written outright - belongs to the request, and the caller only fills the
 * hole (R161). Reading the host as the first segment of a path is how
 * `https://host/items/${id}` used to become `/https:/host/items/…`.
 *
 * A caller whose value is not read leaves a hole that fills one segment a route
 * parameter, as the request read where it is written would have: following the
 * request out to its caller says who made it, and must not cost the address the
 * request itself states (R175).
 */
export const composeAddress = (info: UrlInfo, address?: SplitAddress, argument?: TsNode): UrlInfo => {
  if (address === undefined) return info;
  if (info.host !== null) return info;
  // The caller fills the user name or the password, `http://user:${password}@orders`:
  // neither is the address's, so what it hands is not looked at (R247).
  if (HOST_OPEN.test(address.before) && /^[^/?#]*@/.test(address.after)) {
    return fromAbsolute(`${address.before}${UNREAD_SPAN}${address.after}`) ?? EMPTY;
  }
  const split = { ...address, before: withoutCredentials(address.before) };
  // The caller fills part of the host (P318): a port's place,
  // `http://localhost:${port}/health`, with a number or digits; the opening
  // or the middle of the name, `https://${tenant}.shop.example/orders`; or,
  // straight after a whole host, the host's port or the rest of its name,
  // `:3000`, `.example` (P312) - a path there opens the path, below. One
  // request per caller, at its host; a caller handing nothing that fits says
  // nothing of the host, and the request stays where it is written.
  const opening = HOST_OPEN.exec(split.before);
  if (opening !== null) {
    const [, scheme = '', written = ''] = opening;
    const hostAfter = /^[^/?#]*/.exec(split.after)?.[0] ?? '';
    const whole = written !== '' && !/[:.-]$/.test(written) && hostAfter === '';
    const text = handedText(info, argument);
    // Digits straight after the whole host, no colon (P324): the address as
    // it spells it, `localhost4600`, which is no port and is said.
    const glued = whole && text !== null && /^\d+$/.test(text);
    const fits =
      text !== null &&
      (glued || (whole ? /^(:\d+|[.-][a-z0-9.-]*)$/i.test(text) : written.endsWith(':') ? /^\d+$/.test(text) : /^[a-z0-9.-]+$/i.test(text)));
    if (fits) {
      return {
        url: `${scheme}${written}${text}${split.after}`,
        path: routePathOf(split.after.slice(hostAfter.length)),
        baseUrlEnv: null,
        host: `${written}${text}${hostAfter}`.toLowerCase(),
        ...(glued ? { portWithoutColon: { number: text, host: written.toLowerCase() } } : {}),
      };
    }
    if (!whole) return EMPTY;
  }
  const origin = ORIGIN.exec(split.before);
  const stated = origin?.[1] ?? '';
  const before = split.before.slice(stated.length);
  const unread = info.url === null && holeIn(before, split.after, true) === PARAM_PLACEHOLDER;
  const filled = info.path === null ? (unread ? PARAM_PLACEHOLDER : null) : asWritten(info, info.path);
  const path = filled === null ? null : routePathOf(before + filled + split.after);
  if (origin !== null) {
    return {
      url: path === null ? info.url : `${stated}${path}`,
      path,
      baseUrlEnv: null,
      host: (origin[2] ?? '').toLowerCase(),
    };
  }
  const env = split.baseUrlEnv ?? info.baseUrlEnv;
  const extras =
    split.baseUrlEnv === null
      ? extrasOf({ otherwise: info.baseUrlDefault, otherwiseFile: info.baseUrlDefaultFile, also: info.baseUrlAlso, either: info.baseUrlEither, alsoTiers: info.baseUrlAlsoTiers })
      : extrasOf(split);
  return {
    url: path === null ? info.url : `${env === null ? '' : `\${${env}}`}${path}`,
    path,
    baseUrlEnv: env,
    host: null,
    ...extras,
  };
};

/**
 * The route text a path states: what is left once every hole, read as a
 * parameter or not read at all, is taken out. `/bot${…}/:param` states `bot`;
 * `/${…}` states nothing, however it is drawn.
 */
const statedRouteText = (path: string | null): number =>
  path === null
    ? 0
    : path
        .split(UNREAD_SPAN)
        .join('')
        .split('/')
        .filter((segment) => segment !== PARAM_PLACEHOLDER)
        .join('').length;

/**
 * How sure an address is, for weighing a caller's reading against the
 * request's own: first how much of the route it states, then whether it says
 * where it goes - a host, or the setting it is rooted at. Only the order means
 * anything.
 *
 * A caller whose value is not read reads no path, and so states less than
 * `https://host/bot${token}/…` does: that request stays the helper's, static.
 * Against `${this.baseUrl}${path}`, which states no route text at all, the
 * caller loses nothing, and it is where the address is decided and where an
 * annotation completes it.
 */
export const surenessOf = (info: UrlInfo): number =>
  statedRouteText(info.path) * 2 + (info.host === null && info.baseUrlEnv === null ? 0 : 1);
