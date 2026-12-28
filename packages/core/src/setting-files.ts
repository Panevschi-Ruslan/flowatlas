import type { Unresolved } from './model/graph.js';
import type { ProxyRule } from './proxy-rule.js';

/**
 * Values a repository's own files give its settings (P77).
 *
 * Code very often reads where it sends from a setting - `${ORDERS_URL}/orders` -
 * and a project that never listed `ORDERS_URL` under `services[].baseUrlEnv`
 * still says, somewhere it commits, what the setting is: an example environment
 * file, the environment a container is started with, the variables a deployment
 * declares. Only the host of such a value matters to the graph, so this is the
 * shape a value is kept in, and the rules that decide what may be kept at all.
 *
 * What is kept is an address and nothing else. A value is kept only when it is
 * shaped like one - a URL, or a resource name of the `arn:` form - and of a URL
 * only the scheme, the host and the path survive: credentials, a query and a
 * fragment are where secrets live, and they are dropped before anything is
 * stored. A setting whose name says it is a secret is never kept, whatever its
 * value looks like, and neither is a value with a token-like path segment. The
 * readers that find the files are the ones that know which files may be read
 * for values at all; this file names no format.
 */

/** One value a file gives a setting, cut down to an address. */
export interface SettingValue {
  /** The address: `scheme://host[:port][/path]`, or an `arn:` name. */
  readonly value: string;
  /**
   * Where it is written: repository-relative, or relative to the configuration
   * for a file kept beside it, POSIX.
   */
  readonly file: string;
  /** The environment the file is for, when its name says so: `development` for `.env.development`. */
  readonly environment?: string;
  /** What inside the file the value is given to, when the file configures several things. */
  readonly within?: string;
}

/** A host a service is reached at, as some file names it: a container's name, `localhost:3001`. */
export interface HostAlias {
  /** Lower case, with the port where one is part of it. */
  readonly host: string;
  readonly file: string;
  /**
   * Where the host is one side of a container's port mapping (P254):
   * `localhost:3001` is the `published` side of `3001:3000`, `orders:3000`
   * the `container` side, which the container's network reaches it at. A
   * name a cluster's network routes to the containers behind it (P257) is the
   * `routed` side: `orders:80` reaches port 3000 of the containers, and
   * `published` is then the port of the name, not of this machine.
   */
  readonly mapped?: { readonly published: number; readonly container: number; readonly side: 'published' | 'container' | 'routed' };
  /**
   * The host is a port an example environment file gives (`PORT=` in
   * `.env.example`, a template): a value offered to whoever runs the service,
   * not one a run is given, so it places the service only as a guess (P309).
   */
  readonly example?: true;
  /**
   * The host is a port an environment file of the service gives on this
   * machine (`PORT=` in `.env.development`), no example: a run has the value
   * only where something loads the file (P331). The linker places the
   * service there firmly where the code is read loading the file, and offers
   * it as a guess, as an example's is, where nothing is.
   */
  readonly environmentFile?: true;
}

/** A port a container publishes on the machine running it, and the port inside it that it reaches (P254). */
export interface PublishedPort {
  /** On the machine: `3001` of `3001:3000`. */
  readonly published: number;
  /** Inside the container: `3000` of `3001:3000`. */
  readonly container: number;
  readonly file: string;
  readonly line: number;
}

/**
 * A container a service is run in, as a compose file or a `docker run` in a
 * script starts it (P254): the names its network reaches it by, the ports it
 * publishes, and the ports its environment gives a setting.
 */
