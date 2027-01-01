/**
 * The address a request goes to, put together as each library does it (P439),
 * and written as the TypeScript reader writes it: the variable it is rooted
 * at, a host it names, and a path with a hole for each value nobody read.
 *
 * A hole is a parameter of a route only where it fills a whole segment
 * (`holeIn` of the core). One anywhere else may be any number of segments, so
 * the path then matches nothing.
 */
import { addressOnly, addressWithoutCredentials, holeIn, normalizePath, UNREAD_SPAN, withoutDotSegments, type BasePathDropped } from '@flowatlas/core';
import { joinedByRule, joinedParts, partsOf, type Asked, type Library, type Part, type Thing } from './settings.js';

export interface Address {
  /** As written, each hole `${…}` and each variable `${NAME}`. */
  readonly url: string | null;
  /** `null` where it was not read; empty where all of it is what a variable holds. */
  readonly path: string | null;
  readonly baseUrlEnv: string | null;
  readonly baseUrlDefault?: string;
  readonly baseUrlAlso?: readonly string[];
  /** What of the variable's own path the request's takes the place of (R248). */
  readonly basePathDropped?: BasePathDropped;
  /** The path that was read behind a base that was not, `path` then being `null` (R245). */
  readonly under?: string;
  readonly host: string | null;
  /** Why it was not read, for the row. */
  readonly why?: string;
  /** What a caller of the function would have to say for more of it to be read. */
  readonly asked: readonly Asked[];
  /** Who says the last segment, where a hole is all of it: one caller may hand over more than a segment. */
  readonly end?: Asked;
  /** A path was joined to a variable as if it held a host alone, or in a way its library does not state. */
  readonly isAssumed: boolean;
}

const ABSOLUTE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i;
const HOLE = '${…}';

/**
 * What a client asks for. `httpx` puts the path behind the base's own path,
 * whether it begins with `/` or not; `aiohttp` joins by RFC 3986; `requests`
 * has no base. An address of its own is asked for as it is by all of them.
 */
export const joinedBy = (library: Library, base: Thing, url: Thing): Thing => {
  const own = joinedParts(partsOf(url));
  const [first] = own;
  if (base.is === 'none' || first?.is === 'hole' || library === 'requests' || (first?.is === 'text' && ABSOLUTE.test(first.text))) return url;
  if (first?.is === 'setting') {
    // `f"{API_PREFIX}/orders"` behind a base: a path as well as an address of its own.
    if (base.is !== 'value' || ABSOLUTE.test(first.default ?? '')) return url;
    if (!isPrefix(first)) return { is: 'unread', why: `it begins with ${first.key}, which may be an address of its own or a path behind the base of the client, and nothing here says which` };
    return joinedBy(library, base, { is: 'value', parts: joinedParts([{ is: 'text', text: first.default ?? '' }, ...own.slice(1)]) });
  }
  if (library === 'aiohttp') return joinedByRule(base, url);
  const under = [...joinedParts(partsOf(base))];
  const last = under.at(-1);
  if (last?.is === 'text') under[under.length - 1] = { is: 'text', text: last.text.replace(/\/+$/, '') };
  if (first === undefined) return base;
  const text = first.text.startsWith('?') ? first.text : `/${first.text.replace(/^\/+/, '')}`;
  return { is: 'value', parts: joinedParts([...under, { is: 'text', text }, ...own.slice(1)]) };
};

/** A setting whose default is a path, `API_PREFIX = "/api/v1"`: taken for that, as the routes of a service are, and marked. */
const isPrefix = (part: Part | undefined): boolean => part?.is === 'setting' && part.default !== undefined && /^(?:$|\/(?!\/))/.test(part.default);

/** Whether a path is behind the base of a client by what a setting has for a default. */
export const isPrefixAssumed = (base: Thing, url: Thing): boolean => base.is === 'value' && isPrefix(joinedParts(partsOf(url))[0]);

/**
 * Whether a request rests on how `httpx2` joins a path to a base that has a
 * path of its own. No page of its documentation says it; it is taken to do as
 * `httpx`, of which it is the continuation, and the join is marked for it.
 */
export const isJoinUnstated = (library: Library, base: Thing, url: Thing): boolean => {
  const [asked] = joinedParts(partsOf(url));
  if (library !== 'httpx2' || base.is !== 'value' || asked?.is !== 'text' || ABSOLUTE.test(asked.text)) return false;
  const [root, ...rest] = joinedParts(partsOf(base));
  const known = root?.is === 'text' ? root.text : root?.is === 'setting' ? root.default : undefined;
  return rest.some((each) => each.is !== 'text' || each.text !== '/') || (known !== undefined && !['', '/'].includes(known.replace(ABSOLUTE, '')));
};

const shown = (parts: readonly Part[]): string => parts.map((each) => (each.is === 'text' ? each.text : each.is === 'setting' ? `\${${each.key}}` : HOLE)).join('');

