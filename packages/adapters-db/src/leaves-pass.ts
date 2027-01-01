import { existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  addressOnly,
  BASE_PATH_DROPPED_META,
  BASE_UNREAD_META,
  portWithoutColonRow,
  IN_PROCESS_META,
  ORIGINLESS_META,
  builtQueryInAddress,
  builtQueryOf,
  isBelowDir,
  applicationOfFile,
  classMembersOf,
  localBaseClassNames,
  localBaseTableProperty,
  classifyDbCall,
  declaredParameterType,
  forwardNoWorse,
  isUniversalMethod,
  argumentAlong,
  verbAlong,
  verbParameterOf,
  verbsAtCallers,
  branchTestsOf,
  takenAlong,
  testsAVerb,
  optionVerbAlong,
  optionVerbOf,
  type OptionVerb,
  narrowUnionByLiteral,
  writtenBodyOutward,
  writtenKeysOf,
  makeConfigKeyId,
  makeExternalApiId,
  makeLeafId,
  makeTableId,
  PLATFORM_HEADERS,
  PLATFORM_QUERY,
  writtenHeaderNames,
  DECLARED_CONFIDENCE,
  operationOf,
  packageNameOf,
  resolveTypeOrigin,
  responseHeadersRead,
  causeMeta,
  whyUntyped,
  type DbDescriptor,
  type NamedFunction,
  type TypeOrigin,
  type BodyRead,
  lineAndColumnAt,
  declarationOf,
  locatedExpressions,
  quoteOf,
  quoteOfQuery,
  quoteOfReceiver,
  quoteOfRequest,
  describedCallKey,
  precedenceOf,
  precedenceRows,
  withdrawDescribedCalls,
  jsDocCallsMarkers,
  UNREAD_SPAN,
  wasRead,
  type BuiltQuery,
  type Confidence,
  type GraphEdge,
  type GraphNode,
} from '@flowatlas/core';
import {
  definePass,
  enclosingMethod,
  evaluateExpression,
  forEachCall,
  parametersOf,
  scopesOf,
  type Holder,
  type NestExtractContext,
  type NestExtractorPass,
  type Scope,
} from '@flowatlas/extractor-nestjs';
import type {
  CallExpression,
  ClassDeclaration,
  MethodDeclaration,
  Node as TsNode,
  ParameterDeclaration,
  SourceFile,
  Type,
} from 'ts-morph';
import { Node, SyntaxKind, VariableDeclarationKind } from 'ts-morph';
import {
  dataNameHints,
  dbAdapters,
  descriptorAliases,
  entityNamings,
  handedOverIn,
  clientCallbacks,
  handovers,
  schemaTables,
  statementMethods,
  tableReadings,
  type EntityNaming,
  type TableReading,
} from './descriptors/index.js';
import { entityTableName, locateTable, locateTableAt, statedEntityTable } from './descriptors/table.js';
import { readConfig } from './leaves/config.js';
import { loadedSettings, type LoadedSetting } from './leaves/config-load.js';
import { configuredAccessesOf, repositoryExports } from './leaves/configured.js';
import { serverClientHeaders, type ClientHeaders } from './leaves/client-headers.js';
import { describedRequestOf } from './leaves/http-clients.js';
import { hostCallOf } from './leaves/fragment.js';
import { namesNoTable, readSqlArgument, type SqlArgument } from './leaves/sql-argument.js';
import { handedBackBy } from './leaves/handed-back.js';
import { clientHandedBackOrigin, handedOverOrigin, unconfirmedHandover } from './leaves/handover.js';
import { dataLayerOf } from './leaves/silence.js';
import { statedOrigin } from './leaves/stated.js';
import { bodyParameterOf, bodyWrittenIn } from './leaves/request-body.js';
import { analyzeUrl, composeAddress, surenessOf, type UrlInfo } from './leaves/url.js';
import {
  deref,
  forwardedFrom,
  isReadable,
  parameterBehind,
  settingReader,
  splitAtParameterIn,
} from './leaves/trace.js';
import { sqlOperation, sqlQueries, type SqlQuery } from './sql.js';
import { perItemMetaOf } from './descriptors/per-item.js';

/** Cache libraries, and what each of their methods does to a key. */
const CACHE_PACKAGES = ['ioredis', 'cache-manager', '@nestjs/cache-manager', 'redis'];

/**
 * A `Map` rather than an object literal, and so is every table below keyed by a
 * name read out of source text.
 *
 * `descriptor.operations[method]` was an object, and `value.toString()` on a
 * receiver of a described package found `Object.prototype.toString` - a
 * `db_query` node labelled `function toString() { [native code] }`, two of them
 * in a notification service's graph, a node minted from a value nobody wrote (R122). The house
 * style is object lookup for dispatch and it is the right one; the cost of it is
 * this single hazard, and a `Map` has no prototype chain to fall through. Every
 * word a program contains can be asked of these, so none of them may answer for
 * a word only the language put there (R130).
 */
const CACHE_OPS: ReadonlyMap<string, 'get' | 'set' | 'del' | 'other'> = new Map([
  ['get', 'get'],
  ['mget', 'get'],
  ['getdel', 'get'],
  ['hget', 'get'],
  ['hgetall', 'get'],
  ['exists', 'get'],
  ['ttl', 'get'],
  ['set', 'set'],
  ['mset', 'set'],
  ['setex', 'set'],
  ['psetex', 'set'],
  ['setnx', 'set'],
  ['hset', 'set'],
  ['expire', 'set'],
  ['wrap', 'set'],
  ['del', 'del'],
  ['unlink', 'del'],
  ['hdel', 'del'],
  ['reset', 'del'],
  ['flushall', 'del'],
]);

const HTTP_PACKAGES = ['axios', '@nestjs/axios'];

/** The options a request's query is written under, by the clients a server calls through (P256). */
const QUERY_OPTIONS = ['params', 'searchParams', 'query'] as const;

/** What builds a query in code on a server: the platform's own (P258). */
const QUERY_BUILDERS = [PLATFORM_QUERY];

/** What a request's query is, as the request node records it (P256). */
interface QueryRead {
  readonly type?: string;
  readonly keys?: readonly string[];
  readonly unread?: true;
}

/** Two readings of one request's query laid together: the keys of both, unread where either is. */
const bothQueries = (one: QueryRead, other: QueryRead): QueryRead => {
  const type = one.type ?? other.type;
  const typed = type === undefined ? {} : { type };
  if (one.unread === true || other.unread === true) return { ...typed, unread: true };
  // A query whose type is known and whose keys are not says nothing a key could be compared by.
  if ((one.type !== undefined && one.keys === undefined) || (other.type !== undefined && other.keys === undefined)) return typed;
  if (one.keys === undefined && other.keys === undefined) return typed;
  return { ...typed, keys: [...new Set([...(one.keys ?? []), ...(other.keys ?? [])])].sort() };
};

const fromBuilt = (built: BuiltQuery, type?: string): QueryRead => ({
  ...(type === undefined ? {} : { type }),
  ...('unread' in built ? { unread: true as const } : { keys: built.keys }),
});

const HTTP_METHODS: ReadonlyMap<string, string> = new Map([
  ['get', 'GET'],
  ['post', 'POST'],
  ['put', 'PUT'],
  ['patch', 'PATCH'],
  ['delete', 'DELETE'],
  ['head', 'HEAD'],
  ['options', 'OPTIONS'],
  ['request', 'ALL'],
  ['axios', 'ALL'],
  ['fetch', 'GET'],
]);

/** A local binding that holds the platform's fetch, alone or as a fallback. */
const isFetchAlias = (callee: TsNode): boolean => {
  const held = deref(callee);
  if (held === callee) return false;
  const isFetch = (node: TsNode): boolean => Node.isIdentifier(node) && node.getText() === 'fetch';
  if (isFetch(held)) return true;
  if (!Node.isBinaryExpression(held)) return false;
  const operator = held.getOperatorToken().getKind();
  if (operator !== SyntaxKind.QuestionQuestionToken && operator !== SyntaxKind.BarBarToken) return false;
  return isFetch(held.getRight()) || isFetch(held.getLeft());
};

/**
 * The verb a request's settings object writes outright, `{ method: 'PUT' }`.
 *
 * `settled` asks for a verb nothing can replace. `{ method: 'GET', ...init }`
 * writes a default the spread overrides, which is how a shared client sends
 * whatever its callers ask for, so it states no verb of its own.
 */
const verbInSettings = (settings: TsNode | undefined, settled = false): string | undefined => {
  if (settings === undefined || !Node.isObjectLiteralExpression(settings)) return undefined;
  const property = settings.getProperty('method');
  if (property === undefined || !Node.isPropertyAssignment(property)) return undefined;
  if (settled) {
    const written = settings.getProperties();
    const spreadAfter = written
      .slice(written.indexOf(property) + 1)
      .some((item) => Node.isSpreadAssignment(item));
    if (spreadAfter) return undefined;
  }
  const initializer = property.getInitializer();
  const value = initializer === undefined ? undefined : evaluateExpression(initializer);
  return value?.resolved === true && typeof value.value === 'string'
    ? value.value.toUpperCase()
    : undefined;
};

/** How one request is recorded, beyond where and by whom. */
interface RecordOptions {
  /** The settings of a `new Request(url, init)` the call was handed. */
  init?: TsNode;
  /**
   * The binding the request goes through (P91). Its host names nothing - the
   * deployment decides which worker answers - so only its path is kept.
   */
  binding?: { binding: string; typed: boolean };
  /**
   * Whether the site's second argument belongs to this request, as its
   * settings or its body. It does not when the site is a caller credited with a
   * request whose own settings were already read.
   */
  readsSite?: boolean;
  /**
   * The body the site hands the request, where the request's settings say
   * which parameter of the wrapper it is (P128): read along the calls the
   * address came out through, in place of the site's second argument. `null`
   * where it was handed on and nothing could follow it. Where the request is
   * recorded where it is made, the body its own settings write (P131).
   */
  body?: TsNode | null;
  /** The pattern rule the request was described by, recorded as `meta.describedBy` (P121). */
  describedBy?: string;
  /**
   * The request a wrapper makes, and the calls from it out to the site, where
   * the site is a caller of the wrapper (P258): the query the wrapper writes
   * itself is the request's too, beside the caller's.
   */
  inner?: { readonly call: CallExpression; readonly hops: readonly CallExpression[] };
  /** The address written where the request is made, for a query built into it (P258). */
  address?: TsNode;
  /**
   * The client was known only from what the source states it is - an
   * annotation or a construction naming a class nothing installed - so the
   * edge is a guess, as a described publish on such a receiver is (P121).
   */
  stated?: boolean;
  /**
   * What the client does with an address that has no host (P263): the
   * platform's `fetch` has no origin to resolve it against, and a framework's
   * own `$fetch` hands it to the server's routes in process.
   */
  client?: HostlessClient;
}

/** The names a Nuxt application's configuration goes by. */
const NUXT_CONFIG_NAMES = ['nuxt.config.ts', 'nuxt.config.js', 'nuxt.config.mjs', 'nuxt.config.mts', 'nuxt.config.cjs'];

/** What a client does with an address written with no host (P263). */
type HostlessClient = 'originless' | 'in-process';

/** Whether a request's settings give it a base address the reader does not follow: `$fetch(url, { baseURL })`. */
const writesBase = (settings: TsNode | undefined): boolean => {
  const object = settings === undefined ? undefined : deref(settings);
  return object !== undefined && Node.isObjectLiteralExpression(object) && (object.getProperty('baseURL') !== undefined || object.getProperty('baseUrl') !== undefined);
};

/**
 * What a request with an address written as a path and nothing in front of
 * it says of its client (P263); nothing where the address has a host, a base
 * read from a setting, or does not start with the path.
 */
const hostlessMark = (client: HostlessClient | undefined, info: UrlInfo): Record<string, true> => {
  if (client === undefined || info.host !== null || info.baseUrlEnv !== null || info.url === null || !info.url.startsWith('/')) return {};
  return client === 'in-process' ? { [IN_PROCESS_META]: true } : { [ORIGINLESS_META]: true };
};

/** The module an identifier is imported from, where an import statement of the file names it. */
const importedFrom = (identifier: TsNode): string | undefined => {
  for (const declaration of identifier.getSymbol()?.getDeclarations() ?? []) {
    if (!Node.isImportSpecifier(declaration) && !Node.isImportClause(declaration)) continue;
    return declaration.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)?.getModuleSpecifierValue();
  }
  return undefined;
};

/**
 * The address and options a `Request` was built with, when the call is handed one.
 *
 * `fetch(new Request(url, init))` is the same request as `fetch(url, init)`,
 * written one object further away.
 */
const requestParts = (argument: TsNode): { url: TsNode; init?: TsNode } | undefined => {
  const built = deref(argument);
  if (!Node.isNewExpression(built) || built.getExpression().getText() !== 'Request') return undefined;
  const [url, init] = built.getArguments();
  return url === undefined ? undefined : { url, ...(init === undefined ? {} : { init }) };
};

/** Whether a value is a function that answers with a `Response`, i.e. fetch. */
const returnsResponse = (node: TsNode): boolean =>
  node
    .getType()
    .getCallSignatures()
    .some((signature) => /^(Promise<Response>|Response)$/.test(signature.getReturnType().getText()));



interface Site {
  file: string;
  line: number;
  column: number;
}

const siteOf = (ctx: NestExtractContext, node: TsNode, file: string): Site => {
  const { line, column } = lineAndColumnAt(node.getSourceFile(), node.getStart());
  return { file, line, column };
};

/**
 * Whether a call the data reader would list is already explained by an edge
 * (P88 D3).
 *
 * `this.loansRepository.findOpen()` reads as data by the receiver's name alone,
 * and the graph has already drawn it as a `static` call into
 * `LoansRepository.findOpen`, a method of this repository whose queries are
 * read where they are written. That edge is a stronger fact than the name, so
 * the row saying "this looks like data" is not written beside it; it is counted
 * instead (`receiversExplainedByEdge`). A `heuristic` edge is not enough, and
 * neither is an edge into another repository's code or into a function.
 *
 * Made from the edges once, when the first such row asks: the calls pass has
 * drawn every edge into a method by then, and the leaves pass draws none.
 */