export interface ContainerRun {
  /** The compose service's key, or the name `--name` gives it, or the image's. */
  readonly name: string;
  /** Every name the container's network reaches it by, lower case. */
  readonly names: readonly string[];
  readonly file: string;
  readonly ports: readonly PublishedPort[];
  /**
   * The port each setting is given in the container's environment: `PORT:
   * 3000`. What the image's Dockerfile sets (`ENV`), under what each
   * environment file the container is started with sets, a later file over
   * an earlier, under what is written for the container itself (P325).
   */
  readonly environment: Readonly<Record<string, number>>;
  /**
   * The file each setting of `environment` is from, where that is not
   * `file`: an environment file the container is started with, or its
   * image's Dockerfile (P325).
   */
  readonly environmentFiles?: Readonly<Record<string, string>>;
  /**
   * How the published port reaches the container, where it is not a
   * container's own mapping (P260): a port this machine forwards to a
   * cluster's object (`forwarded`), or the port every node of a cluster
   * opens for a service object (`node-port`).
   */
  readonly via?: 'forwarded' | 'node-port';
  /** Where the environment is written, where that is not `file`: the manifest of the pods a port is forwarded to (P260). */
  readonly environmentFrom?: string;
  /** The image the container runs, where its Dockerfile is not read (P331). */
  readonly imageUnread?: ImageUnread;
  /**
   * The settings a `Secret` gives the container (P337), by name only: a
   * secret's value is never read, so where one gives the setting the code
   * reads its port from, where it listens there is not known.
   */
  readonly environmentSecret?: readonly string[];
  /** Where each setting of `environmentSecret` is from: the Secret and its key (P343). */
  readonly environmentSecretFrom?: Readonly<Record<string, SecretSource>>;
}

/**
 * Where a setting a `Secret` gives a container is from (P343): the Secret's
 * name and the key whose value the setting is, and the file that writes the
 * Secret where the manifests read hold it - so a row can say where to look,
 * the value itself never being read.
 */
export interface SecretSource {
  /** The Secret's name: `ledger-secrets`. */
  readonly secret: string;
  /** Its key the setting takes: `ADMIN_PORT`, or `port` of a `secretKeyRef`. */
  readonly key: string;
  /** The manifest that writes the Secret, where one read does. */
  readonly file?: string;
}

/**
 * An image a container runs whose environment is not read (P331): pulled
 * from a registry (`image:` with no `build:`), built by no command the
 * project holds, or built from a Dockerfile that is not in the project. Its
 * `ENV` may give the setting the code reads its port from, so where the
 * environment read does not, the port there is said to be open, never
 * fetched.
 */
export interface ImageUnread {
  /** The image as written: `registry.example.test/shop/orders:1.4`. */
  readonly image: string;
  /** Why it is not read, as a row says it: `nothing in the project builds it, and an image is never fetched`. */
  readonly why: string;
}

/**
 * A way in from outside a cluster's network to a service's containers
 * (P260): a request to a public host whose path a rule matches is sent to a
 * name the cluster routes (`rule.target`, `http://orders:80`) at the path the
 * rule rewrites it to.
 */
export interface IngressRoute {
  /** The public host, lower case; `*.shop.example.test` for any one label under it. */
  readonly host: string;
  readonly rule: ProxyRule;
  /** The object the rule is written in, `ingress/shop` or `http-route/shop`. */
  readonly object: string;
}

/** A port a name on a cluster's network routes to a port of the containers behind it (P257): `80` to `3000`. */
export interface RoutedPort {
  /** The port the name is reached at: `80` of `orders:80`. */
  readonly port: number;
  /** The containers' port it reaches, a named one resolved to its number where the workload names it. */
  readonly target: number;
  readonly file: string;
  readonly line: number;
}

/**
 * A name a cluster's network reaches a service's containers by (P257): a
 * service object of a manifest that selects the service's workload, with
 * every spelling of the name its network resolves (`orders`,
 * `orders.shop`, `orders.shop.svc.cluster.local`), the ports it routes, and
 * the ports the workload's container environment gives a setting.
 */