/** The path of a route: each hole filled or not, the query and the fragment left off. */
const pathOf = (parts: readonly Part[], isRooted: boolean): Pick<Address, 'asked' | 'end'> & { readonly path: string } => {
  let text = '';
  let end: Asked | undefined;
  const asked: Asked[] = [];
  for (const [i, each] of parts.entries()) {
    if (each.is === 'text') {
      text += each.text;
    } else {
      const next = parts[i + 1];
      const after = next?.is === 'text' ? next.text : '';
      const hole = each.is === 'hole' && each.isChoice !== true ? holeIn(text, after, i === parts.length - 1) : UNREAD_SPAN;
      if (hole === UNREAD_SPAN && !/[?#]/.test(text) && each.is === 'hole' && each.asked !== undefined) asked.push(each.asked);
      if (hole !== UNREAD_SPAN && each.is === 'hole' && !/[?#]/.test(text) && /^(?:$|[?#])/.test(after)) end = each.asked;
      text += hole;
    }
    if (/[?#]/.test(text)) break;
  }
  return { path: normalizePath(withoutDotSegments(text.split(/[?#]/)[0] ?? '', isRooted)), asked, ...(end === undefined ? {} : { end }) };
};

/** Stands for a part that is no text where the core looks through an address, with a character that says which. */
const PART = '\u0000';
const FIRST_PART = 0xe000;
const MAX_PARTS = 6400;
const PARTS = /(\u0000[\ue000-\uf8ff])/;

/**
 * An address without the name and the password in front of its host, and with
 * no value of its query that is named as a secret; `undefined` where it is not
 * known where the password ends. The core says all of it, for every reader
 * (R247, R249).
 */
const withoutSecrets = (parts: readonly Part[]): readonly Part[] | undefined => {
  if (parts.length > MAX_PARTS) return undefined;
  const flat = parts.map((each, i) => (each.is === 'text' ? each.text.replace(/[\u0000\ue000-\uf8ff]/g, ' ') : `${PART}${String.fromCharCode(FIRST_PART + i)}`)).join('');
  // `user:password@orders:3000/orders`, which only a scheme would say to be an address.
  const isBare = /^[^/?#]*:(?!\/\/)/.test(flat) && flat.includes('@');
  const clean = addressWithoutCredentials(isBare ? `//${flat}` : flat);
  if (clean === undefined) return undefined;
  return joinedParts(
    (isBare ? clean.slice(2) : clean).split(PARTS).flatMap((piece): Part[] => {
      const part = PARTS.test(piece) ? parts[piece.charCodeAt(1) - FIRST_PART] : undefined;
      if (part !== undefined) return [part];
      return piece === '' ? [] : [{ is: 'text', text: piece }];
    }),
  );
};

const askedIn = (parts: readonly Part[]): readonly Asked[] => parts.flatMap((each) => (each.is === 'hole' && each.asked !== undefined ? [each.asked] : []));

/** An address as a node says it. */
export const addressOf = (thing: Thing): Address => {
  const parts = withoutSecrets(joinedParts(partsOf(thing)));
  if (parts === undefined) return { url: null, path: null, baseUrlEnv: null, host: null, why: 'it may have a password in it, and where that ends is not known', asked: [], isAssumed: false };
  const [first, ...rest] = parts;
  const url = parts.every(({ is }) => is === 'hole') ? null : shown(parts);
  const lost = (why: string, asked: readonly Asked[] = askedIn(parts)): Address => ({ url, path: null, baseUrlEnv: null, host: null, why, asked, isAssumed: false });
  if (first === undefined) return lost('it is empty');
  if (first.is === 'hole') {
    const [next] = rest;
    const under = next?.is === 'text' && next.text.startsWith('/') ? pathOf(rest, false).path : undefined;
    const why = first.why ?? (rest.length === 0 ? 'it is worked out as the program runs' : 'what it begins with is worked out as the program runs');
    return { ...lost(why, askedIn([first])), ...(under === undefined || under === '/' ? {} : { under }) };
  }
  if (first.is === 'setting') {
    const [next] = rest;
    // `${HOST}:8000`: a part of a host, which is no address by itself.
    if (next?.is === 'text' ? !/^[/?#\w]/.test(next.text) : next?.is === 'setting') return lost(`its host is put together of ${first.key} and more, which this does not join`);
    const read = rest.length === 0 ? { path: '', asked: [] } : pathOf(rest, first.dropped === 'all');
    const base = first.default === undefined ? undefined : addressOnly(first.default);
    return {
      url,
      ...read,
      baseUrlEnv: first.key,
      ...(base === undefined ? {} : { baseUrlDefault: base }),
      ...(first.also === undefined ? {} : { baseUrlAlso: first.also }),
      ...(first.dropped === undefined ? {} : { basePathDropped: first.dropped }),
      host: null,
      isAssumed: first.dropped === 'last',
    };
  }
  const [origin, , host = ''] = ABSOLUTE.exec(first.text) ?? [];
  if (origin === undefined) return lost('it is a path alone, and what it is asked of has no address that was read', []);
  const isCut = origin.length === first.text.length && rest.length > 0;
  if (isCut || host === '') {
    const keys = rest.flatMap((each) => (each.is === 'setting' ? [each.key] : []));
    return lost(keys.length === 0 ? 'its host is put together of parts that were not read' : `its host is put together of ${keys.join(' and ')}, which this does not join`);
  }
  return { url, ...pathOf([{ is: 'text', text: first.text.slice(origin.length) }, ...rest], true), baseUrlEnv: null, host: host.toLowerCase(), isAssumed: false };
};