export const explainedByEdge = (
  edges: readonly GraphEdge[],
  nodeOf: (id: string) => GraphNode | undefined,
  repo: string,
): ((holder: string, file: string, line: number, method: string) => boolean) => {
  const key = (holder: string, file: string, line: number, method: string): string =>
    `${holder}\u0000${file}\u0000${String(line)}\u0000${method}`;
  const drawn = new Set<string>();
  for (const edge of edges) {
    if (edge.type !== 'calls' || edge.confidence !== 'static') continue;
    if (edge.file === undefined || edge.line === undefined) continue;
    const target = nodeOf(edge.to);
    if (target?.type !== 'method' || target.repo !== repo) continue;
    drawn.add(key(edge.from, edge.file, edge.line, target.label.slice(target.label.lastIndexOf('.') + 1)));
  }
  return (holder, file, line, method) => drawn.has(key(holder, file, line, method));
};

/** The property of `this` an argument reads, `this.collectionName`, when it is one. */
const thisPropertyOf = (argument: TsNode): string | undefined => {
  let current = argument;
  while (
    Node.isParenthesizedExpression(current) ||
    Node.isAsExpression(current) ||
    Node.isNonNullExpression(current)
  ) {
    current = current.getExpression();
  }
  return Node.isPropertyAccessExpression(current) && Node.isThisExpression(current.getExpression())
    ? current.getName()
    : undefined;
};

/** The class a node is written in, and each class it extends, nearest first. */
const classChainOf = (declaration: ClassDeclaration | undefined): ClassDeclaration[] => {
  const chain: ClassDeclaration[] = [];
  let current = declaration;
  while (current !== undefined && chain.length < 8) {
    chain.push(current);
    current = current.getBaseClass();
  }
  return chain;
};

/** The class nearest a declaration that writes a value for a property, and whether it may change. */
const fieldSetterOf = (
  declaration: TsNode | undefined,
  key: string,
): { owner: string; readonly: boolean } | undefined => {
  if (declaration === undefined || !Node.isClassDeclaration(declaration)) return undefined;
  for (const owner of classChainOf(declaration)) {
    const property = classMembersOf(owner).property(key);
    if (property?.getInitializer() === undefined) continue;
    return { owner: owner.getName() ?? key, readonly: property.isReadonly() };
  }
  return undefined;
};

/** The nearest function a node is written in. */
const functionAround = (node: TsNode): TsNode | undefined =>
  node.getFirstAncestor(
    (ancestor) =>
      Node.isMethodDeclaration(ancestor) ||
      Node.isGetAccessorDeclaration(ancestor) ||
      Node.isFunctionDeclaration(ancestor) ||
      Node.isArrowFunction(ancestor) ||
      Node.isFunctionExpression(ancestor) ||
      Node.isConstructorDeclaration(ancestor),
  );

/**
 * How a table name was reached, when it was not written in the call's own
 * chain (P88): through the field a class sets for its base (`inferred-property`
 * when the base was read without configuration), or through a helper of the
 * class the chain stepped into (`helper`). `changeable` when the field is not
 * `readonly`, so another assignment could change it (I4).
 */
interface TableReach {
  from?: 'inferred-property' | 'helper';
  changeable: boolean;
}

const reachOf = (call: CallExpression, expression: TsNode, keyInferred: boolean | undefined): TableReach => {
  const parent = expression.getParent();
  if (parent !== undefined && Node.isPropertyDeclaration(parent) && parent.getInitializer() === expression) {
    return { ...(keyInferred === true ? { from: 'inferred-property' as const } : {}), changeable: !parent.isReadonly() };
  }
  // In a method or getter the call is not itself written in: a helper the
  // chain stepped into. A `const` in an outer function the call closes over is
  // still the call's own body.
  const holder = functionAround(expression);
  const helper =
    holder !== undefined &&
    (Node.isMethodDeclaration(holder) || Node.isGetAccessorDeclaration(holder)) &&
    !call.getAncestors().includes(holder);
  return { ...(helper ? { from: 'helper' as const } : {}), changeable: false };
};

/** The entity class a manager's call names in its arguments, by the library's locators (P88). */
const entityClassAt = (call: CallExpression, naming: EntityNaming): ClassDeclaration | undefined => {
  for (const expression of locatedExpressions(call, naming.locators)) {
    const declaration = Node.isIdentifier(expression) ? declarationOf(expression) : undefined;
    if (declaration === undefined || !Node.isClassDeclaration(declaration)) continue;
    if (declaration.getSourceFile().getFilePath().includes('/node_modules/')) continue;
    return declaration;
  }
  return undefined;
};

/** The table an entity type argument's own class states, when it states one (P88 D1). */
const statedTableOfType = (type: Type | undefined, naming: EntityNaming): string | undefined => {
  const declaration = (type?.getSymbol() ?? type?.getAliasSymbol())?.getDeclarations()[0];
  if (declaration === undefined || !Node.isClassDeclaration(declaration)) return undefined;
  if (declaration.getSourceFile().getFilePath().includes('/node_modules/')) return undefined;
  return statedEntityTable(declaration, naming) ?? undefined;
};

/**
 * The thing a leaf hangs off, and how to put it in the graph.
 *
 * A method and a module-level function hold a query the same way; the only
 * difference between them is which node has to exist before an edge can point
 * at it. Keeping that difference behind `ensure` is what lets every emitter
 * below be written once and read both.
 *
 * `ensure` runs when a leaf is actually recorded rather than when the body is
 * opened, because a repository is mostly functions that touch nothing and a
 * node for each of them is not what anybody asked the graph for.
 */
// `Holder` and `Scope` come from the extractor, which is where the walk that
// produces them lives. They were declared here first, and copied when the
// broker reader needed the same walk; one of the two copies had to go, and the
// one that stays is the one beside the walk.

/**
 * The leaves a chain of calls ends at.
 *
 * Every one of them is found the same way: resolve the type of whatever the call
 * was made on, and see which package declares it. That is the only signal that
 * separates reading data from any other method call, which is why a receiver
 * called `orderRepo` whose type is local proves nothing and a receiver called
 * `orderCache` whose type comes from a database package proves everything.
 */