export interface RoutedName {
  readonly name: string;
  /** Every spelling of the name, lower case. */
  readonly names: readonly string[];
  readonly file: string;
  readonly ports: readonly RoutedPort[];
  /** The port each setting is given in the environment of the containers behind it: `PORT: 3000`. */
  readonly environment: Readonly<Record<string, number>>;
  /** Where that environment is written, where it is not `file`: a workload's manifest, or the patch that gave it (P260). */
  readonly environmentFrom?: string;
  /**
   * The file each setting of `environment` is from, where that is not
   * `environmentFrom`: the Dockerfile of the image the containers run, built
   * by the project, under the manifest's own environment (P331).
   */
  readonly environmentFiles?: Readonly<Record<string, string>>;
  /** The image the containers run, where its Dockerfile is not read (P331). */
  readonly imageUnread?: ImageUnread;
  /** The settings a `Secret` gives the containers, by name only (P337). */
  readonly environmentSecret?: readonly string[];
  /** Where each setting of `environmentSecret` is from: the Secret and its key (P343). */
  readonly environmentSecretFrom?: Readonly<Record<string, SecretSource>>;
}

/** A port one of a service's own files gives a setting, on the machine a developer runs it on (P254). */
export interface PortValue {
  readonly port: number;
  readonly file: string;
  readonly environment?: string;
  /** The file is an example or a template, which offers the value rather than giving it (P309). */
  readonly example?: true;
  /**
   * The value is the environment a command of the project starts the server
   * with (P337) - `export PORT=4000` earlier in the script that then runs
   * `npm start`, or `PORT=4000 node dist/main.js` - so a run started that way
   * listens there: firm, as a file the code loads is, and `file` is where the
   * command is written.
   */
  readonly started?: true;
}

/** Everything a service's own files say about its settings. */
export interface RepoSettings {
  /** Values, by setting name, in the order the files are read. */
  readonly values: Readonly<Record<string, readonly SettingValue[]>>;
  /**
   * Settings a file names and whose values are never read - `.env`,
   * `.env.local`, a production file - by setting name, the files that name it.
   */
  readonly namedOnly: Readonly<Record<string, readonly string[]>>;
  /** The hosts this service is reached at, as the files name them. */
  readonly hosts: readonly HostAlias[];
  /**
   * The other workers this service reaches through a binding its deployment
   * declares (P91): `env.CATALOG.fetch(...)` is a request to whichever worker
   * `CATALOG` is bound to. Absent when the files declare none.
   */
  readonly bindings?: readonly ServiceBinding[];
  /** The names this service is deployed under, as its own deployment files write them (P91). */
  readonly deployedAs?: readonly string[];
  /** The containers the service is run in (P254). Absent when no file starts one. */
  readonly containers?: readonly ContainerRun[];
  /** The names a cluster's network routes to the service's containers (P257). Absent when no manifest does. */
  readonly routes?: readonly RoutedName[];
  /** The ways in from outside a cluster that reach the service (P260). Absent when no manifest writes one. */
  readonly ingress?: readonly IngressRoute[];
  /**
   * What the service's files, or the project's files about it, write in a
   * way the readers do not follow (P260): a template whose conditions nothing
   * decides, overlays nothing chooses among. Absent when there is nothing.
   */
  readonly rows?: readonly Unresolved[];
  /**
   * The ports the service's own example environment files give a setting, by
   * setting name (P254): what fills a port its code reads from the setting
   * alone. A secret-named setting is never kept. Absent when none does.
   */
  readonly ports?: Readonly<Record<string, readonly PortValue[]>>;
}

/** A binding a deployment declares to another deployed service, by the name the code reads it under. */
export interface ServiceBinding {
  /** The name the code reaches it by: `env.CATALOG`. */
  readonly binding: string;
  /** The name the other service is deployed under. */
  readonly service: string;
  /** The named entry point of the other service, where one is chosen. */
  readonly entrypoint?: string;
  readonly file: string;
  /** The environment the binding is declared for, when the file declares several. */
  readonly environment?: string;
}

/**
 * The names of the settings one service's deployment files set, or name for
 * a deployment to set (P388), never their values: what the code's reads of
 * settings are held against. Kept beside the graph, not in it.
 */
