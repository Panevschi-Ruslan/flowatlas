import { normalizePath, PARAM_PLACEHOLDER, UNREAD_SPAN } from './ids.js';

/**
 * How a path is joined to a base by RFC 3986, which `new URL(path, base)`,
 * `urljoin` and `aiohttp` do (R248): a path from the root replaces the path of
 * the base, any other replaces what comes after the last slash of it, and an
 * address of its own replaces all of it.
 *
 * Where the base is a setting its path is not known here, so the request says
 * which part of it is dropped and the linker, which knows the value, drops it.
 */

/** What of the path in a setting's value a request's own path takes the place of: all of it, or its last segment. */
export type BasePathDropped = 'all' | 'last';

/** Where a request says so (R248). A request without it goes behind the whole of the base, as it always did. */
export const BASE_PATH_DROPPED_META = 'basePathDropped';

/**
 * The name of what stands where a request's base should, as the code writes
 * it - `url`, `this.baseUrl` - where nothing says what it holds (R245): what a
 * row shows, and what `services[].baseUrlAt` names.
 */
export const BASE_UNREAD_META = 'baseUnread';

/**
 * Where a row about such a request names it, by the id of its node (R245): two
 * requests on one line have a row each, and the place alone does not say which
 * is whose.
 */
export const ROW_REQUEST_META = 'request';

export const basePathDroppedOf = (node: { readonly meta?: Record<string, unknown> | undefined }): BasePathDropped | undefined => {
  const said = node.meta?.[BASE_PATH_DROPPED_META];
  return said === 'all' || said === 'last' ? said : undefined;
};

/** What stays in front of a request's path of the path a base has: `/api/v1` is `/api` where the last segment is dropped, and nothing where all of it is. */
export const keptOfBase = (basePath: string | undefined, dropped: BasePathDropped | undefined): string | undefined => {
  if (basePath === undefined || dropped === undefined) return basePath;
  const kept = dropped === 'all' ? '' : basePath.slice(0, basePath.lastIndexOf('/'));
  return kept === '' ? undefined : kept;
};

const segmentsOf = (path: string): string[] => path.split('/').filter((segment) => segment !== '');

/** The path of a request whose base nobody read, `/predict` of `/${…}/predict`, where all of it but the base is read and says something (R245). */
export const pathUnderUnread = (path: unknown): string | undefined => {
  if (typeof path !== 'string') return undefined;
  const [first, ...rest] = segmentsOf(path);
  if (first !== UNREAD_SPAN || rest.some((segment) => segment.includes(UNREAD_SPAN))) return undefined;
  return rest.some((segment) => segment !== PARAM_PLACEHOLDER && segment !== '*') ? `/${rest.join('/')}` : undefined;
};

/**
 * `/a/../b` as `/b` (RFC 3986, 5.2.4), which every client sends. One that goes
 * above what a setting holds (`isRooted` false) is not read, nor one that takes
 * back a part nobody read.
 */
export const withoutDotSegments = (path: string, isRooted: boolean): string => {
  const segments = segmentsOf(path);
  if (!segments.some((segment) => segment === '.' || segment === '..')) return path;
  const kept: string[] = [];
  for (const each of segments) {
    if (each === '.') continue;
    if (each !== '..') kept.push(each);
    else {
      const last = kept.pop();
      if (last === undefined ? !isRooted : last.includes(UNREAD_SPAN)) return `/${UNREAD_SPAN}`;
    }
  }
  return `/${kept.join('/')}`;
};

/** The parts of an address the join looks at, as every TypeScript reader records them. */
export interface JoinedAddress {
  /** As written, a setting as `${KEY}` and a hole as `${…}`. */
  readonly url: string | null;
  readonly path: string | null;
  readonly baseUrlEnv: string | null;
  readonly host: string | null;
  readonly basePathDropped?: BasePathDropped;
}

const ORIGIN = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const beforeQuery = (text: string): string => text.split(/[?#]/)[0] ?? '';

/** Whether what an address begins with was read by nobody. */
const isUnread = ({ url, host, baseUrlEnv }: JoinedAddress): boolean => url === null || (host === null && baseUrlEnv === null && url.startsWith(UNREAD_SPAN));

/**
 * `new URL(written, base)`: the base with the path it ends up with, or nothing
 * where what is asked for is not known, or the base is no address. What a base
 * says beside its address - a fallback, the settings read after it - stays.
 */
export const joinedByRule = <Address extends JoinedAddress>(base: Address, written: Address): Address | undefined => {
  if (written.host !== null || written.baseUrlEnv !== null) return written;
  const { url: asked, path: askedPath } = written;
  if (asked === null || askedPath === null || /^\/{2}/.test(asked) || asked.startsWith(UNREAD_SPAN)) return undefined;
  // `v1:run` is an address of its own, of the scheme `v1`, and no path of the base.
  if (SCHEME.test(asked.replaceAll(UNREAD_SPAN, '0'))) return undefined;
  const isFromRoot = asked.startsWith('/');
  const query = asked.slice(beforeQuery(asked).length);
  const isQueryAlone = query.length === asked.length;
  const shown = (path: string): string => `${path.replaceAll(PARAM_PLACEHOLDER, UNREAD_SPAN)}${query}`;

  // A base nobody read: what is asked of it is still known (R245).
  if (isUnread(base)) {
    if (isQueryAlone) return undefined;
    const path = withoutDotSegments(askedPath, isFromRoot);
    return { ...base, url: `${UNREAD_SPAN}${shown(path)}`, path: normalizePath(`${UNREAD_SPAN}${path}`), baseUrlEnv: null, host: null };
  }

  const url = base.url ?? '';
  const isSetting = base.baseUrlEnv !== null;
  const root = isSetting ? `\${${base.baseUrlEnv}}` : ORIGIN.exec(url)?.[0];
  if (root === undefined || !url.startsWith(root)) return undefined;
  const behind = beforeQuery(url.slice(root.length));
  // `${HOST}:8000`: a part of the host, which is no address by itself.
  if (behind !== '' && !behind.startsWith('/')) return undefined;
  if (isQueryAlone) return { ...base, url: `${root}${behind}${query}` };

  if (isFromRoot) {
    const path = withoutDotSegments(askedPath, true);
    return { ...base, url: `${root}${shown(path)}`, path, ...(isSetting ? { basePathDropped: 'all' as const } : {}) };
  }
  const front = segmentsOf(base.path ?? '');
  if (behind !== '' && !behind.endsWith('/')) {
    // A last part nobody read may hold a slash of its own, and what of it stays is not known.
    const isKnown = front.at(-1)?.includes(UNREAD_SPAN) !== true;
    front.pop();
    if (!isKnown) front.push(UNREAD_SPAN);
  }
  const mayGoAbove = !isSetting || base.basePathDropped === 'all';
  const path = withoutDotSegments(`/${[...front, ...segmentsOf(askedPath)].join('/')}`, mayGoAbove);
  const isLastDropped = isSetting && behind === '' && base.basePathDropped === undefined;
  return { ...base, url: `${root}${shown(path)}`, path, ...(isLastDropped ? { basePathDropped: 'last' as const } : {}) };
};