export const extractLeaves = (ctx: NestExtractContext): void => {
  const exported = repositoryExports();
  const configuredBases = ctx.config.adapters.db.localBaseClasses;
  const localBaseClasses = localBaseClassNames(configuredBases);
  const byPackage = new Map<string, DbDescriptor>();
  for (const adapter of ctx.adapters.db) byPackage.set(adapter.descriptor.package, adapter.descriptor);
  // A library the project reaches only through a package that hands it over is
  // readable without being detected: the knex a MikroORM manager returns is read
  // wherever a call is traced to it, and nothing is said about a project that
  // never makes one (R149).
  for (const library of handedOverIn(ctx.pkg)) {
    if (byPackage.has(library)) continue;
    const adapter = dbAdapters.find((candidate) => candidate.descriptor.package === library);
    if (adapter !== undefined) byPackage.set(library, adapter.descriptor);
  }

  /**
   * Classes some class of this repository extends, by name, read the first
   * time it is asked. A base whose classes state their table is shared, and
   * only an abstract or a shared class is read as one (P88).
   */
  let extendedNames: Set<string> | undefined;
  const isExtended = (name: string): boolean => {
    if (extendedNames === undefined) {
      extendedNames = new Set();
      for (const source of repoFiles()) {
        for (const declaration of source.getClasses()) {
          const written = declaration.getExtends()?.getExpression().getText();
          if (written !== undefined) extendedNames.add(written.split('.').pop() ?? written);
        }
      }
    }
    return extendedNames.has(name);
  };

  /**
   * Whether `this.<key>` handed to a call is that library's own table
   * argument: the argument a described library's locators read the table
   * from, in a call whose result is that library's (P88 D2). A wrapper of the
   * project's own counts when it hands back the library's collection, as
   * `this.mongo.collection(name)` does.
   */
  const isTableArgument = (call: CallExpression, index: number): boolean => {
    const descriptor = descriptorFor(resolveTypeOrigin(call));
    const reading = descriptor === undefined ? undefined : tableReadings.get(descriptor.package);
    if (descriptor === undefined || reading === undefined) return false;
    const callee = call.getExpression();
    const name = Node.isPropertyAccessExpression(callee) ? callee.getName() : undefined;
    const isOperation = name !== undefined && operationOf(descriptor, name) !== null;
    const inChain = reading.locators.some((locator) => locator.kind === 'chain-call' && locator.method === name);
    return reading.locators.some(
      (locator) =>
        (locator.kind === 'chain-call' && locator.method === name && locator.index === index) ||
        (locator.kind === 'argument' && locator.index === index && isOperation) ||
        (locator.kind === 'chain-root-argument' && locator.index === index && !isOperation && !inChain),
    );
  };

  /**
   * The property a class's own queries name their table by, when they hand
   * `this.<key>` to the library's table argument: `db.collection(this.collectionName)`
   * says, without configuration, what `{ "tableProperty": "collectionName" }`
   * says by hand (P88). Only a field the class or a base declares, and only one:
   * a class whose queries name two fields has no one property to read.
   */
  const inferredKeys = new Map<ClassDeclaration, string | null>();
  const inferredTableProperty = (declaration: ClassDeclaration): string | undefined => {
    const known = inferredKeys.get(declaration);
    if (known !== undefined) return known ?? undefined;
    const keys = new Set<string>();
    const declares = (key: string): boolean =>
      classChainOf(declaration).some((owner) => classMembersOf(owner).property(key) !== undefined);
    declaration.forEachDescendant((node, traversal) => {
      if (Node.isClassDeclaration(node) || Node.isClassExpression(node)) {
        traversal.skip();
        return;
      }
      if (!Node.isCallExpression(node)) return;
      node.getArguments().forEach((argument, index) => {
        const key = thisPropertyOf(argument);
        if (key !== undefined && declares(key) && isTableArgument(node, index)) keys.add(key);
      });
    });
    const [only] = keys;
    const key = keys.size === 1 ? only : undefined;
    inferredKeys.set(declaration, key ?? null);
    return key;
  };

  /**
   * Where the classes under a base name their table: the configured
   * `tableProperty` first, which wins wherever it is written, and else the
   * property the base's own queries read, for a base that is abstract or that
   * something extends. Nearest class first (P88).
   */
  const tableKeyAbove = (
    holder: ClassDeclaration | undefined,
  ): { key: string; base: string; inferred: boolean } | undefined => {
    for (const current of classChainOf(holder)) {
      const name = current.getName();
      if (name === undefined) continue;
      const configured = localBaseTableProperty(configuredBases, name);
      if (configured !== undefined) return { key: configured, base: name, inferred: false };
      if (!current.isAbstract() && !isExtended(name)) continue;
      const inferred = inferredTableProperty(current);
      if (inferred !== undefined) return { key: inferred, base: name, inferred: true };
    }
    return undefined;
  };

  /** The property a base the origin names says its table in, configured or inferred. */
  const baseKeyOf = (origin: TypeOrigin | null): { key: string; inferred: boolean } | undefined => {
    const base = origin?.package?.startsWith('local:') === true ? origin.package.slice(6) : undefined;
    if (base === undefined) return undefined;
    const configured = localBaseTableProperty(configuredBases, base);
    if (configured !== undefined) return { key: configured, inferred: false };
    const declaration = origin?.declaration;
    const holder = declaration !== undefined && Node.isClassDeclaration(declaration) ? declaration : undefined;
    const found = classChainOf(holder).find((current) => current.getName() === base);
    const inferred = found === undefined ? undefined : inferredTableProperty(found);
    return inferred === undefined ? undefined : { key: inferred, inferred: true };
  };

  /**
   * What a receiver's type is, with the bases read without configuration among
   * the configured ones: a class under a base whose queries name their table by
   * a field is read as the configured base's classes are (P88).
   */
  const resolveOrigin = (node: TsNode): TypeOrigin | null => {
    const found = resolveTypeOrigin(node, { localBaseClasses });
    const declaration = found?.declaration;
    if (found === null || !found.isLocal || found.package !== null) return found;
    if (declaration === undefined || !Node.isClassDeclaration(declaration)) return found;
    const base = tableKeyAbove(declaration);
    if (base === undefined || !base.inferred) return found;
    return resolveTypeOrigin(node, { localBaseClasses: [...localBaseClasses, base.base] });
  };

  /**
   * What to say about a query whose table was not read.
   *
   * Through a repository base the configuration names, the table is the one the
   * receiver's class states, and the only thing missing is which property says
   * it; naming the call directly is not advice anybody could take there. Where
   * the property is known and the receiver's class sets it to something that
   * cannot be read, that class is the one to name (P88).
   */
  const unreadTableHint = (
    called: string,
    origin: TypeOrigin | null,
    call: TsNode,
  ): string => {
    const throughOrigin =
      origin?.package?.startsWith('local:') === true ? origin.package.slice(6) : undefined;
    const base = throughOrigin ?? unnamedBaseAround(call);
    const key = throughOrigin === undefined ? undefined : baseKeyOf(origin);
    if (base !== undefined && key === undefined) {
      return `${called} goes through ${base}, whose classes name their table somewhere the configuration has not said. Write the base as { "name": "${base}", "tableProperty": "<property>" } under adapters.db.localBaseClasses, naming the property each class sets to its table.`;
    }
    const setter = key === undefined ? undefined : fieldSetterOf(origin?.declaration, key.key);
    if (base !== undefined && key !== undefined && setter !== undefined) {
      return `${setter.owner} sets ${key.key}, the property ${base} names its table by, to a value that is not a literal or a constant, so the table ${called} touches cannot be read. Set it to a literal or a constant, or annotate the call.`;
    }
    return `The table ${called} touches is not a literal, a constant, or a schema declared in this repository, so it cannot be read. Name it directly, or annotate the call.`;
  };

  /**
   * The repository base a call is written inside, when that base says which
   * property its classes name their table in, configured or read off its own
   * queries (P88).
   */
  const configuredBaseAround = (call: TsNode): string | undefined => {
    const holder = classAround(call);
    const found = tableKeyAbove(holder);
    if (holder === undefined || found === undefined) return undefined;
    // A class that states its table is not generic: a query in it that still
    // has none is a real gap, and gets the ordinary row.
    const stated = locateTable(call as CallExpression, [{ kind: 'receiver-type-property', key: found.key }], {
      typeDeclaration: holder,
    });
    return stated === null ? found.base : undefined;
  };

  /**
   * A base configured without `tableProperty` that a call is written inside,
   * when nothing it queries says the property either.
   */
  const unnamedBaseAround = (call: TsNode): string | undefined => {
    for (const current of classChainOf(classAround(call))) {
      const name = current.getName();
      if (name === undefined || !localBaseClasses.includes(name)) continue;
      return tableKeyAbove(current) === undefined ? name : undefined;
    }
    return undefined;
  };

  /** The class a call is written in, when it is written in one. */
  const classAround = (call: TsNode): ClassDeclaration | undefined => {
    const holder = call.getFirstAncestor((node) => Node.isClassDeclaration(node));
    return holder !== undefined && Node.isClassDeclaration(holder) ? holder : undefined;
  };

  /** Whether an expression is reached from `this`, through calls, accesses and awaits. */
  const madeThroughThis = (expression: TsNode): boolean => {
    let current: TsNode | undefined = expression;
    for (let depth = 0; current !== undefined && depth < 24; depth += 1) {
      if (Node.isThisExpression(current)) return true;
      // `const c = await this.coll(); c.findOne(…)`: a constant bound once, with
      // no type of its own stated, stands for what it was bound to.
      if (Node.isIdentifier(current)) {
        const declaration: TsNode | undefined = current.getSymbol()?.getDeclarations()[0];
        if (
          declaration === undefined ||
          !Node.isVariableDeclaration(declaration) ||
          declaration.getTypeNode() !== undefined ||
          declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const
        ) {
          return false;
        }
        current = declaration.getInitializer();
        continue;
      }
      if (
        Node.isCallExpression(current) ||
        Node.isPropertyAccessExpression(current) ||
        Node.isParenthesizedExpression(current) ||
        Node.isAwaitExpression(current) ||
        Node.isNonNullExpression(current) ||
        Node.isAsExpression(current)
      ) {
        current = current.getExpression();
        continue;
      }
      return false;
    }
    return false;
  };

  /** The table the class a `this` query is written in states, when it states one. */
  const ownTableOf = (
    call: CallExpression,
    receiver: TsNode,
  ): { name: string; expression: TsNode; inferred: boolean } | null => {
    if (!madeThroughThis(receiver)) return null;
    const holder = classAround(call);
    const found = tableKeyAbove(holder);
    if (holder === undefined || found === undefined) return null;
    const located = locateTableAt(call, [{ kind: 'receiver-type-property', key: found.key }], {
      typeDeclaration: holder,
    });
    return located === null ? null : { ...located, inferred: found.inferred };
  };

  const readingFor = (
    descriptor: DbDescriptor | undefined,
    origin: TypeOrigin | null,
  ): TableReading | undefined => {
    if (descriptor === undefined) return undefined;
    if (descriptor.package !== 'local') return tableReadings.get(descriptor.package);
    const key = baseKeyOf(origin);
    return key === undefined
      ? undefined
      : { locators: [{ kind: 'receiver-type-property', key: key.key }], entityInTypeArgs: false };
  };

  const descriptorFor = (origin: TypeOrigin | null): DbDescriptor | undefined => {
    if (origin?.package == null) return undefined;
    if (origin.package.startsWith('local:')) return byPackage.get('local');
    // The package that declares the receiver's type is not always the package
    // the descriptor was written for; one library reached under two names is an
    // alias rather than a second description of it.
    const described = descriptorAliases.get(origin.package) ?? origin.package;
    return byPackage.get(described);
  };

  /**
   * The same descriptor with its table override dropped, prepared once.
   *
   * A library that keeps its table in an argument still sometimes carries the
   * entity in a type argument as well — an injected `Model<OrderDocument>` is
   * the ordinary way to hold a mongoose model — and an override that found
   * nothing must not be allowed to hide the answer the type system already had.
   * Handing the call a descriptor without the override is how it falls back,
   * and it keeps `meta.source` honest about where the name came from, which a
   * fallback stuffed into `stringArg` would not.
   */
  const withoutOverride = new Map<string, DbDescriptor>();
  for (const [name, descriptor] of byPackage) {
    // Only where the type argument is the stored thing. A connection
    // parameterised by the whole schema has nothing to fall back to, and
    // falling back put the name of a schema type on 407 of a photo server's nodes as
    // though it were a table.
    if (tableReadings.get(name)?.entityInTypeArgs !== true) continue;
    const { tableOverride: _dropped, ...rest } = descriptor;
    withoutOverride.set(name, rest);
  }

  const seenConfig = new Set<string>();

  /**
   * What reads as a data layer, and what was actually read through it.
   *
   * Finding nothing is an answer, and on a data layer it is the wrong one often
   * enough to be worth checking. The two are compared once the walk is over,
   * because a class is only unread after every call on it has been seen.
   */
  const dataLayers = new Map<
    string,
    { file: string; line: number; chain: readonly string[]; workspacePackage?: string }
  >();
  const readAsData = new Set<string>();

  /**
   * The leaves already recorded, which is also how many queries were found.
   *
   * Counting emissions rather than nodes is what made a chain count twice, so
   * the count is the set of nodes itself and cannot drift from it (R49).
   */
  const emitted = new Set<string>();

  /**
   * The package of this project's own that declares something, when it is not
   * this repository.
   *
   * The same line `repoFiles` draws — a file under `node_modules` is somebody
   * else's, a file outside this repository's directory is another repository's —
   * asked of a declaration rather than of a file being walked. A workspace
   * reaches its own packages through links, so a wrapper's declaration arrives
   * with no `node_modules` in its path and reads as local; this is what tells the
   * row it belongs to a sibling, and which one (R97).
   */
  const workspacePackageOf = (declaration: TsNode | undefined): string | undefined => {
    if (declaration === undefined) return undefined;
    const path = declaration.getSourceFile().getFilePath();
    // The compiler's path against the OS's: forward slashes against backslashes on Windows (P199).
    if (isBelowDir(path, ctx.repoDir) || path.includes('/node_modules/')) return undefined;
    return packageNameOf(path) ?? undefined;
  };

  // Answered once per class rather than once per call: a repository asks this
  // of the same few classes thousands of times, and every answer costs a walk
  // up the inheritance chain through the checker.
  const layerNames = new Map<TsNode, string | undefined>();

  /**
   * The class a reader would name in the configuration for this type.
   *
   * Registering it here rather than at the end is what keeps the check to the
   * classes this repository actually uses: a data layer nobody calls is not a
   * gap in what was read.
   */
  const dataLayerNameOf = (declaration: TsNode | undefined): string | undefined => {
    if (declaration === undefined || !Node.isClassDeclaration(declaration)) return undefined;
    const known = layerNames.get(declaration);
    if (known !== undefined || layerNames.has(declaration)) return known;

    const layer = dataLayerOf(declaration, (name) => dataNameHints.type.test(name));
    const name = layer?.base.getName();
    layerNames.set(declaration, name);
    if (layer === undefined || name === undefined) return undefined;
    if (!dataLayers.has(name)) {
      const source = layer.base.getSourceFile();
      const workspacePackage = workspacePackageOf(layer.base);
      dataLayers.set(name, {
        file: ctx.fileOf(layer.base),
        line: lineAndColumnAt(source, layer.base.getStart()).line,
        chain: layer.chain,
        ...(workspacePackage === undefined ? {} : { workspacePackage }),
      });
    }
    return name;
  };

  /**
   * A read of a setting, held by the body it is written in, or by none where
   * it is written in a module's own statements (P401): `export const settings
   * = { region: process.env.LEDGER_REGION }` runs once, when the module is
   * imported, and is the read every user of `settings` relies on. The key is
   * recorded all the same, with no body to draw it from, so a setting read
   * only there is not a setting read nowhere.
   */
  const emitConfig = (node: TsNode, holder: Holder | { file: string; id?: undefined }): void => {
    const { id: holderId, file } = holder;
    const read = readConfig(node);
    if (read === null) return;
    const site = siteOf(ctx, node, file);
    if (read.dynamic === true) {
      ctx.report({
        file,
        line: site.line,
        reason: 'dynamic-config-key',
        hint: 'The key is computed, so nothing can be recorded. Use a literal key.',
        symbol: quoteOf(node, 80),
      });
      return;
    }
    const id = makeConfigKeyId(ctx.repo, read.key);
    const marker = `${holderId} ${id}`;
    // A key a body reads too is that body's: the module's own read adds nothing to it.
    if (holderId === undefined && ctx.builder.has(id)) return;
    ctx.builder.addNode({
      id,
      type: 'config_key',
      label: read.key,
      repo: ctx.repo,
      file,
      line: site.line,
      meta: {
        key: read.key,
        source: read.source,
        // One of a setting named as a secret is taken out with the passwords, as the graph is built (R247).
        ...(read.defaultValue === undefined ? {} : { defaultValue: read.defaultValue }),
        // A read that goes on without it (P388): said only where no default is written out.
        ...(read.defaultValue === undefined && read.fallback === true ? { fallback: true } : {}),
        ...(holderId === undefined ? { moduleLevel: true } : {}),
      },
    });
    if (holderId === undefined || !('ensure' in holder)) return;
    if (seenConfig.has(marker)) return;
    seenConfig.add(marker);
    holder.ensure();
    ctx.builder.addEdge({
      from: holderId,
      to: id,
      type: 'reads_config',
      // A platform binding is recognised by shape rather than by type, so it is
      // only ever a strong guess.
      confidence: read.source === 'binding' ? 'heuristic' : 'static',
      file,
      line: site.line,
    });
  };

  /**
   * Whether the type an entity name would be read from is declared by a package.
   *
   * The core states the rule — a type argument is the stored entity only when
   * this repository declares it — and this answers it, because answering needs
   * the checker and the core is not given one. A workspace package reached
   * through a link has no `node_modules` in the path of its own sources, so a
   * monorepo's shared entities still read as declarations of the project.
   *
   * Undefined where there is nothing to judge: no type argument, or one the
   * checker gives no declaration for. Undefined leaves the name alone, so this
   * only ever takes a name away, never invents one.
   */
  const entityFromPackage = (origin: TypeOrigin | null): boolean | undefined => {
    const [first] = origin?.typeArgs ?? [];
    if (first === undefined) return undefined;
    const declaration = (first.getSymbol() ?? first.getAliasSymbol())?.getDeclarations()[0];
    if (declaration === undefined) return undefined;
    return declaration.getSourceFile().getFilePath().includes('/node_modules/');
  };

  /**
   * Where a receiver's type comes from: the checker's answer, and the source's
   * own when the checker gave nothing a descriptor could be found for.
   *
   * One place, because both calls that classify a receiver ask the same question
   * and a second copy of the order they are asked in is a second answer waiting
   * to differ. The checker always wins where it answers: an installed repository
   * reads exactly as it did, and the fallback costs it nothing.
   *
   * `resolved` is handed back beside the answer because two different questions
   * are asked of an origin. Which library to read the call with is answered by
   * either of them; whether the receiver is a data layer of this repository -
   * the class a reader would name in the configuration - is a fact about what
   * the checker found here, and a stated origin is by definition a type this
   * repository does not declare.
   */
  const originOf = (
    receiver: TsNode,
  ): {
    origin: TypeOrigin | null;
    resolved: TypeOrigin | null;
    fromSource: boolean;
    statedIn?: SourceFile;
    /** The receiver is a value a client of the library handed back, read by its package alone (R212). */
    handedBack?: true;
  } => {
    const resolved = resolveOrigin(receiver);
    if (descriptorFor(resolved) !== undefined) return { origin: resolved, resolved, fromSource: false };
    const stated = statedOrigin(receiver);
    // Only a library somebody has described. Where nobody has, nothing is known
    // about the receiver's methods either, so reading its type off the source
    // would change no answer and would only make a row say something new about
    // a call it still could not read.
    if (stated !== null && descriptorFor(stated) !== undefined) {
      return { origin: stated, resolved, fromSource: true, statedIn: stated.statedIn };
    }
    // The receiver was handed over by a call the descriptors record, which is
    // the step the checker would have taken had it had the types (R149).
    const handed = handedOverOrigin(receiver, handovers);
    if (handed !== null && descriptorFor(handed) !== undefined) {
      return { origin: handed, resolved, fromSource: true };
    }
    // A library whose calls name the table as a property of the client holds the
    // client one step further out: in `prisma.booking.findMany()` the receiver is
    // `prisma.booking`, a delegate whose type exists only in the generated client,
    // and what the source states a type for is `prisma`. Asked only where the
    // descriptor that answers says the table is that property, so no other
    // library's receiver is ever read from the value it was reached through
    // (R146).
    const client = Node.isPropertyAccessExpression(receiver) ? statedOrigin(receiver.getExpression()) : null;
    if (client !== null && descriptorFor(client)?.tableOverride?.kind === 'receiver-prop') {
      return { origin: client, resolved, fromSource: true, statedIn: client.statedIn };
    }
    // The same step, where the client was handed to a callback by a call a
    // record describes: `tx` of `prisma.$transaction(async (tx) => …)` is read
    // as the client the transaction was opened on, and only when that client is
    // the recorded library's (R157).
    const handedBack = Node.isPropertyAccessExpression(receiver)
      ? handedBackBy(receiver.getExpression(), clientCallbacks)
      : undefined;
    if (handedBack !== undefined) {
      const opener = clientOriginOf(handedBack.holder);
      if (opener !== null && descriptorFor(opener.origin)?.package === handedBack.record.package) {
        return {
          origin: opener.origin,
          resolved,
          fromSource: true,
          ...(opener.statedIn === undefined ? {} : { statedIn: opener.statedIn }),
        };
      }
    }
    // A value a client of a described library handed back, the library not
    // installed: `client` of `await pool.connect()`, `db.collection('carts')`.
    // Read by the stated origin the brokers read it by (R212), the package alone.
    const fromClient = resolved === null ? clientHandedBackOrigin(receiver) : null;
    if (fromClient !== null && descriptorFor(fromClient) !== undefined) {
      return { origin: fromClient, resolved, fromSource: true, handedBack: true };
    }
    return { origin: resolved, resolved, fromSource: false };
  };

  /**
   * What a value that is itself a client comes from: the checker's answer where
   * a descriptor knows it, and what the source states where it does not. Asked
   * of the value a transaction was opened on, which is a client rather than a
   * delegate of one.
   */
  const clientOriginOf = (
    value: TsNode,
  ): { origin: TypeOrigin; statedIn?: SourceFile } | null => {
    const resolved = resolveOrigin(value);
    if (resolved !== null && descriptorFor(resolved) !== undefined) return { origin: resolved };
    const stated = statedOrigin(value);
    return stated !== null && descriptorFor(stated) !== undefined
      ? { origin: stated, statedIn: stated.statedIn }
      : null;
  };

  /**
   * The table a call names by a property of its receiver, as the library's
   * schema maps it.
   *
   * `prisma.user` is the delegate of `model User`, and the table is `users` when
   * the model says `@@map("users")`. The schema asked is the one governing the
   * file the client was stated in - the wrapper, where a schema sits beside the
   * client it generates - or, for a client the checker resolved, the file the
   * call is in. Where no schema is readable the call's own word stands.
   */
  const tableOfProperty = (
    descriptor: DbDescriptor | undefined,
    name: string,
    anchor: SourceFile,
  ): string => {
    if (descriptor === undefined) return name;
    return schemaTables.get(descriptor.package)?.(anchor, name) ?? name;
  };

  /** Whether a call is made on something the same library declares. */
  const madeOn = (call: CallExpression, pkg: string): boolean => {
    const callee = call.getExpression();
    const target = Node.isPropertyAccessExpression(callee) ? callee.getExpression() : callee;
    return descriptorFor(originOf(target).origin)?.package === pkg;
  };

  /**
   * What a call that takes its statement as text is: a statement to read, a
   * fragment of some other query, or not such a call at all (undefined).
   *
   * Where the call sits decides first. Handed to a call of the same library -
   * `.where(knex.raw('…'))`, `.update({ at: knex.raw('now()') })` - it is part of
   * that call's query, which is read on its own chain, and counting it again
   * would report one visit to the database as two. That holds even when the
   * fragment is a whole sub-select: it runs inside the query that took it.
   *
   * Where the call sits cannot say what a value kept in a variable becomes, so
   * the text decides next. A text no verb opens - `lower(email)`, `"${alias}".id`
   * - is not a statement wherever it is kept, and is counted, as a method that
   * touches no data is.
   *
   * What is left is a statement, read as a driver's query string is: one that
   * names no table is counted there, for every driver alike (R162), and one
   * whose text is computed gets the row that reader writes for computed SQL -
   * unless the library still names a table another way, when the call is read
   * as its other methods are (P126).
   */
  const statementOf = (
    call: CallExpression,
    method: string,
    descriptor: DbDescriptor,
  ): 'fragment' | { sql: SqlArgument; descriptor: DbDescriptor } | undefined => {
    const statement = statementMethods.get(descriptor.package)?.get(method);
    if (statement === undefined) return undefined;
    const sql = readSqlArgument(call.getArguments()[statement.argument]);
    if (statement.unreadFallsBack && !sql.complete) return undefined;
    const host = hostCallOf(call);
    if (host !== undefined && madeOn(host, descriptor.package)) return 'fragment';
    if (sql.text !== null && sqlOperation(sql.text) === null) return 'fragment';
    return {
      sql,
      descriptor: { ...descriptor, tableOverride: { kind: 'sql-parse', argIndex: statement.argument } },
    };
  };

  /**
   * Whether a call is the first link of a chain: made on a builder or a name,
   * not on what an earlier link of the same chain returned.
   */
  const isFirstLink = (receiver: TsNode): boolean => {
    const at = Node.isParenthesizedExpression(receiver) ? receiver.getExpression() : receiver;
    return !(Node.isCallExpression(at) && Node.isPropertyAccessExpression(at.getExpression()));
  };

  /** Whether an earlier link of the chain is a write of the same library. */
  const isOnWrite = (receiver: TsNode, descriptor: DbDescriptor): boolean => {
    let at = receiver;
    while (Node.isCallExpression(at)) {
      const callee = at.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) return false;
      if (operationOf(descriptor, callee.getName()) === 'write') return true;
      at = callee.getExpression();
    }
    return false;
  };

  /** The static calls into this repository's methods, gathered the first time a row asks (P88). */
  let drawn: ReturnType<typeof explainedByEdge> | undefined;
  const drawnCall = (): ReturnType<typeof explainedByEdge> => {
    drawn ??= explainedByEdge(ctx.builder.edges, (id) => ctx.builder.getNode(id), ctx.repo);
    return drawn;
  };

  const emitDb = (call: CallExpression, scope: Scope): boolean => {
    const { id: holderId, file, owner } = scope;
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return false;
    const receiver = callee.getExpression();
    const method = callee.getName();
    const { origin, resolved, fromSource, statedIn, handedBack } = originOf(receiver);
    const descriptor = descriptorFor(origin);
    // On a value handed back, whose class nothing states, only what the
    // library's description lists as touching data is a query: `client.query`
    // is, `client.release()` is not (R212).
    if (handedBack === true && descriptor !== undefined && operationOf(descriptor, method) === null) return false;

    // A data layer is something a class depends on. A call on `this` is a class
    // reaching into itself, which says nothing about whether what it stores can
    // be seen from outside.
    const layer =
      resolved?.isLocal === true && !Node.isThisExpression(receiver)
        ? dataLayerNameOf(resolved.declaration)
        : undefined;

    // A repository base named in the configuration only applies to what extends it.
    if (descriptor?.package === 'local' && origin?.package?.startsWith('local:') !== true) {
      return false;
    }

    const reading = readingFor(descriptor, origin);

    // `insert(archive).select(query)` is the insert, which is read at its own
    // link; the query it is handed is a call of its own (R253).
    if (descriptor !== undefined && reading?.filledBy === method && isOnWrite(receiver, descriptor)) return true;

    // A method that takes its statement as text, when the library has one: the
    // call is read as a driver's query is, or not read as a query at all.
    const statement = descriptor === undefined ? undefined : statementOf(call, method, descriptor);
    if (statement === 'fragment') {
      ctx.countExternalCall(`${origin?.package ?? descriptor?.package ?? 'unknown'}.${method}`);
      return true;
    }
    // A driver whose every query is a statement in its text reads that text
    // only off the calls its description lists: `pool.connect()`,
    // `client.release()`, `pool.end()` and `pool.on('error', …)` manage the
    // connection and touch no table, so they are counted rather than drawn as
    // a query whose text could not be read (R215).
    if (
      statement === undefined &&
      descriptor?.tableOverride?.kind === 'sql-parse' &&
      operationOf(descriptor, method) === null
    ) {
      ctx.countExternalCall(`${origin?.package ?? descriptor.package}.${method}`);
      return true;
    }

    let parsedTables: string[] | undefined;
    let parsedOp: 'read' | 'write' | 'delete' | null | undefined;
    // What the statement does beside that: `INSERT INTO a SELECT … FROM b` reads `b`.
    let beside: SqlQuery[] = [];
    const sql =
      statement?.sql ??
      (descriptor?.tableOverride?.kind === 'sql-parse'
        ? readSqlArgument(call.getArguments()[descriptor.tableOverride.argIndex])
        : undefined);
    if (sql !== undefined && namesNoTable(sql)) {
      // `SELECT 1`, `BEGIN`: read in full, and nothing in it to look for. Not a
      // query site, and not a failure either (R162).
      ctx.countExternalCall(`${origin?.package ?? descriptor?.package ?? 'unknown'}.${method}`);
      return true;
    }
    if (sql !== undefined) {
      // Only a whole statement is read. One whose tables are decided at run time
      // names none, and says so in the row the core writes for it.
      const whole = sql.complete ? sql.text : null;
      const [first, ...others] = whole === null ? [] : sqlQueries(whole);
      parsedTables = first?.tables ?? [];
      parsedOp = first?.op ?? null;
      beside = others;
    }

    // A library whose table is in an expression rather than in the types. The
    // locators say where to look; what comes back is either the name or the
    // fact that it was decided at run time, which is reported below rather than
    // guessed at. A statement names its tables in its text, and no locator is
    // asked.
    const isRead = descriptor === undefined || operationOf(descriptor, method) === 'read';
    const locatedInCall =
      reading === undefined || descriptor === undefined || statement !== undefined
        ? null
        : locateTableAt(call, (isRead ? undefined : reading.changeLocators) ?? reading.locators, {
            isOperation: (name) => operationOf(descriptor, name) !== null,
            ...(origin?.declaration === undefined ? {} : { typeDeclaration: origin.declaration }),
          });
    // Inside a class of a repository base, a query made through `this` whose
    // chain names nothing is on the class's own table: `this.coll().find()` in
    // `ProductRepository` is a query on what `ProductRepository` sets its table
    // property to. The chain is asked first, so a collection named outright
    // still wins (R165).
    const own =
      locatedInCall !== null || reading === undefined || statement !== undefined
        ? null
        : ownTableOf(call, receiver);
    const found = locatedInCall ?? own;
    const located = found?.name ?? null;
    // How the name was reached, when it was not in the chain itself: the field
    // a class sets for a base read without configuration, or a helper the chain
    // stepped into; and whether a field on the way may be assigned again (P88).
    const keyInferred = own !== null ? own.inferred : descriptor?.package === 'local' ? baseKeyOf(origin)?.inferred : undefined;
    const reach = found === null ? undefined : reachOf(call, found.expression, keyInferred);
    // A manager's call names its entity by the class it is handed, and the
    // class names the table: `manager.find(Rating, …)` (P88). A statement it is
    // handed names its own (P126).
    const naming = descriptor === undefined ? undefined : entityNamings.get(descriptor.package);
    const managerCall = naming !== undefined && origin !== null && naming.managers.has(origin.typeName);
    const entityClass =
      naming !== undefined &&
      managerCall &&
      statement === undefined &&
      descriptor !== undefined &&
      operationOf(descriptor, method) !== null
        ? entityClassAt(call, naming)
        : undefined;
    const entityArgTable =
      entityClass === undefined || naming === undefined ? null : entityTableName(entityClass, naming);
    // A repository base whose classes state their table is read from what they
    // state, ahead of its type argument, exactly as a described library whose
    // table is in an argument is (R165).
    const stated =
      descriptor?.package === 'local' && reading !== undefined
        ? { ...descriptor, tableOverride: { kind: 'string-arg', index: 0 } as const }
        : descriptor;
    const effective =
      statement !== undefined
        ? statement.descriptor
        : entityArgTable !== null && descriptor !== undefined
          ? { ...descriptor, tableOverride: { kind: 'entity-arg', index: 0 } as const }
          : reading === undefined || located !== null
            ? stated
            : (withoutOverride.get(descriptor?.package ?? '') ?? stated);
    // The type argument's class, read through its decorator the same way, so a
    // `Repository<Rating>` and `manager.find(Rating)` name one table (P88 D1).
    const entityTable =
      naming === undefined || entityArgTable !== null || statement !== undefined
        ? undefined
        : statedTableOfType(origin?.typeArgs[0], naming);

    const fromPackage = entityFromPackage(origin);
    const workspacePackage =
      origin?.isLocal === true ? workspacePackageOf(origin.declaration) : undefined;

    const classification = classifyDbCall({
      method,
      origin,
      ...(effective === undefined ? {} : { descriptor: effective }),
      receiverText: receiver.getText(),
      nameHints: dataNameHints,
      ...(fromSource ? { originFromSource: true } : {}),
      ...(fromPackage === undefined ? {} : { entityFromPackage: fromPackage }),
      ...(workspacePackage === undefined ? {} : { workspacePackage }),
      ...(parsedTables === undefined ? {} : { sqlTables: parsedTables }),
      ...(parsedOp === undefined ? {} : { sqlOp: parsedOp }),
      ...(Node.isPropertyAccessExpression(receiver)
        ? {
            receiverProp: tableOfProperty(
              descriptor,
              receiver.getName(),
              statedIn ?? call.getSourceFile(),
            ),
          }
        : {}),
      ...(located === null ? {} : { stringArg: located }),
      ...(entityArgTable === null || entityClass === undefined
        ? {}
        : { entityArg: { table: entityArgTable, declared: entityClass.getName() ?? entityArgTable } }),
      ...(entityTable === undefined ? {} : { entityTable }),
    });
    if (classification === null) {
      // A described handover made on something whose type the source erased:
      // not read, and said once per query, at the chain's first link (R163).
      const unstated =
        descriptor === undefined && isFirstLink(receiver)
          ? unconfirmedHandover(receiver, handovers)
          : undefined;
      if (unstated === undefined) return false;
      ctx.report({
        file,
        line: siteOf(ctx, call, file).line,
        reason: 'db-handover-unstated',
        hint: `\`${unstated.method}()\` is called on a value whose type is not stated, so whether it hands over ${unstated.yields.package} cannot be told. State the type of what it is called on, with an annotation or a cast, and the query is read.`,
        symbol: quoteOfQuery(call),
      });
      return true;
    }
    const site = siteOf(ctx, call, file);

    /** The row a classification asked for, wherever in this function it asked. */
    const reportUnresolved = (unresolved: { reason: string; hint: string }): void => {
      // A call into this repository's own repository, already drawn as a
      // static edge into the method where its queries are read: counted, and
      // not listed (P88 D3).
      if (unresolved.reason === 'db-receiver-name-only' && drawnCall()(holderId, file, site.line, method)) {
        ctx.countExplainedByEdge();
        return;
      }
      ctx.report({
        file,
        line: site.line,
        reason: unresolved.reason,
        hint: unresolved.hint,
        symbol: quoteOfQuery(call),
        // A receiver read by its name alone was either typed by nothing - and
        // the code says why - or typed by a class nobody named as data (P75).
        ...(unresolved.reason === 'db-receiver-name-only'
          ? causeMeta(whyUntyped(receiver) ?? { cause: 'data-layer-unnamed' })
          : {}),
      });
    };

    // Nothing to draw, which is not the same as nothing to say. A method a
    // described package does not use to touch data is counted and forgotten; a
    // receiver that only looked like a data layer because of its name gets the
    // row it always got, and no longer has to mint a node to carry it (R83).
    if (!classification.emit) {
      if (classification.unresolved === undefined) {
        ctx.countExternalCall(`${classification.package ?? 'unknown'}.${method}`);
      } else reportUnresolved(classification.unresolved);
      return true;
    }

    const id = makeLeafId('db_query', ctx.repo, file, site.line, site.column);

    // One node per visit to the database, and one count per node.
    //
    // A leaf is identified by where it is written, and every link of a chain is
    // written at the same place: `knex.select('id').from('users').first()`
    // holds two recognised operations that both land on this id. That the node
    // is one is right — it is one visit to the database — but it used to be
    // emitted twice, and the internal count of queries, which is what decides
    // whether to report a data layer nobody could read, counted the chain twice
    // (R49).
    //
    // What the node records is the outermost link, which is the one the walk
    // reaches first: in every one of these builders the chain is lazy, so the
    // call at the end of it is the one that goes to the database and the links
    // before it only describe what it will ask for. `first` on a chain that
    // began with `select` is the query; the `select` is how it was built.
    if (emitted.has(id)) return true;
    emitted.add(id);

    if (layer !== undefined) readAsData.add(layer);
    // A repository class that queries a driver itself is read, even though the
    // call that reaches it was not the query. What the graph loses in that case
    // is nothing: the operation hangs off the repository's own method.
    const ownLayer = owner === undefined ? undefined : dataLayerNameOf(owner);
    if (ownLayer !== undefined) readAsData.add(ownLayer);
    // Only for a write: a read cannot lose what a sender believed it saved, and
    // collecting a type nobody will ask about is a type in everybody's registry.
    //
    // And only where the type argument is the thing being stored. A connection
    // parameterised by the whole schema would otherwise register the schema as
    // the shape of every row written through it, which is the same fabrication
    // as reading it as a table, hidden in another field.
    //
    // And not for a statement, whose text says what it writes: the receiver's
    // type argument is the repository's entity, which the SQL need not touch.
    const entityArg =
      classification.op !== 'write' || statement !== undefined
        ? undefined
        : entityClass !== undefined && entityArgTable !== null
          ? entityClass.getType()
          : reading?.entityInTypeArgs !== false
            ? origin?.typeArgs[0]
            : undefined;
    // Lowered where a field on the way to the name may be assigned again (I4).
    const confidence = reach?.changeable === true ? 'heuristic' : classification.confidence;
    const entityTypeId = entityArg === undefined ? undefined : ctx.types.collectType(entityArg, call);
    ctx.builder.addNode({
      id,
      type: 'db_query',
      label: `${classification.op ?? 'access'} ${classification.table ?? '?'}`,
      repo: ctx.repo,
      file,
      line: site.line,
      meta: {
        op: classification.op,
        table: classification.table,
        tables: classification.tables,
        package: classification.package,
        method,
        receiver: quoteOfReceiver(call, 80),
        source: classification.source,
        ...(reach?.from === undefined || classification.table === null ? {} : { tableFrom: reach.from }),
        // A batch, or a write meant to run per item, for the loop around it
        // (P89). A manager is handed the entity class first, so its criteria
        // are one argument later than a repository's (P126).
        ...perItemMetaOf(descriptor, method, call, classification.op, {
          sql: sql?.complete === true ? sql.text : null,
          leading: managerCall && statement === undefined ? 1 : 0,
        }),
        ...(classification.entityType === undefined || statement !== undefined
          ? {}
          : { entityType: classification.entityType }),
        // The document this call writes, recorded in the registry so that
        // whoever asks what a write stores can read its fields. Without it the
        // answer depended on the schema happening to be on a boundary for some
        // other reason, which is not a fact about the write at all (R30).
        //
        // Beside `entityType` rather than inside it, because `entityType` is
        // the declared name only when a wrapper suffix was stripped off it.
        // `Repository<OrderEntity>` and `Repository<Order>` are the same fact
        // about the same write, and recording the document for the first and
        // not the second is why a project that does not suffix its entities
        // was told `unknown` for every field a validation pipe strips (R48).
        ...(entityTypeId === undefined ? {} : { entityTypeId }),
      },
    });
    scope.ensure();
    ctx.builder.addEdge({
      from: holderId,
      to: id,
      type: 'calls',
      confidence,
      file,
      line: site.line,
    });

    const joinTables = (from: string, tables: readonly string[], known: Confidence): void => {
      for (const table of tables) {
        const tableId = makeTableId(ctx.repo, table);
        ctx.builder.addNode({ id: tableId, type: 'table', label: table, repo: ctx.repo });
        ctx.builder.addEdge({ from, to: tableId, type: 'queries', confidence: known, file, line: site.line });
      }
    };
    joinTables(id, classification.tables, confidence);

    // A query of its own for what the statement does beside that (R253), so
    // that a table it only reads is not said to be written. Its id is the one
    // of the call with `@2` after it, as the Python reader writes it. What a
    // loop around the call says is on the first alone: the statement is sent once.
    beside.forEach((query, at) => {
      const besideId = `${id}@${at + 2}`;
      const known = fromSource || query.op === null ? 'heuristic' : 'static';
      const [table = null] = query.tables;
      ctx.builder.addNode({
        id: besideId,
        type: 'db_query',
        label: `${query.op ?? 'access'} ${table ?? '?'}`,
        repo: ctx.repo,
        file,
        line: site.line,
        meta: {
          op: query.op,
          table,
          tables: query.tables,
          package: classification.package,
          method,
          receiver: quoteOfReceiver(call, 80),
          source: classification.source,
        },
      });
      ctx.builder.addEdge({ from: holderId, to: besideId, type: 'calls', confidence: known, file, line: site.line });
      joinTables(besideId, query.tables, known);
    });

    if (classification.unresolved !== undefined) reportUnresolved(classification.unresolved);

    // A query in the graph whose table is not. The query itself stays — losing
    // the whole call because one of its two facts could not be read is what a
    // tool that stays silent about what it did not understand does — and the row
    // says which fact is missing, so a reader can see the difference between a
    // table nothing touches and a table nothing could name.
    // Once per query, not once per link: the chain was settled above, so this
    // is reached by the one call the node was recorded for.
    //
    // Every such query and not only a builder's. A described library that keeps
    // its entity in a type argument loses the name too — when the argument is
    // the generic parameter of a data layer written generically, and now also
    // when it resolves to a declaration in `node_modules` rather than in this
    // repository (R83) — and said nothing at all about it. A node with no table
    // and no row is the one shape this pass must not produce, because it is
    // invisible to `doctor` and therefore to everybody. Guarded on there being
    // no row already, so the queries that carry their own reason keep it.
    if (classification.table === null && classification.unresolved === undefined) {
      // Inside a configured base whose classes state their table, a query has
      // no one table: it runs for every class extending the base, and each call
      // through one of them is recorded with that class's table. That is the
      // reader describing a fact, not a gap anybody can close (R165).
      const generic = configuredBaseAround(call);
      ctx.report({
        file,
        line: site.line,
        reason: 'dynamic-table-name',
        ...(generic === undefined ? {} : { level: 'info' as const }),
        hint:
          generic === undefined
            ? unreadTableHint(quoteOfQuery(call, 40), origin, call)
            : `${generic} declares this query for every class that extends it; the table is each class's own, and is recorded at each call made through one of them.`,
        symbol: quoteOfQuery(call),
      });
    }
    return true;
  };

  /** Calls a description matched, whose untyped-receiver rows go once the pass is done (P121). */
  const describedCalls = new Set<string>();

  /**
   * The library descriptor that reads a call as a query on its own, by name,
   * where one does: what a compiled pattern matching the same call is
   * shadowed by (P121).
   */
  const builtInDbReading = (call: CallExpression): string | undefined => {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return undefined;
    const descriptor = descriptorFor(originOf(callee.getExpression()).origin);
    if (descriptor === undefined || operationOf(descriptor, callee.getName()) === null) return undefined;
    return `the ${descriptor.package} descriptor`;
  };

  /**
   * A call to a function the configuration names under `adapters.db.tables`:
   * one query of the table its argument names, drawn as any other query is
   * (P37). Taken before the libraries' own reading, because the configuration
   * is the project saying what the call is. A table the argument does not name
   * as a string keeps the query and gets the ordinary row.
   */
  const emitConfigured = (call: CallExpression, scope: Scope): boolean => {
    const described = ctx.config.adapters.db.tables;
    if (described.length === 0) return false;
    const matches = configuredAccessesOf(call, described, exported);
    if (matches.length === 0) return false;
    const { id: holderId, file } = scope;
    const site = siteOf(ctx, call, file);
    // A description written by hand wins over a compiled pattern, and two
    // patterns on one call are ambiguous (P121). A pattern on a call a
    // library's own descriptor already reads is shadowed by it: the library
    // is read, as it would be with no pattern at all.
    const at = { file, line: site.line, symbol: quoteOf(call.getExpression()) };
    const choice = precedenceOf(matches, (match) => match.access.describedBy);
    const found = choice.chosen[0];
    const builtIn = found?.access.describedBy === undefined ? undefined : builtInDbReading(call);
    for (const row of precedenceRows(
      builtIn === undefined ? choice : { chosen: [], shadowed: [found?.access.describedBy as string], ambiguous: [] },
      at,
      builtIn ?? 'a function described under adapters.db.tables',
    )) {
      ctx.report(row);
    }
    if (found === undefined || builtIn !== undefined) return false;
    describedCalls.add(describedCallKey(file, site.line, call));
    const id = makeLeafId('db_query', ctx.repo, file, site.line, site.column);
    if (emitted.has(id)) return true;
    emitted.add(id);
    const tables = found.table === null ? [] : [found.table];
    ctx.builder.addNode({
      id,
      type: 'db_query',
      label: `${found.op ?? 'access'} ${found.table ?? '?'}`,
      repo: ctx.repo,
      file,
      line: site.line,
      meta: {
        op: found.op,
        table: found.table,
        tables,
        package: found.access.package ?? 'local',
        method: found.access.name,
        receiver: quoteOf(call.getExpression(), 80),
        source: 'configured',
        ...(found.access.describedBy === undefined ? {} : { describedBy: found.access.describedBy }),
      },
    });
    scope.ensure();
    ctx.builder.addEdge({ from: holderId, to: id, type: 'calls', confidence: DECLARED_CONFIDENCE, file, line: site.line });
    for (const table of tables) {
      const tableId = makeTableId(ctx.repo, table);
      ctx.builder.addNode({ id: tableId, type: 'table', label: table, repo: ctx.repo });
      ctx.builder.addEdge({ from: id, to: tableId, type: 'queries', confidence: DECLARED_CONFIDENCE, file, line: site.line });
    }
    if (found.table === null) {
      ctx.report({
        file,
        line: site.line,
        reason: 'dynamic-table-name',
        hint: `The table ${found.access.name} touches is argument ${String(found.access.table)}, and it is not a literal or a constant here, so it cannot be read. Name it directly, or annotate the call.`,
        symbol: quoteOf(call.getExpression()),
      });
    }
    return true;
  };

  const emitCache = (call: CallExpression, holder: Holder): boolean => {
    const { id: holderId, file } = holder;
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return false;
    const origin = resolveTypeOrigin(callee.getExpression());
    if (origin?.package == null || !CACHE_PACKAGES.includes(origin.package)) return false;

    const method = callee.getName();
    // The receiver says the call reaches the library; it does not say the method
    // does. `cache.hasOwnProperty('status')` was recorded as a cache operation on
    // the key `status`, because an unrecognised method is ordinary here - a client
    // declares hundreds of commands and `other` is the honest answer for the ones
    // no table names. A name the language gives every value is the one case where
    // it is not (R130).
    if (isUniversalMethod(method)) return false;
    const op = CACHE_OPS.get(method.toLowerCase()) ?? 'other';
    const [keyArg] = call.getArguments();
    const key = keyArg === undefined ? undefined : evaluateExpression(keyArg);

    let keyPattern: string | null = null;
    if (key?.resolved === true && typeof key.value === 'string') keyPattern = key.value;
    else if (keyArg !== undefined && Node.isTemplateExpression(keyArg)) {
      const head = keyArg.getHead().getLiteralText();
      keyPattern =
        head === ''
          ? null
          : head + keyArg.getTemplateSpans().map((span) => `*${span.getLiteral().getLiteralText()}`).join('');
    }

    const site = siteOf(ctx, call, file);
    const id = makeLeafId('cache_op', ctx.repo, file, site.line, site.column);
    ctx.builder.addNode({
      id,
      type: 'cache_op',
      label: `${op} ${keyPattern ?? '?'}`,
      repo: ctx.repo,
      file,
      line: site.line,
      meta: { op, keyPattern, package: origin.package, method },
    });
    holder.ensure();
    ctx.builder.addEdge({
      from: holderId,
      to: id,
      type: 'caches',
      confidence: keyPattern === null ? 'heuristic' : 'static',
      file,
      line: site.line,
    });
    if (keyPattern === null) {
      ctx.report({
        file,
        line: site.line,
        reason: 'dynamic-cache-key',
        hint: 'The key is built at run time. A literal prefix would make the pattern visible.',
        symbol: quoteOfQuery(call),
      });
    }
    return true;
  };

  /**
   * The parameter a request's verb comes from, when it is not written at the
   * call: `fetch(url, { method })` inside a client that takes the verb as an
   * argument writes one request for every verb it will ever send, so the verb
   * is only real at the call sites, exactly like the address (P91: read at
   * each caller by the core's one walk, `verbAlong` / `verbsAtCallers`).
   */
  const verbParameterAt = (call: CallExpression, init: TsNode | undefined): ParameterDeclaration | undefined => {
    const written = init === undefined ? call.getArguments()[1] : init;
    const settings = written === undefined ? undefined : deref(written);
    if (settings === undefined || !Node.isObjectLiteralExpression(settings)) return undefined;
    return verbParameterOf(settings.getProperty('method'));
  };

  /**
   * The options member a request's verb is read from with a default, when it
   * is read that way (R179): `const method = options?.method || 'POST'` into
   * `fetch(url, { method })`, decided at each caller as a verb parameter is.
   */
  const optionVerbAt = (call: CallExpression, init: TsNode | undefined): OptionVerb | undefined => {
    const written = init === undefined ? call.getArguments()[1] : init;
    const settings = written === undefined ? undefined : deref(written);
    if (settings === undefined || !Node.isObjectLiteralExpression(settings)) return undefined;
    return optionVerbOf(settings.getProperty('method'));
  };

  /**
   * The binding a worker's request goes through, when it goes through one
   * (P91): `env.CATALOG.fetch(input, init)`, `this.env.CATALOG.fetch(…)`,
   * `c.env.CATALOG.fetch(…)`. A binding is a property of the environment the
   * platform hands the worker; the request reaches whichever worker the
   * deployment binds the name to, at the path of `input`, whatever host it
   * names. Recognised by the receiver's type (`Fetcher`), or, where the types
   * are not installed, by the shape alone - an upper-case property of an
   * `env` - which the linker holds to the bindings the repository declares.
   */
  const bindingOf = (callee: TsNode): { binding: string; typed: boolean } | undefined => {
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'fetch') return undefined;
    const receiver = callee.getExpression();
    if (!Node.isPropertyAccessExpression(receiver)) return undefined;
    const holder = receiver.getExpression();
    const env = Node.isIdentifier(holder) ? holder.getText() : Node.isPropertyAccessExpression(holder) ? holder.getName() : undefined;
    if (env !== 'env') return undefined;
    const type = receiver.getType();
    const named = type.getSymbol()?.getName() ?? type.getAliasSymbol()?.getName();
    if (named === 'Fetcher' || /^Fetcher\b/.test(type.getText(receiver))) return { binding: receiver.getName(), typed: true };
    const untyped = type.isAny() || type.isUnknown() || type.getText(receiver) === 'any';
    return untyped && /^[A-Z][A-Z0-9_]*$/.test(receiver.getName()) ? { binding: receiver.getName(), typed: false } : undefined;
  };

  /**
   * Whether `$fetch` is the framework's own: the global Nitro and Nuxt hand a
   * server (P263), declared nowhere in the repository, or imported from the
   * framework's own modules.
   */
  const isFrameworkFetch = (callee: TsNode): boolean => {
    if (!Node.isIdentifier(callee) || callee.getText() !== '$fetch') return false;
    const from = importedFrom(callee);
    if (from !== undefined) return ['ofetch', '#imports', 'nitropack', 'nitro', 'nuxt', 'nuxt/app', '#app'].includes(from) || from.startsWith('nitropack/');
    return isGlobal(callee);
  };

  /**
   * Whether a file is one a Nitro server runs (P263): in a Nuxt application,
   * one under a `server/` folder (its own or a layer's); the rest of it is
   * the browser's, read by the browser reader, and runs on the server only
   * as a page rendered there. A repository that is no Nuxt application is
   * all server.
   */
  const nuxtApplication = NUXT_CONFIG_NAMES.some((name) => existsSync(join(ctx.repoDir, name)));
  const isNitroServerFile = (call: CallExpression): boolean =>
    !nuxtApplication || /(?:^|\/)server\//.test(relative(ctx.repoDir, call.getSourceFile().getFilePath()).split(sep).join('/'));

  /** Whether an identifier is a global: declared nowhere in the repository (a parameter named `fetch` is a framework's own, P263). */
  const isGlobal = (identifier: TsNode): boolean =>
    (identifier.getSymbol()?.getDeclarations() ?? []).every((declaration) => {
      const path = declaration.getSourceFile().getFilePath();
      return path.includes('/node_modules/') || !isBelowDir(path, ctx.repoDir);
    });

  /** Whether a call reaches the network, and where its address sits. */
  const recogniseHttp = (call: CallExpression): { method: string; urlIndex: number; binding?: { binding: string; typed: boolean }; client?: HostlessClient } | null => {
    const callee = call.getExpression();

    const binding = bindingOf(callee);
    if (binding !== undefined) return { method: 'GET', urlIndex: 0, binding };

    if (Node.isIdentifier(callee) && callee.getText() === 'fetch') {
      // The platform's own, unless the code declares the name: SvelteKit's `load({ fetch })` resolves a path itself.
      return { method: 'GET', urlIndex: 0, ...(isGlobal(callee) ? { client: 'originless' as const } : {}) };
    }
    // `const send = this.http ?? fetch; send(url)` — a transport a test can
    // swap, falling back to the platform's. The binding is still fetch, and
    // every call through it is a request.
    if (Node.isIdentifier(callee) && isFetchAlias(callee)) {
      return { method: 'GET', urlIndex: 0, client: 'originless' };
    }
    // Nitro's and Nuxt's `$fetch` on the server, and ofetch's own (P263): an
    // address and the request's settings, its verb `method`. A base written
    // in the settings is one the reader does not follow, so the call is not
    // read. Nitro's own hands a path to its routes in process; ofetch
    // imported is the platform's fetch underneath.
    if ((isFrameworkFetch(callee) || (Node.isIdentifier(callee) && callee.getText() === 'ofetch' && importedFrom(callee) === 'ofetch')) && isNitroServerFile(call)) {
      if (writesBase(call.getArguments()[1])) return null;
      return { method: 'GET', urlIndex: 0, client: callee.getText() === '$fetch' && importedFrom(callee) !== 'ofetch' ? 'in-process' : 'originless' };
    }
    if (Node.isPropertyAccessExpression(callee)) {
      const origin = resolveTypeOrigin(callee.getExpression());
      if (origin?.package == null || !HTTP_PACKAGES.includes(origin.package)) return null;
      const method = HTTP_METHODS.get(callee.getName().toLowerCase());
      return method === undefined ? null : { method, urlIndex: 0 };
    }
    // `this.getFetcher()(url, init)` — a client that picks its own transport at
    // run time still ends at something shaped exactly like fetch, and the type
    // says so even though the name no longer does.
    if (Node.isCallExpression(callee) && returnsResponse(callee)) {
      return { method: 'GET', urlIndex: 0 };
    }
    return null;
  };

  /**
   * The verb a request states itself, where it is made: `fetch(url, { method:
   * 'PUT' })`, or a client method named for its verb, `axios.delete(url)`.
   *
   * When a caller is credited with the request, this is still its verb (R161):
   * the caller only filled in part of the address. `settings` says the verb was
   * read out of the request's own settings, which also carry its body, so the
   * caller's second argument is neither.
   */
  const statedVerbOf = (
    call: CallExpression,
    recognised: string,
    init: TsNode | undefined,
  ): { verb: string; settings: boolean } | undefined => {
    if (recognised === 'GET') {
      const settings = init === undefined ? call.getArguments()[1] : deref(init);
      const stated = verbInSettings(settings, true);
      if (stated !== undefined) return { verb: stated, settings: true };
    }
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return undefined;
    // `get` is a verb and `request` is not: only a name that is its own verb
    // states one, and `fetch` only defaults to GET.
    const name = callee.getName().toLowerCase();
    return HTTP_METHODS.get(name) === name.toUpperCase()
      ? { verb: recognised, settings: false }
      : undefined;
  };

  /** The verb a wrapper's own name gives away, for a request made through one. */
  const verbOfSite = (site: TsNode): string | undefined => {
    if (!Node.isCallExpression(site)) return undefined;
    const callee = site.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return undefined;
    return HTTP_METHODS.get(callee.getName().toLowerCase());
  };

  /** The method node a call sits inside, when it sits inside one this repo owns. */
  /**
   * The bodies this pass reads, by the node each one is, so that a caller of a
   * wrapper written in a function rather than a method has a holder too: a
   * module of functions calling `request({ url })` is how most code that is
   * not a class makes its requests (P269). Read once, the first time a caller
   * is asked for.
   */
  let bodies: Map<TsNode, Holder> | undefined;
  const bodyHolding = (site: TsNode): Holder | undefined => {
    bodies ??= new Map([...scopesOf(ctx)].map((scope) => [scope.body, scope] as const));
    // From the site itself: the call an arrow answers with is its whole body,
    // `export const productsV1 = () => readProducts('/v1')` (P318).
    for (let at: TsNode | undefined = site; at !== undefined && !Node.isSourceFile(at); at = at.getParent()) {
      const holder = bodies.get(at);
      if (holder !== undefined) return holder;
    }
    return undefined;
  };

  /**
   * The holder of a caller a request is credited to. `functions` lets a caller
   * outside a class method be one: asked only for a request whose address is
   * not read where it is made, which is the browser reader's rule for the same
   * question - a request read in place, `/api/things/${id}`, stays where it is
   * read in both readers, and one read only at its callers, `${url}?…`, goes
   * to them in both (P269).
   */
  const ownerOf = (site: TsNode, functions = false): Holder | undefined => {
    // However that method was written: the loop below reads a field-method's
    // body, so asking only for a declared one here would drop what it found.
    const declaration = enclosingMethod(site);
    // A method of an object rather than of a class is a function's body like
    // any other, held by whatever the walk below holds it under.
    if (declaration === undefined || !Node.isClassLikeDeclarationBase(declaration.getParent())) {
      return functions ? bodyHolding(site) : undefined;
    }
    const methodId = ctx.methodIdOf(declaration);
    if (methodId === undefined || !ctx.builder.has(methodId)) return undefined;
    return {
      id: methodId,
      file: ctx.fileOf(declaration),
      ensure: () => {
        ctx.ensureMethodNode(declaration);
      },
    };
  };

  /** The dotted keys this repository's settings factories build, read the first time one is asked for. */
  let loadedMap: Map<string, LoadedSetting> | undefined;
  const loadedSettingOf = (key: string): LoadedSetting | undefined => {
    if (!key.includes('.')) return undefined;
    loadedMap ??= loadedSettings(repoFiles());
    return loadedMap.get(key);
  };

  /**
   * The query among a request's options (P256): the first of `params`,
   * `searchParams` and `query` an object written in place holds - axios,
   * got and ky, and ofetch - its keys where an object is written there and
   * its type either way. `unread` where the options are handed by a name.
   */
  const queryAmong = (args: readonly TsNode[]): QueryRead => {
    for (const argument of args) {
      if (!Node.isObjectLiteralExpression(argument)) return Node.isIdentifier(argument) || Node.isPropertyAccessExpression(argument) ? { unread: true } : {};
      for (const key of QUERY_OPTIONS) {
        const property = argument.getProperty(key);
        const written = property === undefined ? undefined : Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
        if (written === undefined) continue;
        const type = ctx.types.collectType(written.getType(), written);
        // `query: new URLSearchParams({ status })`, or a name holding one filled in by calls (P258).
        const built = builtQueryOf(written, QUERY_BUILDERS);
        if (built !== undefined) return fromBuilt(built, type);
        const keys = writtenKeysOf([written]);
        return { type, ...(keys === undefined ? {} : { keys }) };
      }
    }
    return {};
  };

  /**
   * The names of the headers among a request's settings written in place: an
   * object, or `Headers` built by calls (P258); `unread` where they are
   * written and cannot be read (P262).
   */
  const headersAmong = (args: readonly TsNode[]): readonly string[] | 'unread' | undefined => {
    for (const argument of args) {
      if (!Node.isObjectLiteralExpression(argument)) continue;
      const property = argument.getProperty('headers');
      if (property === undefined) continue;
      const written = Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
      return (written === undefined ? undefined : writtenHeaderNames(written, [PLATFORM_HEADERS])) ?? 'unread';
    }
    return undefined;
  };

  /** What the client a request is made through adds to its headers (P265), read once for the repository. */
  const clientHeadersOf = serverClientHeaders(() => [...repoFiles()], (node) => resolveTypeOrigin(node)?.package ?? undefined);

  /**
   * A request's own headers and its client's together (P265): the names of
   * both, and `unread` where either may carry ones nothing here reads. A set
   * a client's function writes in place of the request's own replaces them.
   */
  const headersWith = (own: readonly string[] | 'unread' | undefined, client: ClientHeaders | undefined): { keys?: readonly string[]; unread?: true } => {
    const replaced = client?.replaces === true;
    const keys = [...(Array.isArray(own) && !replaced ? own : []), ...(client?.keys ?? [])];
    const unread = (own === 'unread' && !replaced) || client?.unread === true;
    if (own === undefined && keys.length === 0) return unread ? { unread: true } : {};
    return { ...(keys.length === 0 && unread ? {} : { keys: [...new Set(keys)].sort() }), ...(unread ? { unread: true as const } : {}) };
  };

  /**
   * The query a wrapper writes into the request it makes for its callers
   * (P258): the keys it writes itself, and what it spreads or hands on from
   * a parameter of its own, read at the caller along the calls the address
   * came out through. `query: { ...query, tenant }` is the caller's keys and
   * `tenant`; anything else spread in leaves the query unread.
   */
  const wrapperQuery = (inner: { readonly call: CallExpression; readonly hops: readonly CallExpression[] }): QueryRead => {
    const handedOn = (node: TsNode): QueryRead | undefined => {
      const declaration = Node.isIdentifier(node) ? node.getSymbol()?.getDeclarations()[0] : undefined;
      if (declaration === undefined || !Node.isParameterDeclaration(declaration)) return undefined;
      const argument = argumentAlong(declaration, inner.hops);
      // Not handed: the caller writes no query there.
      if (argument === undefined) return { keys: [] };
      if (argument === null) return { unread: true };
      const built = builtQueryOf(argument, QUERY_BUILDERS);
      if (built !== undefined) return fromBuilt(built);
      const keys = writtenKeysOf([argument]);
      return keys === undefined ? { unread: true } : { keys };
    };
    for (const argument of inner.call.getArguments().slice(1)) {
      if (!Node.isObjectLiteralExpression(argument)) continue;
      for (const key of QUERY_OPTIONS) {
        const property = argument.getProperty(key);
        const written = property === undefined ? undefined : Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
        if (written === undefined) continue;
        const through = handedOn(written);
        if (through !== undefined) return through;
        const built = builtQueryOf(written, QUERY_BUILDERS);
        if (built !== undefined) return fromBuilt(built);
        if (!Node.isObjectLiteralExpression(written)) return { unread: true };
        let read: QueryRead = { keys: [] };
        for (const each of written.getProperties()) {
          if (Node.isSpreadAssignment(each)) {
            read = bothQueries(read, handedOn(each.getExpression()) ?? fromBuilt({ unread: true }));
            continue;
          }
          const name = each.getSymbol()?.getName();
          read = bothQueries(read, name === undefined || name === '' ? { unread: true } : { keys: [name] });
        }
        return read;
      }
    }
    return {};
  };

  /**
   * Records one outgoing request.
   *
   * `site` is the call the request is attributed to, which is not always the
   * call that reaches the network: a request made inside a shared client belongs
   * to whoever asked for it, since that is where the address, the verb and the
   * response type are actually known.
   */
  const recordHttp = (
    site: CallExpression,
    written: UrlInfo,
    method: string | null,
    owner: Holder,
    options: RecordOptions = {},
  ): void => {
    const { init, readsSite = true, binding, body: handed, describedBy, stated, inner, address, client } = options;
    // What a caller hands a wrapper may be anything, and no address.
    const asked = inner === undefined ? quoteOfRequest(site) : quoteOf(site, 80);
    // A request through a binding names a host the platform ignores: the
    // binding is where it goes (P91).
    const info: UrlInfo = binding === undefined ? written : { ...written, host: null, baseUrlEnv: null };

    // A second argument can carry the method for a generic request. `null`
    // is a verb a caller hands in that nothing can read (P91): the request is
    // recorded, and joins nothing until the verb is read.
    let verb = method;
    // True when the second argument turned out to be a request's settings
    // rather than its body — `fetch(url, { method, headers, body })`. Its keys
    // are not the keys of anything sent, and recording them as such would let
    // `method` and `headers` stand for what a call puts on the wire.
    let secondIsSettings = false;
    if (verb === 'GET' && readsSite) {
      const stated = verbInSettings(init === undefined ? site.getArguments()[1] : deref(init));
      if (stated !== undefined) {
        verb = stated;
        secondIsSettings = init === undefined;
      }
    }

    const [typeArgument] = site.getTypeArguments();
    const responseType =
      typeArgument === undefined ? null : ctx.types.collectAnswer(typeArgument.getType(), site);
    // The second argument is a body only when it is nothing else. A settings
    // object declares the settings' type, and `RequestInit` read as the body of
    // `fetch(url, { method: 'PUT' })` named a type nothing sends.
    // A body the wrapper's settings say comes from one of its parameters is
    // the argument handed for it, wherever it sits (P128); the site's second
    // argument is the body only for a wrapper that does not say.
    const bodyAtSite = handed === undefined && readsSite && init === undefined && !secondIsSettings;
    const bodyArgument = handed !== undefined ? (handed ?? undefined) : bodyAtSite ? site.getArguments()[1] : undefined;
    // The type the site's own callee declares for it, where it hands it as an
    // argument of its own: the same declared answer a second argument gets.
    const bodyAt = bodyAtSite ? 1 : bodyArgument === undefined ? -1 : site.getArguments().indexOf(bodyArgument);
    const declaredBodyWide = bodyAt < 0 ? undefined : declaredParameterType(site, bodyAt, ctx.checker);
    const declaredBody =
      declaredBodyWide !== undefined && bodyArgument !== undefined
        ? narrowUnionByLiteral(declaredBodyWide, bodyArgument)
        : declaredBodyWide;
    // A declared type says what a call is permitted to send; the keys of an
    // object written in the source say what it does send, and reporting the
    // permission as the act named keys no call there writes (R34). The type
    // stays the declared one — it is the better answer for what each field is —
    // and the keys are recorded beside it.
    const carries = verb === 'POST' || verb === 'PUT' || verb === 'PATCH';
    const writtenBody = carries ? writtenBodyOutward(bodyArgument) : [];
    const bodyKeys = writtenKeysOf(writtenBody);
    const bodyFrom: BodyRead =
      bodyKeys !== undefined
        ? writtenBody.length === 1
          ? 'literal'
          : 'literals'
        : declaredBody !== undefined
          ? 'type'
          : 'value';
    const bodyType = !carries
      ? null
      : declaredBody !== undefined
        ? ctx.types.collectType(declaredBody, site)
        : bodyArgument === undefined
          ? null
          : ctx.types.collectType(bodyArgument.getType(), bodyArgument);

    // The query a `GET` writes among the options the call is handed (P256),
    // for a route that assembles its input from it.
    // A wrapper's own query beside its caller's, and a query built into the address (P258).
    const atSite: QueryRead = verb === 'GET' && readsSite ? queryAmong(site.getArguments().slice(1)) : {};
    const wrapped: QueryRead = verb === 'GET' && inner !== undefined && inner.call !== site ? wrapperQuery(inner) : {};
    const builtIn = verb === 'GET' && address !== undefined ? builtQueryInAddress(address, QUERY_BUILDERS) : undefined;
    const query = bothQueries(bothQueries(atSite, wrapped), builtIn === undefined ? {} : fromBuilt(builtIn));
    const queryInAddress = builtIn !== undefined && query.keys !== undefined;
    // The headers the settings written at the site write, for a procedure whose input takes them (P258).
    const ownHeaders = readsSite ? headersAmong(init === undefined ? site.getArguments().slice(1) : [init]) : undefined;
    // With the ones its client adds (P265): the client of the call that reaches the network.
    const network = inner?.call ?? site;
    const headers = headersWith(ownHeaders, clientHeadersOf(network));
    // The headers the caller reads off the answer, where the request is made where it is read (P265).
    const callee = network.getExpression();
    // The framework's injected client answers with an observable, the others with a promise.
    const observed = Node.isPropertyAccessExpression(callee) && resolveTypeOrigin(callee.getExpression())?.package === '@nestjs/axios';
    const answerHeaders = network === site ? responseHeadersRead(site, observed ? 'observable' : 'promise') : undefined;

    const place = siteOf(ctx, site, owner.file);
    const id = makeLeafId('http_out', ctx.repo, owner.file, place.line, place.column);
    // Where the base comes from beyond its key (P77): the variable of the
    // environment a settings factory reads it from, and what the code falls
    // back to without it, kept as an address and nothing more.
    const loaded = info.baseUrlEnv === null ? undefined : loadedSettingOf(info.baseUrlEnv);
    const fallback = info.baseUrlDefault ?? loaded?.otherwise;
    const baseUrlDefault = fallback === undefined ? undefined : addressOnly(fallback);
    // Where the fallback is written, when it is not where the request is.
    // A chain of `||` written in a constants module is that module's (P296).
    const writtenIn = info.baseUrlDefault !== undefined ? info.baseUrlDefaultFile : loaded?.file;
    const writtenAt = baseUrlDefault === undefined || writtenIn === undefined ? undefined : relative(ctx.repoDir, writtenIn).split(sep).join('/');
    const defaultFrom = writtenAt === owner.file ? undefined : writtenAt;
    // The variable each later setting of a chain or a condition's branches
    // is built from, as the first's is (P313).
    const laterVariables = Object.fromEntries(
      info.baseUrlEnv === null
        ? []
        : [...new Set([...(info.baseUrlAlso ?? []), ...(info.baseUrlEither ?? [])])].flatMap((key) => {
            const variable = key === info.baseUrlEnv ? undefined : loadedSettingOf(key)?.variable;
            return variable === undefined || variable === key ? [] : [[key, variable]];
          }),
    );
    // Which application this request is written in, asked of the file through
    // the one function every browser reader asks too, so the two halves' readings
    // of one call cannot disagree about it (R136). A map keyed by declaration
    // answers nothing, and the request then carries nothing, as it did.
    const application = applicationOfFile(ctx.meta, owner.file);
    ctx.builder.addNode({
      id,
      type: 'http_out',
      label: `${verb ?? '?'} ${info.path ?? info.url ?? '?'}`,
      repo: ctx.repo,
      file: owner.file,
      line: place.line,
      meta: {
        method: verb,
        url: info.url,
        path: info.path,
        baseUrlEnv: info.baseUrlEnv,
        ...(loaded?.variable === undefined || loaded.variable === info.baseUrlEnv ? {} : { baseUrlVariable: loaded.variable }),
        ...(Object.keys(laterVariables).length === 0 ? {} : { baseUrlVariables: laterVariables }),
        ...(baseUrlDefault === undefined ? {} : { baseUrlDefault }),
        ...(defaultFrom === undefined ? {} : { baseUrlDefaultFrom: defaultFrom }),
        ...(info.baseUrlEnv === null || info.baseUrlAlso === undefined ? {} : { baseUrlAlso: info.baseUrlAlso }),
        ...(info.baseUrlEnv === null || info.baseUrlEither === undefined ? {} : { baseUrlEither: info.baseUrlEither }),
        ...(info.baseUrlEnv === null || info.baseUrlAlsoTiers === undefined ? {} : { baseUrlAlsoTiers: info.baseUrlAlsoTiers }),
        ...(info.basePathDropped === undefined ? {} : { [BASE_PATH_DROPPED_META]: info.basePathDropped }),
        ...(info.baseUnread === undefined ? {} : { [BASE_UNREAD_META]: info.baseUnread }),
        responseType,
        bodyType,
        ...(bodyType === null ? {} : { bodyFrom }),
        ...(bodyKeys === undefined ? {} : { bodyKeys }),
        ...(query.type === undefined ? {} : { queryType: query.type }),
        ...(query.keys === undefined ? {} : { queryKeys: query.keys }),
        ...(query.unread === true ? { queryUnread: true } : {}),
        ...(queryInAddress ? { queryInAddress: true } : {}),
        ...(headers.keys === undefined ? {} : { headerKeys: headers.keys }),
        ...(headers.unread === true ? { headersUnread: true } : {}),
        ...(answerHeaders === undefined || answerHeaders.keys.length === 0 ? {} : { responseHeaderKeys: answerHeaders.keys }),
        ...(answerHeaders?.unread === true ? { responseHeadersUnread: true } : {}),
        ...(info.host === null ? {} : { host: info.host }),
        ...(application === undefined ? {} : { application }),
        ...(binding === undefined ? {} : { binding: binding.binding, ...(binding.typed ? {} : { bindingTyped: false }) }),
        ...(describedBy === undefined ? {} : { describedBy }),
        ...hostlessMark(client, info),
      },
    });
    owner.ensure();
    ctx.builder.addEdge({
      from: owner.id,
      to: id,
      type: 'calls',
      // A path in place of the last part of a setting is taken to be behind a slash (R248).
      confidence: info.path === null || verb === null || stated === true || info.basePathDropped === 'last' ? 'heuristic' : 'static',
      file: owner.file,
      line: place.line,
    });

    // Only where the address was read: one that was not already has its row,
    // and the annotation that fixes it states the verb too.
    if (verb === null && info.path !== null) {
      ctx.report({
        file: owner.file,
        line: place.line,
        reason: 'api-method-dynamic',
        hint: 'The verb is handed in by the caller and is not a literal, a const or an enum member here. Write it as one, or annotate the call with @CallsService.',
        symbol: asked,
      });
    }

    if (info.host !== null) {
      const apiId = makeExternalApiId(info.host);
      ctx.builder.addNode({
        id: apiId,
        type: 'external_api',
        label: info.host,
        repo: ctx.repo,
        meta: { host: info.host },
      });
      ctx.builder.addEdge({
        from: id,
        to: apiId,
        type: 'calls',
        confidence: 'static',
        file: owner.file,
        line: place.line,
      });
    }

    if (info.path === null) {
      ctx.report({
        file: owner.file,
        line: place.line,
        reason: 'dynamic-http-url',
        hint: 'The address is built at run time. Annotate the call with the service and route it reaches.',
        symbol: asked,
      });
    } else if (info.host !== null && (info.path === UNREAD_SPAN || info.path.startsWith(`/${UNREAD_SPAN}`))) {
      // `'https://shop.example' + path` where no caller hands the path in a
      // form that is read (P308): the host is known and the path is not,
      // which is no request to the host's root; nor is a path opened by a
      // value that is no port, `https://shop.example${x}/orders` (P312).
      ctx.report({
        file: owner.file,
        line: place.line,
        reason: 'dynamic-http-url',
        message: `The path after ${info.host} is a value nothing here reads, and no caller hands it one that is read.`,
        hint: 'Call the function with the path written out, or annotate the call with the service and route it reaches.',
        symbol: asked,
      });
    }
    if (info.portWithoutColon !== undefined) ctx.report(portWithoutColonRow(info.portWithoutColon, owner.file, place.line, asked));
  };

  /** Whether a body carries `@CallsService` or `@flowatlas-calls`, which say where its requests go. */
  const annotatedCalls = (holder: Holder): boolean => {
    const scope = holder as Partial<Scope>;
    const declaration = scope.method ?? scope.fn?.declaration;
    if (declaration === undefined) return false;
    const decorated = Node.isMethodDeclaration(declaration) && declaration.getDecorators().some((decorator) => decorator.getName() === 'CallsService');
    return decorated || jsDocCallsMarkers(declaration).length > 0;
  };

  const emitHttp = (call: CallExpression, holder: Holder): boolean => {
    const recognised = recogniseHttp(call);
    if (recognised === null) return false;
    const written = call.getArguments()[recognised.urlIndex];
    if (written === undefined) return false;
    const request = recognised.urlIndex === 0 ? requestParts(written) : undefined;
    const urlArg = request?.url ?? written;

    // The address is not always written where the request is made. A shared
    // client knows the base and takes the path as a parameter, so the request
    // belongs to whoever asked for it; recording it here instead would leave
    // one dead end standing in for every caller.
    const here = analyzeUrl(urlArg, { whole: true });
    // An annotation on the body says where its requests go, and it says it of
    // this body: a request it holds stays here for the annotation to answer,
    // whoever calls it (P269).
    const annotated = annotatedCalls(holder);
    const split = annotated || isReadable(urlArg) ? undefined : splitAtParameterIn(urlArg, settingReader);
    const through = { ...(recognised.binding === undefined ? {} : { binding: recognised.binding }), ...(recognised.client === undefined ? {} : { client: recognised.client }) };
    const stated = statedVerbOf(call, recognised.method, request?.init);
    const verbParameter = stated === undefined ? verbParameterAt(call, request?.init) : undefined;
    const optionVerb = stated === undefined && verbParameter === undefined ? optionVerbAt(call, request?.init) : undefined;
    // The verb a caller decides along the calls the address came out through:
    // one it hands in, or one its options write or leave to the default (R179).
    const verbAlongHops = (hops: readonly CallExpression[]): string | null | undefined =>
      verbParameter !== undefined
        ? verbAlong(verbParameter, hops)
        : optionVerb !== undefined
          ? optionVerbAlong(optionVerb, hops)
          : undefined;
    // The body a wrapper is handed, read at each caller along the same calls
    // as the address and the verb (P128).
    const bodyParameter = bodyParameterOf(call, request?.init);
    const bodyAlong = (hops: readonly CallExpression[]): Pick<RecordOptions, 'body'> =>
      bodyParameter === undefined ? {} : { body: argumentAlong(bodyParameter, hops) ?? null };
    if (split !== undefined) {
      // A caller is drawn on only where its argument leaves the address at
      // least as sure as the request states it here: `bot${token}` with a
      // token nobody can read stays the helper's static request.
      const forwarding = forwardNoWorse(forwardedFrom(split.parameter, undefined, split.member), {
        here: { owner: holder, info: here },
        at: (hop) => {
          // A function is a caller for a path not read here, and for a host
          // not read here either, `http://localhost:${port}/health` (P318).
          const owner = ownerOf(hop.site, here.path === null || !wasRead(here.path) || (here.host?.includes(UNREAD_SPAN) ?? false));
          if (owner === undefined || !Node.isCallExpression(hop.site)) return undefined;
          return { owner, info: composeAddress(analyzeUrl(hop.argument), split, hop.argument) };
        },
        sureness: ({ info }) => surenessOf(info),
      });
      // The branches of the helper this request is written under, where they
      // test what a caller hands it (P401): a caller that does not take the
      // branch does not make this request, and one whose argument is not read
      // makes a request whose verb is not known.
      const branches = branchTestsOf(call);
      for (const { site, reading, hops } of forwarding.callers) {
        if (!Node.isCallExpression(site)) continue;
        const taken = branches.length === 0 ? true : takenAlong(call, branches, hops);
        if (taken === false) continue;
        // What the request states is the request's; a caller's argument, and
        // then its name, only stand in for a verb the request leaves open.
        // Read along the calls the address came out through, so the verb and
        // the address are the same caller's (P91).
        const along = verbAlongHops(hops);
        const verb = stated?.verb ?? (along === undefined ? (verbOfSite(site) ?? recognised.method) : along);
        // Where the caller is the one handing the verb in, its arguments are
        // the wrapper's - a verb, a path, a body - and its second is not the
        // body; where a wrapper of its own settled the verb on the way out
        // (`post(path, body)` into `request('POST', path, body)`), the
        // caller's are that wrapper's, and its second is (P91). Either way a
        // body the request's settings take from a parameter is read along
        // the hops instead (P128).
        const handedHere = along !== undefined && verbAlongHops(hops.slice(0, -1)) === undefined;
        // A verb chosen by a branch this caller's argument does not settle is not known (P401):
        // the request is recorded with none, and joins nothing until it is read.
        const chosen = taken === 'unread' && testsAVerb(branches) ? null : verb;
        recordHttp(site, reading.info, chosen, reading.owner, {
          readsSite: stated?.settings !== true && !handedHere,
          ...through,
          ...bodyAlong(hops),
          inner: { call, hops },
        });
      }
      // A caller through an interface this method implements, or one whose
      // argument says less than the request does here, is answered by the
      // request written here (R158).
      if (!forwarding.here) return true;
    }

    // The address is read here and the verb is a parameter: one request per
    // caller, each with the verb it hands in (P91). A caller nobody can name,
    // or none at all, leaves the request here with its verb unread. Where the
    // address could not be read either, a verb per caller would only be more
    // requests nothing can join, and the one request stays here, unread.
    if (verbParameter !== undefined && (here.path === null || annotated)) {
      recordHttp(call, here, null, holder, { init: request?.init, ...through });
      return true;
    }
    if (verbParameter !== undefined) {
      const callers = verbsAtCallers(verbParameter);
      let unnamed = callers.undecided || callers.calls.length === 0;
      for (const { site, verb, hops } of callers.calls) {
        const owner = ownerOf(site);
        if (owner === undefined) {
          unnamed = true;
          continue;
        }
        recordHttp(site, here, verb, owner, { readsSite: false, ...through, ...bodyAlong(hops), inner: { call, hops } });
      }
      if (unnamed) recordHttp(call, here, null, holder, { init: request?.init, ...through });
      return true;
    }

    // A body written in the request's own settings is what it sends:
    // `fetch(url, { method: 'POST', body: JSON.stringify(order) })` (P131).
    const bodyHere = bodyWrittenIn(request?.init ?? call.getArguments()[1]);
    recordHttp(call, here, recognised.method, holder, {
      init: request?.init,
      ...through,
      ...(bodyHere === undefined ? {} : { body: bodyHere }),
      address: urlArg,
    });
    return true;
  };

  /**
   * A request through a client the configuration describes under
   * `adapters.http.clients`, or a pattern compiles into one (P121): recorded
   * where it is made, with the verb, address and body the description says
   * where to find. A call the reader's own clients recognise is theirs.
   */
  const emitDescribedClient = (call: CallExpression, scope: Scope): boolean => {
    const { clients } = ctx.config.adapters.http;
    if (clients.length === 0) return false;
    const site = siteOf(ctx, call, scope.file);
    const at = { file: scope.file, line: site.line, symbol: quoteOf(call.getExpression()) };
    const decided = describedRequestOf(call, clients, at, recogniseHttp(call) === null ? undefined : 'the built-in reading of the request');
    for (const row of decided.rows) ctx.report(row);
    const { request } = decided;
    if (request === undefined) return false;
    describedCalls.add(describedCallKey(scope.file, site.line, call));
    recordHttp(call, analyzeUrl(request.url ?? call, { whole: true }), request.verb, scope, {
      readsSite: false,
      body: request.body ?? null,
      ...(request.client.describedBy === undefined ? {} : { describedBy: request.client.describedBy }),
      ...(request.evidence === 'stated' ? { stated: true } : {}),
    });
    return true;
  };

  /**
   * Every body whose calls are read, and the node each one's leaves hang off.
   *
   * Classes first, and then the functions, so that a graph reads in the order
   * it always has.
   *
   * The functions are the point. This walk used to be the methods of the
   * indexed classes and nothing else, so a query written in a module-level
   * function — the shape most TypeScript that is not Nest is written in —
   * produced no node at all: not an unresolved row, not a dynamic-table
   * report, nothing (R52). Two fixtures were bent around that limit and a real
   * drizzle repository read as a project with no data layer, because its data
   * layer is a module of exported functions.
   *
   * Three sources, because there are three ways a body of this repository can
   * be written: a method, a function declared at the top of a module (which
   * covers `function list()` and `const list = () => …` alike), and a function
   * written in place where an entry point was registered, which the entries
   * pass has already named. A function declared inside one of those is not a
   * fourth: the walk of a body reads what is nested in it.
   *
   * Unreached is not the same as unwritten, which is why a body is read whether
   * or not anything calls it. A method holding a query is already read that
   * way — the class index holds every class in the repository — and a function
   * that no entry point reaches still says what it does to the database.
   */
  /** The files of this repository, which is what both walks below read. */
  const repoFiles = function* (): Generator<SourceFile> {
    for (const source of ctx.project.getSourceFiles()) {
      const path = source.getFilePath();
      // A file of an installed package, or of another repository read into the
      // same project, is not this repository's to answer for.
      // Compared spelled either way: the compiler names files with forward
      // slashes on Windows too, and the repository's directory has backslashes (P199).
      if (path.includes('/node_modules/') || !isBelowDir(path, ctx.repoDir)) continue;
      yield source;
    }
  };


  /** A body of its own, read as a scope: what a walk of a module's own statements leaves to it. */
  const opensOwnBody = (node: TsNode): boolean =>
    Node.isFunctionDeclaration(node) ||
    Node.isFunctionExpression(node) ||
    Node.isArrowFunction(node) ||
    Node.isMethodDeclaration(node) ||
    Node.isClassDeclaration(node) ||
    Node.isClassExpression(node);

  /**
   * A query written where there is no body to hang it off.
   *
   * Everything a body can be is walked above, which leaves the statements of a
   * module itself: `const rows = await db.select().from(orders)` at the top
   * level of a file runs once at import and belongs to no function anybody can
   * name. There is nothing to attach a leaf to, so the answer is a row saying
   * the query is there and why it is not in the graph — which is the whole
   * difference between this and what the reader used to do with a function,
   * which was to say nothing at all (R52).
   *
   * Recognised by the descriptor alone rather than by the full classification:
   * what is being reported is that a call was skipped, and the package and the
   * method name settle that much without reading the table out of it.
   */
  const reportModuleLevel = (source: SourceFile, file: string): void => {
    // A body of its own, read as a scope above. `forEachDescendant` never
    // visits the node it was called on, so a statement that is itself a
    // function has to be turned away here rather than in the walk below.
    const isBody = opensOwnBody;

    for (const statement of source.getStatements()) {
      if (isBody(statement)) continue;
      statement.forEachDescendant((node, traversal) => {
        if (isBody(node)) {
          traversal.skip();
          return;
        }
        if (!Node.isCallExpression(node)) return;
        const callee = node.getExpression();
        if (!Node.isPropertyAccessExpression(callee)) return;
        const { origin } = originOf(callee.getExpression());
        const descriptor = descriptorFor(origin);
        if (descriptor === undefined || operationOf(descriptor, callee.getName()) === null) return;
        const site = siteOf(ctx, node, file);
        ctx.report({
          file,
          line: site.line,
          reason: 'db-call-at-module-level',
          hint: 'The query runs when the module is imported, so there is no function or method to record it under. Move it into one to make it visible.',
          symbol: quoteOfQuery(node),
        });
      });
    }
  };

  for (const source of repoFiles()) reportModuleLevel(source, ctx.fileOf(source));

  for (const scope of scopesOf(ctx)) {
    forEachCall(scope.body, (call) => {
      const expression = call as unknown as CallExpression;
      if (emitConfigured(expression, scope)) return;
      if (emitDescribedClient(expression, scope)) return;
      if (emitDb(expression, scope)) return;
      if (emitCache(expression, scope)) return;
      emitHttp(expression, scope);
    }, scope.leaveOut);

    scope.body.forEachDescendant((node, traversal) => {
      if (Node.isClassDeclaration(node) || Node.isClassExpression(node) || scope.leaveOut?.has(node) === true) {
        traversal.skip();
        return;
      }
      if (
        Node.isCallExpression(node) ||
        Node.isPropertyAccessExpression(node) ||
        Node.isElementAccessExpression(node)
      ) {
        emitConfig(node, scope);
      }
    });
  }

  // The settings a module reads in its own statements, outside every body (P401),
  // after the bodies, so a key a body reads is recorded as that body's.
  for (const source of repoFiles()) {
    const file = ctx.fileOf(source);
    for (const statement of source.getStatements()) {
      if (opensOwnBody(statement)) continue;
      statement.forEachDescendant((node, traversal) => {
        if (opensOwnBody(node)) {
          traversal.skip();
          return;
        }
        if (Node.isCallExpression(node) || Node.isPropertyAccessExpression(node) || Node.isElementAccessExpression(node)) {
          emitConfig(node, { file });
        }
      });
    }
  }

  // A place the calls reader could not follow is followed now: a description
  // said what the call is (P121).
  withdrawDescribedCalls(ctx.builder, describedCalls);

  // Silence is an answer, and on a data layer it is usually the wrong one. A
  // repository whose store nothing recognises answers every question with half
  // a map and says nothing about the half that is missing, which is the one
  // failure this tool must not have.
  for (const [name, seen] of dataLayers) {
    if (readAsData.has(name)) continue;
    const named = seen.chain.some((link) => localBaseClasses.includes(link));
    ctx.report({
      file: seen.file,
      line: seen.line,
      reason: 'db-layer-unread',
      message:
        seen.workspacePackage === undefined
          ? `${name} reads as a data layer, and nothing was read through it.`
          : `${name}, which the workspace package ${seen.workspacePackage} declares, reads as a data layer, and nothing was read through it.`,
      hint: named
        ? `${name} is already named under adapters.db.localBaseClasses, so the methods called on it are not among the operations of the local-base descriptor.`
        : `Add ${JSON.stringify(name)} to adapters.db.localBaseClasses in flowatlas.config.json, so calls through it are recorded as data access.`,
      symbol: name,
      adapter: 'local-base',
    });
  }

  // A database this repository is known to use, and not one query anywhere.
  // Nothing here is named like a data layer either, so this is the one case
  // that rests on the manifest rather than on what the code is called.
  const declaredDb = ctx.adapters.db.filter((adapter) => adapter.descriptor.package !== 'local');
  if (emitted.size === 0 && dataLayers.size === 0 && declaredDb.length > 0) {
    const names = declaredDb.map((adapter) => adapter.name).join(', ');
    ctx.report({
      file: 'package.json',
      line: 1,
      reason: 'db-package-unread',
      message: `The ${names} adapter applies to this repository and found no data operation in it.`,
      hint: 'If the data layer is a class of this repository, add its base class to adapters.db.localBaseClasses in flowatlas.config.json; if it is another library, add a descriptor for it in adapters-db.',
      symbol: names,
    });
  }
};

export const leavesPass: NestExtractorPass = definePass('leaves', extractLeaves);