export interface SettingNames {
  /** Each name, with the files that set or name it. */
  readonly names: Readonly<Record<string, readonly string[]>>;
  /** Every deployment file read for them; none means nothing can be said of a key set nowhere. */
  readonly files: readonly string[];
  /** Files that look like deployment files and could not be parsed. */
  readonly unread?: readonly string[];
  /** Config maps or secrets a manifest takes every setting of (`envFrom`) that no file read writes: their names are not known. */
  readonly from?: readonly string[];
  /** A source file whose configuration module validates the settings with a schema, which may give a key a default. */
  readonly schema?: string;
  /**
   * Sources of settings named and not in the checkout (P401): an `env_file`
   * a compose file names, or an environment file the code loads, that is not
   * there (and no example of it is), each with who names it.
   */
  readonly missing?: readonly string[];
  /**
   * What hands settings in when the service runs, whose names no file read
   * says (P401): a secrets tool the image or a script starts the service
   * through, a compose service's `secrets`.
   */
  readonly injected?: readonly string[];
}

export const NO_SETTINGS: RepoSettings = { values: {}, namedOnly: {}, hosts: [] };

/**
 * Words a name carries when its value is a secret: a setting's, and one in the
 * query of an address or among the headers of a request, which go by the same
 * list (R249).
 *
 * Matched as whole words of the name, split at `_`, `-`, `.` and case changes,
 * so `PASSPORT_URL` is not a password and `API_KEY` is a key. Only the words
 * whose setting *is* the secret: `AUTH_URL` names a service, and its value is
 * held to being an address like any other.
 */
const SECRET_WORDS = new Set([
  'secret',
  'secrets',
  'token',
  'tokens',
  'password',
  'passwd',
  'pwd',
  'passphrase',
  'private',
  'credential',
  'credentials',
  'key',
  'apikey',
  // The same written as one word, as a query writes them: `?accesstoken=`.
  'accesskey',
  'secretkey',
  'accesstoken',
  'authtoken',
  'privatekey',
  'clientsecret',
  'sessionid',
  'signature',
  'salt',
  'dsn',
  'webhook',
  'cookie',
  'jwt',
  'otp',
  'cert',
  'certificate',
]);

/** The words of a setting's name, lower case. */
const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());

/**
 * Words that are a secret where a name ends in them, `DB_PASS`, `adminPw`,
 * `?sig=`, `?session=`; `PASS_THROUGH` lets something pass, `SigLIP` opens
 * with three letters of a name, and `SESSION_STORE` is where sessions are.
 */
const SECRET_AT_THE_END = new Set(['pass', 'pw', 'sig', 'session', 'hmac', 'bearer']);

/**
 * A name that is a secret only as a whole: `?appid=` is the key a weather
 * service is asked with. `appId`, two words, is an app's public name.
 */
const SECRET_ALONE = new Set(['appid']);

/** The last two words of a name, which together are a secret where neither is, `?session_id=`; or are none where one is, `?page_token=`. */
const SECRET_TOGETHER = new Set(['session id']);
const NO_SECRET_TOGETHER = new Set([
  'next token',
  'page token',
  'continuation token',
  'sort key',
  'partition key',
  'cache key',
  // A key of a table, and where a page of one starts and ended.
  'primary key',
  'start key',
  'last key',
  'evaluated key',
  'foreign key',
  // Where a message goes.
  'routing key',
  'queue key',
  'idempotency key',
  'webhook id',
  'expires in',
]);

/**
 * What a name ends in that says something of a secret and is not the secret:
 * how long it holds (`ACCESS_TOKEN_MAX_AGE`), where it is (`CERT_PATH`,
 * `TOKEN_SERVICE_HOST`), how it is written (`KEY_PREFIX`), which kind it is
 * (`token_type`, `JWT_ALGORITHM`).
 */
const OF_A_SECRET = new Set(['age', 'ttl', 'expires', 'expiry', 'expiration', 'file', 'dir', 'prefix', 'suffix', 'name', 'header', 'type', 'algorithm']);

/** What is a secret with its place in it: the address of a webhook or its path alone, the address of an error tracker. */
const SECRET_IN_A_PLACE = new Set(['webhook', 'dsn']);

/**
 * A name that ends in a place holds an address, `SAS_URL`, and is held to
 * being one: a request goes on joining the service at it. A port is none of
 * them: a number under a secret's name, `JWT_SECRET_PORT`, stays unread.
 */
const PLACE_WORDS = new Set(['url', 'uri', 'host', 'hostname', 'endpoint', 'address', 'origin', 'domain', 'path']);

/** How a client signs in to a broker is a secret, `KAFKA_SASL`; by which mechanism, and whether it does, is none. */
const OF_SASL = new Set(['mechanism', 'mechanisms', 'protocol', 'enabled', 'enable']);

/**
 * Whether a value reads like a secret and like no path, name or prefix: a
 * stretch of twelve letters and digits, or more, with both in it.
 */
export const isSecretLike = (value: string): boolean => !/[\s/.:]/.test(value) && /(?<![A-Za-z0-9])(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{12,}/.test(value);

/** What is called something: a service, a cookie, what keys start with. */
const CALLED = new Set(['host', 'hostname', 'name', 'prefix']);
/** The same, but for a stretch that is words with a short number at the end, `tokenservice01`. */
const SECRET_AMONG_NAMES = /(?<![A-Za-z0-9])(?![A-Z]?[a-z]+(?:[A-Z][a-z]+)*\d{1,4}(?![A-Za-z0-9]))(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{12,}/;

/** Whether the value under a name that only says something of a secret reads like the secret itself. */
export const isSecretUnder = (name: string, value: string): boolean =>
  isOfASecret(name) && isSecretLike(value) && (!CALLED.has(wordsOf(name).at(-1) ?? '') || SECRET_AMONG_NAMES.test(value));

/** Whether a name says something of a secret, `TOKEN_FILE`: where it does not look like one itself, its value may still be the secret. */
export const isOfASecret = (name: string): boolean => {
  const words = wordsOf(name);
  const last = words.at(-1) ?? '';
  return (OF_A_SECRET.has(last) || PLACE_WORDS.has(last)) && looksSecret(words.slice(0, -1).join('_'));
};

/** Whether a name - of a setting, a header, a field of a query - says its value is a secret. */
export const looksSecret = (name: string): boolean => {
  const words = wordsOf(name);
  const last = words.at(-1) ?? '';
  // The shell's own `PWD` is the working directory; `DB_PWD` is a password.
  if (words.length === 1 && last === 'pwd') return false;
  const together = words.slice(-2).join(' ');
  if (SECRET_TOGETHER.has(together) || (words.length === 1 && SECRET_ALONE.has(last))) return true;
  if (NO_SECRET_TOGETHER.has(together) || OF_A_SECRET.has(last)) return false;
  if (PLACE_WORDS.has(last) && !words.some((word) => SECRET_IN_A_PLACE.has(word))) return false;
  if (words.some((word) => SECRET_WORDS.has(word)) || SECRET_AT_THE_END.has(last)) return true;
  return words.includes('sas') || (words.includes('sasl') && !words.some((word) => OF_SASL.has(word)));
};

/** The schemes a base address is written with; a database or cache address is never one. */
const ADDRESS_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:']);

/** `arn:partition:service:region:account:resource`, a deployed resource's name. */
const RESOURCE_NAME = /^arn:[a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]*:[0-9]*:[A-Za-z0-9_./:+=@-]+$/;

/**
 * A path segment that reads like a token rather than a word: long, and mixing
 * letters with digits, or a long run of hex. A webhook's address carries its
 * secret in the path, and the address is then a credential, not a host.
 */
const tokenLike = (segment: string): boolean => {
  if (segment.length >= 16 && /^[A-Fa-f0-9]+$/.test(segment) && /[0-9]/.test(segment)) return true;
  if (segment.includes(':') && segment.length >= 12) return true;
  if (segment.length < 20) return false;
  const letters = /[A-Za-z]/.test(segment);
  const digits = /[0-9]/.test(segment);
  return letters && digits;
};

/**
 * The address a value holds, cut to what the graph may keep, or nothing.
 *
 * Nothing for a value that is not an address, that still has a placeholder in
 * it, that is written for a scheme a base address is never written in, or
 * whose path carries something that reads like a token.
 */
export const addressOnly = (raw: string): string | undefined => {
  const text = raw.trim();
  if (text === '' || text.includes('${') || /\s/.test(text)) return undefined;
  if (RESOURCE_NAME.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (!ADDRESS_SCHEMES.has(url.protocol) || url.hostname === '') return undefined;
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  if (segments.some((segment) => tokenLike(decodeURIComponentSafe(segment)))) return undefined;
  const path = segments.length === 0 ? '' : `/${segments.join('/')}`;
  return `${url.protocol}//${url.host.toLowerCase()}${path}`;
};

const decodeURIComponentSafe = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The value a setting may be kept with, or nothing: a secret's name, or a value that is not an address. */
export const keptValue = (name: string, raw: string): string | undefined =>
  looksSecret(name) ? undefined : addressOnly(raw);

/**
 * What a file whose values are never read (`.env`, P77) may lend a compose
 * file's interpolation (P331): only what the graph keeps of a value anyway,
 * and nothing under a secret's name - a port, an address cut as
 * `addressOnly` cuts it, or a host's name (`orders`, `db.internal`) that does
 * not read like a token. Anything else is left out, so the placeholder that
 * names it stays unsettled.
 */
export const interpolationValue = (name: string, raw: string): string | undefined => {
  if (looksSecret(name) || isSecretUnder(name, raw.trim())) return undefined;
  const text = raw.trim();
  if (portOf(text) !== undefined) return text;
  const address = addressOnly(text);
  if (address !== undefined) return address;
  return /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,62}[A-Za-z0-9])?$/.test(text) && !tokenLike(text) && !/^\d+$/.test(text) ? text : undefined;
};

/** A port, as a file writes one. */
export const portOf = (raw: string | number): number | undefined => {
  const text = String(raw).trim();
  if (!/^\d{2,5}$/.test(text)) return undefined;
  const port = Number(text);
  return port > 0 && port < 65536 ? port : undefined;
};

/** The hosts a port published on this machine is reached at. */
export const localHostsOf = (port: number): string[] => [`localhost:${port}`, `127.0.0.1:${port}`, `0.0.0.0:${port}`];

/** The host and port of an address, lower case, or nothing for an `arn:` name. */
export const hostOf = (address: string): { host: string; hostname: string } | undefined => {
  try {
    const url = new URL(address);
    return url.hostname === '' ? undefined : { host: url.host.toLowerCase(), hostname: url.hostname.toLowerCase() };
  } catch {
    return undefined;
  }
};

/**
 * Suffixes of a name that only resolves inside the network the project runs
 * in: a cluster's service names, a container network's, a machine's own.
 */
const INNER_SUFFIXES = ['.svc.cluster.local', '.cluster.local', '.svc', '.internal', '.local', '.localhost', '.docker'];

/**
 * Whether a host names something inside the project's own network rather than
 * a third party: this machine, a private address, a name with no dot, or one
 * under a suffix that only resolves inside a network.
 */
export const isInnerHost = (hostname: string): boolean => {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (name === 'localhost' || name === '0.0.0.0' || name === '::1' || name === 'host.docker.internal') return true;
  if (!name.includes('.')) return true;
  if (/^127\./.test(name) || /^10\./.test(name) || /^192\.168\./.test(name)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(name)) return true;
  return INNER_SUFFIXES.some((suffix) => name.endsWith(suffix));
};

/**
 * The first label of a name under an inner suffix: `orders` for
 * `orders.default.svc.cluster.local`, which is how a cluster names a service.
 */
export const innerServiceName = (hostname: string): string | undefined => {
  const name = hostname.toLowerCase();
  if (!name.includes('.')) return undefined;
  return INNER_SUFFIXES.some((suffix) => name.endsWith(suffix)) ? name.split('.')[0] : undefined;
};
