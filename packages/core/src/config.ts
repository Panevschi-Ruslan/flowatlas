import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { isUniversalMethod } from './adapters/db.js';
import { idWithoutCredentials, valueWithoutCredentials } from './address-credentials.js';
import { ConfigInvalidError, ConfigNotFoundError } from './errors.js';
import { expandGlob } from './glob.js';
import { isWithinDir } from './ids.js';
import { checkoutTopOf } from './upward-walk.js';
import { ENTRY_KINDS } from './model/nodes.js';
import { requestReadingSchema } from './request.js';
import { ruleSchema, rulesSettingsSchema } from './rule-config.js';
import { rememberServices } from './submodules.js';
import { boundWalksAt } from './workspace.js';

export const CONFIG_FILENAME = 'flowatlas.config.json';
export const DEFAULT_OUTPUT = '.flowatlas';
export const DEFAULT_TYPE_MAX_DEPTH = 3;

/**
 * What a service whose source nobody here has is called.
 *
 * A word about where the facts came from rather than about what the service is
 * built on, because that is all anybody here knows about it: nothing was read,
 * so there is no framework to name. Module-local on purpose — it is a value
 * this schema fills in and reports print, never something to branch on. What a
 * reader downstream actually wants to know is whether `document` is set, which
 * is the fact rather than a word chosen to stand for it.
 */
const DECLARED_SERVICE_TYPE = 'declared';

/**
 * Where the source of an uninstalled package may be read from (P78): `true`
 * for the configured repositories and the directories directly under the
 * configuration, `"services"` for the configured repositories alone, `false`
 * for nowhere.
 */
const packageSourcesSchema = z.union([z.boolean(), z.literal('services')]);

/**
 * One end of the project: a repository, or a document standing in for one.
 *
 * `type` is an open string on purpose: the core must not know the names of the
 * frameworks it can be pointed at. The command line and the extractors own the
 * list of values they understand.
 *
 * `document` is the one exception to that, and its `kind` is a document format
 * rather than a framework. A service named this way has no source anybody here
 * can read — a payment provider, another team's repository, something written in
 * another language — and the document is the only statement of its routes, its
 * channels and its shapes there is.
 *
 * This project deleted `@flowatlas-hole`, an annotation whose purpose was to
 * accept a claim nothing could check, and the argument for deleting it was that
 * a checked way of saying the same thing already existed: the code the
 * annotation described sat in the same file, so the tool could go and read it
 * instead of being told. A document is not that. There is no source to read and
 * therefore no checked alternative, and the choice here is not between a claim
 * and a reading — it is between a claim and silence. Silence is what the tool
 * did before: the call was counted as third party and the question stopped
 * there, which was honest and answered nothing.
 *
 * What keeps this from being the annotation again is that nothing produced from
 * a document is ever presented as read. Every end of it is named as declared
 * wherever it is reported, in prose and in `--format json` alike, and `doctor`
 * says when the document last changed relative to the commits — because a stale
 * document is a wrong answer wearing a confident face, and that is the one
 * failure this way in can have.
 */
const serviceEntrySchema = z.strictObject({
  name: z.string().min(1),
  /**
   * Path to the repository, relative to the configuration file, or absolute.
   *
   * Absent for a declared service, where the directory holding the document
   * stands in for it: everything downstream asks a service where it lives, and
   * a document that lives somewhere is a truer answer than none.
   */
  repo: z.string().min(1).optional(),
  /**
   * The document that declares this service, and which format it is written in.
   *
   * Two fields rather than one key per format, because "which format is this"
   * is a question with exactly one right number of answers. A second scalar
   * beside `openapi` would have it answered here, again wherever a build asks
   * whether a service is declared, and a third time wherever a reader is
   * chosen — three places to keep in step, and the format is not even the part
   * that differs most between two documents.
   *
   * `kind` is an open string for the same reason `type` is: the core must not
   * hold the list of things it can be pointed at. The kinds that exist are the
   * keys of the reader lookup, which is where a document is actually read, and
   * an unknown one is refused there by name.
   */
  document: z
    .strictObject({
      kind: z.string().min(1),
      path: z.string().min(1),
      /**
       * The services of the document this one answers, where it declares
       * several: a `.proto` file every service of a repository shares, of
       * which this service implements one (P274). Every one where absent.
       */
      services: z.array(z.string().min(1)).min(1).optional(),
    })
    .optional(),
  /**
   * The older spelling of a document, which is `document.kind: 'openapi'`.
   *
   * Kept working because configurations in the wild are written by hand and a
   * key that silently stops being read is the worst kind of breaking change:
   * the build succeeds and the service quietly has no routes. Normalised into
   * `document` below, so nothing downstream ever asks this question twice. It
   * survives on the parsed service for one purpose only — naming the key the
   * file actually used when a path turns out not to be a file.
   */
  openapi: z.string().min(1).optional(),
  /**
   * API documents the repository commits by hand (P195), each compared with
   * the one written from its code by `flowatlas contracts` and `flowatlas
   * spec --against`. Unlike `document`, nothing is taken from them: the code
   * is read, and the document is checked against it. `path` is relative to
   * the configuration file; `application` names the address space it
   * describes when the service has more than one.
   */
  apiDocuments: z
    .array(z.strictObject({ kind: z.string().min(1), path: z.string().min(1), application: z.string().min(1).optional() }))
    .optional(),
  type: z.string().min(1).optional(),
  /** Environment variables that hold this service's own base URL. */
  baseUrlEnv: z.array(z.string().min(1)).optional(),
  /**
   * Requests whose base nobody can read from the code and which go to this
   * service (R245): an address kept in a database, or handed in. Each entry
   * names the requests by the service that makes them, by file (a path from
   * its directory, or a glob) and by what the code calls the address (`url`,
   * `this.baseUrl`); a request every given key fits is joined here, as
   * declared. Only a request that is unread is asked: this never overrules an
   * address the code says.
   */
  baseUrlAt: z
    .array(
      z
        .strictObject({ service: z.string().min(1).optional(), file: z.string().min(1).optional(), variable: z.string().min(1).optional() })
        .refine(({ file, variable }) => file !== undefined || variable !== undefined, { message: 'Name the file, the variable, or both.' }),
    )
    .optional(),
  /** Settings keys a frontend reads its API base URL from. */
  apiBaseEnv: z.array(z.string().min(1)).optional(),
  /**
   * Hosts this service is reached at, as `host` or `host:port`: what a base
   * address read from a repository's files is matched against (P77), beside
   * the service's own name and what its files say it is reached at.
   */
  hosts: z.array(z.string().min(1)).optional(),
  /**
   * Other names this service is known by (P91): the short name an annotation
   * uses for it, the name its worker is deployed under. A name written here
   * is the service, wherever a service is named - an annotation, a service
   * binding, `apiTarget` - and must be unique across every name and alias.
   * Matched exactly: `catalog` is never taken for `catalog-api` unless it is
   * written down, because a prefix would join the wrong service the day a
   * second one starts with the same word.
   */
  aliases: z.array(z.string().min(1)).optional(),
  /**
   * Names a rule can select this service by (P114): `frontend`, `edge`,
   * `domain:payments`. A tag is a name only; nothing is inferred from it.
   */
  tags: z.array(z.string().min(1)).optional(),
  /**
   * What a software catalogue says of this service and the code cannot (P119):
   * who owns it, where in its life it is, which system it belongs to, a line
   * about it, and the address of its repository. `flowatlas export` writes
   * these as they are and writes `unknown` for an owner or lifecycle nobody
   * gave; none of them is ever guessed from the code.
   */
  catalog: z
    .strictObject({
      owner: z.string().min(1).optional(),
      lifecycle: z.string().min(1).optional(),
      system: z.string().min(1).optional(),
      description: z.string().min(1).optional(),
      /** The repository's address (`https://…/tree/main/`), for `backstage.io/source-location`. */
      sourceUrl: z.string().min(1).optional(),
    })
    .optional(),
  /**
   * Which service answers each of those keys, by name.
   *
   * A frontend's settings key names one backend, and only the project knows
   * which: two services may serve the same route, and guessing between them
   * would draw an edge to a service the browser never reaches.
   */
  apiTarget: z.record(z.string().min(1), z.string().min(1)).optional(),
  /** Path to a tsconfig, when it is not the one at the repository root. */
  tsconfig: z.string().min(1).optional(),
  /**
   * Directories named like tests (`fixtures`, `e2e`, `test`, …) that hold code
   * the application runs, relative to the service's directory. Every other one
   * is left out, and reported as `test-directory-skipped`.
   */
  readTestDirectories: z.array(z.string().min(1)).optional(),
  /**
   * Which git submodules below the service are part of it (R233), by path
   * relative to the service's directory: `part` reads one as a plain folder of
   * the service, `apart` leaves it out. One not named here is part of the
   * service unless it is certainly an application of its own, and a row says so
   * of each left out. A submodule that is a service of the configuration is
   * read as that service, whatever is said here.
   */
  submodules: z.record(z.string().min(1), z.enum(['part', 'apart'])).optional(),
  /**
   * Whether a reader's built-in declaration shapes stand in for packages this
   * service does not have installed. Overrides the project-wide setting of the
   * same name; on unless one of the two says `false`.
   */
  builtInShapes: z.boolean().optional(),
  /**
   * Shape files this service reads beside the project's (P78): paths or globs
   * of `.d.ts` files, relative to the configuration, each holding
   * `declare module '<package>' { ... }` blocks. Added to the project-wide list,
   * never in place of it.
   */
  shapes: z.array(z.string().min(1)).optional(),
  /**
   * Pattern files this service reads beside the project's (P121), as paths
   * or globs relative to the configuration. Added to the project-wide list,
   * never in place of it.
   */
  patterns: z.array(z.string().min(1)).optional(),
  /**
   * Whether an import of a package that is not installed is read from that
   * package's source when a repository of the project is that package (P78).
   * Overrides the project-wide setting of the same name.
   */
  packageSources: packageSourcesSchema.optional(),
  /** Entry file where global wrapping is installed, when there is one. */
  bootstrap: z.string().min(1).optional(),
  /**
   * How this service's infrastructure is read, where its ways in are declared
   * there rather than in its source.
   *
   * `vars` chooses the variable files a deployment is read with, in the order
   * they apply, relative to the service's directory. A repository commonly keeps
   * one file per environment, and a name that one of them spells one way and
   * another spells another way is not a name until somebody says which
   * environment is meant: without a choice it is reported, never picked.
   *
   * A word about what is being chosen rather than the tool that reads it,
   * because this schema names no technology (I1); the reader that understands
   * variable files is the one that reads them.
   *
   * `options` are the values a deployment is run with that no file holds: what
   * a command line would pass as a stage, a region or a context value (P57).
   * Without one, a reader takes what the deployment's own files fall back to,
   * and otherwise says the value is not read.
   */
  infra: z
    .strictObject({
      vars: z.array(z.string().min(1)).default([]),
      options: z.record(z.string().min(1), z.string()).optional(),
    })
    .optional(),
});

/** The directory part of a configured path, in the spelling it was written in. */
const directoryOf = (path: string): string => {
  const cut = path.replace(/\\/g, '/').lastIndexOf('/');
  return cut <= 0 ? '.' : path.slice(0, cut);
};

/**
 * A service entry, with what a declared one leaves out filled in.
 *
 * Filled in here rather than left optional because every reader downstream asks
 * a service for its directory and its type, and making those two questions
 * answerable only sometimes would push the same branch into every one of them
 * for no gain. A declared service lives in the directory its document is in,
 * and is of the type that says nothing was read.
 */
/**
 * The document a service was declared by, whichever key said so.
 *
 * The one place the two spellings meet, so that everything downstream asks one
 * question and gets one answer.
 */
const documentOf = (service: {
  document?: { kind: string; path: string };
  openapi?: string;
}): { kind: string; path: string } | undefined =>
  service.document ?? (service.openapi === undefined ? undefined : { kind: 'openapi', path: service.openapi });

export const serviceConfigSchema = serviceEntrySchema
  .superRefine((service, ctx) => {
    if (service.document !== undefined && service.openapi !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['document'],
        message: 'a service is declared by one document: write document, not openapi as well.',
      });
      return;
    }
    if (documentOf(service) !== undefined && service.apiDocuments !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['apiDocuments'],
        message: 'a service declared by a document has no code to compare a document with: apiDocuments needs a repo.',
      });
      return;
    }
    const sources = [service.repo, documentOf(service)].filter((each) => each !== undefined);
    if (sources.length === 1) return;
    ctx.addIssue({
      code: 'custom',
      path: ['repo'],
      message:
        sources.length === 0
          ? 'a service needs either a repo to read or a document to take the word of.'
          : 'a service has either a repo or a document, not both: source that can be read is read.',
    });
  })
  .transform((service) => ({
    ...service,
    ...(documentOf(service) === undefined ? {} : { document: documentOf(service) }),
    repo: service.repo ?? directoryOf((documentOf(service) as { path: string }).path),
    type: service.type ?? DECLARED_SERVICE_TYPE,
  }));

const adapterNamesSchema = z.array(z.string().min(1));

/**
 * Where a name is written, described in configuration.
 *
 * The same vocabulary the descriptions shipped with the tool are written in, and
 * the same type they use, so a project describing its own bus can say everything
 * a built-in description can say. An index alone could only reach a name written
 * as one plain argument, which is the one shape a large application does not
 * write: the name is a property of an options object, or the receiver is the
 * channel and the name was stated once on the class behind it.
 */
const nameLocatorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('argument'), index: z.number().int().min(0) }),
  z.strictObject({
    kind: z.literal('argument-property'),
    index: z.number().int().min(0),
    key: z.string().min(1),
    otherwise: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    kind: z.literal('chain-call'),
    method: z.string().min(1),
    index: z.number().int().min(0),
  }),
  z.strictObject({ kind: z.literal('chain-root-argument'), index: z.number().int().min(0) }),
  z.strictObject({ kind: z.literal('receiver') }),
  z.strictObject({ kind: z.literal('receiver-type') }),
  z.strictObject({ kind: z.literal('base-constructor-argument'), index: z.number().int().min(0) }),
  z.strictObject({
    kind: z.literal('provider-decorator'),
    decorator: z.string().min(1),
    index: z.number().int().min(0),
  }),
  z.strictObject({
    kind: z.literal('argument-path'),
    index: z.number().int().min(0),
    /** Properties from the argument inwards; `*` is every element of an array. */
    path: z.array(z.string().min(1)).min(1),
  }),
  z.strictObject({
    kind: z.literal('argument-tree'),
    index: z.number().int().min(0),
    /** The key every node of the tree names its address under (P286). */
    key: z.string().min(1),
    /** The key a node keeps the nodes under it in. */
    children: z.string().min(1),
    /** Where the trees are in the argument, `*` for each of a list; the argument itself by default. */
    path: z.array(z.string().min(1)).optional(),
  }),
  z.strictObject({
    kind: z.literal('constructed-argument-path'),
    /** The class whose construction is an argument of the call. */
    class: z.string().min(1),
    /** Properties from the constructor's argument inwards; `*` is every element. */
    path: z.array(z.string().min(1)),
    /** Which argument of the constructor the path starts in. The first by default. */
    index: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    kind: z.literal('origin-call-argument'),
    /**
     * The call, on the same receiver or from the same module, whose result a
     * value this call is handed was read off: `create`, for a `start` handed
     * `run.id` where `const run = await create(...)`. Followed within one body,
     * through `const` bindings only (R171).
     */
    call: z.string().min(1),
    /** Properties from that call's argument inwards; empty is the argument itself. */
    path: z.array(z.string().min(1)),
    /** Which argument of that call the path starts in. The first by default. */
    index: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    kind: z.literal('receiver-constructed-path'),
    /** The class the receiver is constructed from, in the call or in a `const` before it (P52). */
    class: z.string().min(1),
    /** Properties from the constructor's argument inwards; `*` is every element. */
    path: z.array(z.string().min(1)),
    /** Which argument of the constructor the path starts in. The first by default. */
    index: z.number().int().min(0).optional(),
  }),
  z.strictObject({
    kind: z.literal('receiver-registry-key'),
    /** The class every entry of the registry is constructed from, with its own key (P267). */
    class: z.string().min(1),
    /** Which argument of the constructor is the key. The first by default. */
    index: z.number().int().min(0).optional(),
  }),
]);

/**
 * A value a call must write somewhere for a description to apply to it (P121).
 *
 * A description says where the parts of a call are; a pattern written as code
 * also says what some of them are: `$API.call('POST', $URL)` is a request only
 * where the first argument is `'POST'`. The place is a locator, so the two
 * vocabularies stay one, and the value is read as any name is - a literal, a
 * constant, an enum member. A call that writes anything else there, or nothing,
 * is not the call described, which is different from a call whose name could
 * not be read.
 */
const conditionSchema = z.strictObject({
  at: nameLocatorSchema,
  equals: z.union([z.string(), z.number(), z.boolean(), z.null()]),
});

/** Every condition a description applies under; absent applies everywhere it matched. */
const whereSchema = z.array(conditionSchema).min(1).optional();

/**
 * The pattern rule a description was compiled from, `pattern:<id>` (P121).
 *
 * Written by the pattern compiler and copied onto every node the description
 * draws as `meta.describedBy`, so a graph says why a node exists. A description
 * written by hand leaves it out; where both kinds match one call, the one
 * without it wins.
 */
const describedBySchema = z.string().min(1).optional();

/** A regular expression, refused here rather than when the first call is read. */
const patternSchema = z.string().min(1).refine((source) => {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}, 'not a regular expression');

/**
 * One part of an address written in several, described in configuration.
 *
 * Either a word every address starts with, or a place the call writes the part,
 * with what it is when nothing is written there and the longer spellings it may
 * be written inside. The parts are joined with `/` into the channel's name, so a
 * description of a bus of one's own lands on the same node as a description of
 * the library it wraps, when both say the same parts.
 */
const addressPartSchema = z.union([
  z.strictObject({ literal: z.string().min(1) }),
  z.strictObject({
    at: z.array(nameLocatorSchema).min(1),
    absent: z.string().min(1).optional(),
    forms: z.array(patternSchema).min(1).optional(),
  }),
]);

/**
 * A call shape that publishes to a channel, described in configuration.
 *
 * A project with its own message bus has no library for an adapter to detect,
 * so this is how it describes one: which type the call is made on, which method
 * publishes, and which arguments carry the channel and the payload. Data, not
 * code, so the core still knows nothing about the bus behind it.
 */
export const customProducerSchema = z.strictObject({
  /**
   * Type the call is made on. A list, because the same bus is often reached
   * through an interface at one call site and the class itself at another.
   */
  receiverType: z.union([z.string().min(1), z.array(z.string().min(1))]).optional(),
  method: z.string().min(1).optional(),
  /**
   * A function of the project's own that publishes, called by its name rather
   * than on a receiver: `publishEvent(new SendCommand({ ... }))`. In place
   * of `receiverType` and `method`, because a helper written as a function is
   * as ordinary a wrapper as one written as a class, and has no receiver to
   * name. The name is the one the function is declared with, whatever an
   * import renames it to.
   */
  function: z.string().min(1).optional(),
  /**
   * The package `function` is imported from (P121): the call is then the
   * function called by its name or as a member of what the package exports,
   * matched on the import, so a package nobody installed is matched as readily.
   */
  module: z.string().min(1).optional(),
  /** Shorthand for a channel written as one plain argument. */
  channelArg: z.number().int().min(0).default(0),
  /** Where the channel is written, tried in order. Overrides `channelArg`. */
  channel: z.array(nameLocatorSchema).min(1).optional(),
  /**
   * The address in parts, for a call that names a message with several words.
   * Overrides `channel`, which is a one-part address written short.
   */
  address: z.array(addressPartSchema).min(1).optional(),
  /**
   * Where the message is written, as an expression, tried in order. Overrides
   * `payloadArg`, for a message that is a property of the call's input.
   */
  payload: z.array(nameLocatorSchema).min(1).optional(),
  payloadArg: z.number().int().min(0).optional(),
  /**
   * Where the message sits inside that argument, when the argument wraps it.
   *
   * A bus whose publishing call takes a record holding the name and the message
   * together is publishing the message, not the record, and the handler at the
   * other end is given the message. Saying so is the difference between a
   * boundary that compares and one that accuses a correct handler of requiring
   * fields nobody sends. Left out, the whole argument is the message.
   */
  payloadPath: z.array(z.string().min(1)).min(1).optional(),
  kind: z.string().min(1).default('event'),
  /**
   * The call sends many messages in one round trip, or sends to one recipient
   * and has no batch form (P89): how a loop around it is read. A loop around
   * nothing but batches is not listed; one around nothing but per-recipient
   * sends is a note.
   */
  batch: z.boolean().optional(),
  perItem: z.boolean().optional(),
  where: whereSchema,
  describedBy: describedBySchema,
}).superRefine((producer, ctx) => {
  const onReceiver = producer.receiverType !== undefined || producer.method !== undefined;
  if (producer.function !== undefined && onReceiver) {
    ctx.addIssue({
      code: 'custom',
      path: ['function'],
      message: 'a producer is either a function, or a method with its receiverType, not both.',
    });
  } else if (producer.module !== undefined && producer.function === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['module'],
      message: 'module names the package a function is imported from: write function as well.',
    });
  } else if (producer.function === undefined && (producer.receiverType === undefined || producer.method === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: [producer.receiverType === undefined ? 'receiverType' : 'method'],
      message: 'a producer names the receiverType and method it is called as, or the function it is.',
    });
  }
});

/**
 * A call shape that starts receiving from a channel, described in configuration.
 *
 * The producer's counterpart, for a bus whose receiving side is a call rather
 * than a decorator. Without it a project's own bus is read as all publishers and
 * no handlers, which reads as though nothing anywhere listens.
 */
export const customSubscriberSchema = z.strictObject({
  /** Type the call is made on, as at the call site. A list, as for a producer. */
  receiverType: z.union([z.string().min(1), z.array(z.string().min(1))]),
  /**
   * The call that begins receiving, or every spelling of it.
   *
   * One verb is not always one name: a transport reached through two clients, or
   * through two major versions of one, spells the same call two ways, and a
   * description holding one of them reads the others as nothing at all rather
   * than as a degraded answer (R135).
   */
  method: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  channelArg: z.number().int().min(0).default(0),
  /** Where the channel is written, tried in order. Overrides `channelArg`. */
  channel: z.array(nameLocatorSchema).min(1).optional(),
  /** Argument holding what runs when a message arrives, when the call takes one. */
  handlerArg: z.number().int().min(0).optional(),
  kind: z.string().min(1).default('event'),
  where: whereSchema,
  describedBy: describedBySchema,
});

/**
 * A decorator that marks a handler, described in configuration.
 *
 * A bare decorator name is the shorthand and means what it always meant: the
 * channel is the decorator's first argument. The long form exists because the
 * shorthand could not describe the shape a large application writes -
 * `@OnJob({ name: JobName.Thumbnail, queue: QueueName.Thumbnails })` - and a
 * handler whose channel cannot be named is a handler that meets no publisher.
 */
export const customConsumerSchema = z.strictObject({
  decorator: z.string().min(1),
  /** Class decorator the channel is read from instead, for a worker class. */
  classDecorator: z.string().min(1).optional(),
  channel: z.array(nameLocatorSchema).min(1).default([{ kind: 'argument', index: 0 }]),
  /** Which parameter the handler is given the message in. The first by default. */
  payloadArg: z.number().int().min(0).optional(),
  /** Where the message sits inside that parameter. The whole of it by default. */
  payloadPath: z.array(z.string().min(1)).min(1).optional(),
  kind: z.string().min(1).default('event'),
  /** Values the decorator must write, read at the decorator as `channel` is. */
  where: whereSchema,
  describedBy: describedBySchema,
});

/**
 * How a project's own bus writes a subscription by pattern (R193), in the
 * shapes the built-in descriptions use (P407): a name split on a delimiter,
 * whole segments wildcards (`tenant:*:events`); a glob over characters; or a
 * regular expression the code writes as one. Left out, a subscription's name
 * is a name, `*` a character like any other (R183).
 */
const customSegmentsSpellingSchema = z
  .strictObject({
    kind: z.literal('segments'),
    /** What separates the segments: `.`, `:`, `/`. */
    delimiter: z.string().min(1),
    /** The segment that matches exactly one segment. */
    one: z.string().min(1),
    /** The segment that matches several, where the bus has one. */
    many: z.string().min(1).optional(),
    /** Where `many` may stand. */
    manyAt: z.enum(['anywhere', 'end']).default('end'),
    /** Whether `many` may match no segment at all. */
    manyMayBeEmpty: z.boolean().default(false),
    /** A first segment starting with this is matched by no wildcard. */
    hiddenFirst: z.string().min(1).optional(),
  })
  .superRefine((spelling, ctx) => {
    const wildcards: Array<['one' | 'many', string]> = [['one', spelling.one], ...(spelling.many === undefined ? [] : [['many', spelling.many] as ['many', string]])];
    for (const [key, value] of wildcards) {
      if (value.includes(spelling.delimiter)) {
        ctx.addIssue({ code: 'custom', path: [key], message: `a wildcard is a whole segment, so it cannot hold the delimiter ${JSON.stringify(spelling.delimiter)}.` });
      }
    }
    if (spelling.many !== undefined && spelling.many === spelling.one) {
      ctx.addIssue({ code: 'custom', path: ['many'], message: 'many and one are different wildcards: write each its own segment.' });
    }
    if (spelling.many === undefined && (spelling.manyAt !== 'end' || spelling.manyMayBeEmpty)) {
      ctx.addIssue({ code: 'custom', path: ['many'], message: 'manyAt and manyMayBeEmpty say where many stands: write many as well.' });
    }
  });

export const customSubscriptionSpellingSchema = z.strictObject({
  pattern: z.discriminatedUnion('kind', [
    customSegmentsSpellingSchema,
    z.strictObject({ kind: z.literal('glob') }),
    z.strictObject({ kind: z.literal('regex') }),
  ]),
});

export const customBrokerSchema = z.strictObject({
  name: z.string().min(1),
  channelKind: z.enum(['topic', 'queue', 'exchange', 'channel']).default('channel'),
  producers: z.array(customProducerSchema).default([]),
  /** Decorators that mark a method as receiving, as a name or as a description. */
  consumers: z.array(z.union([z.string().min(1), customConsumerSchema])).default([]),
  /** Calls that start receiving, for a bus that has no decorator to mark one. */
  subscribers: z.array(customSubscriberSchema).default([]),
  /** How a subscription writes a pattern, where the bus subscribes by one (R193). Left out, names are names. */
  subscriptionSpelling: customSubscriptionSpellingSchema.optional(),
});

/**
 * A call that starts a workflow or invokes a function by the name it is
 * deployed under, described in configuration (P24).
 *
 * The usual case is a helper from a package shared between a project's
 * services - `orchestrator.run(Process.LoanApproval, input)` - whose source is
 * not here to read: a private registry, a repository nobody here has cloned.
 * The description says which call it is, where the name is written, what kind
 * of thing it starts, and, where what the code says is not the deployed name,
 * a table from one to the other.
 *
 * A fourth kind of description rather than a `broker.custom` producer, because
 * the thing described is not a message. A start has exactly one receiver,
 * addressed by a name the deployment owns, and the caller often waits for it;
 * described as a publish, every workflow would be a channel and every function
 * a consumer of one, and `dead` and the reverse walk would answer about them in
 * channel terms.
 */
export const starterSchema = z
  .strictObject({
    /** The package the helper is imported from. */
    module: z.string().min(1).optional(),
    /** The function, called by its name or as a member of what `module` exports. */
    function: z.string().min(1).optional(),
    /** Or the type the call is made on, and the method, as for a producer. */
    receiverType: z.union([z.string().min(1), z.array(z.string().min(1))]).optional(),
    method: z.string().min(1).optional(),
    /** What the call starts: a workflow, or a function by its deployed name. */
    target: z.enum(['workflow', 'invoke']),
    /** Where the name is written, tried in order. */
    name: z.array(nameLocatorSchema).min(1),
    /**
     * What the code says, to the name it is deployed under: a value the name
     * reads as, or the expression written there when it cannot be read. A join
     * through it is `declared`, because nothing here can check it.
     */
    names: z.record(z.string().min(1), z.string().min(1)).optional(),
    /** Recorded on the node the call is drawn as. `start` or `invoke` by default. */
    kind: z.string().min(1).optional(),
    where: whereSchema,
    describedBy: describedBySchema,
  })
  .superRefine((starter, ctx) => {
    const onReceiver = starter.receiverType !== undefined || starter.method !== undefined;
    if (starter.function !== undefined && onReceiver) {
      ctx.addIssue({
        code: 'custom',
        path: ['function'],
        message: 'a starter is either a function, or a method with its receiverType, not both.',
      });
    } else if (starter.function === undefined && (starter.receiverType === undefined || starter.method === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [starter.receiverType === undefined ? 'receiverType' : 'method'],
        message: 'a starter names the function it is, or the receiverType and method it is called as.',
      });
    }
  });

/**
 * A table of handlers the project keeps itself.
 *
 * A bot that registers its buttons through its own `register('key', fn)` has no
 * library for an adapter to detect: the call is ordinary code in ordinary files.
 * This is how the project points at one — which object holds the table, which
 * method fills it, and which arguments carry the key and the function — so the
 * core still knows nothing about what is behind it.
 *
 * It names no packages, and that is a decision rather than an omission. Its
 * counterpart for HTTP frameworks says where it applies by naming a dependency,
 * which works there because a framework is something installed and a manifest
 * is where installed things are listed. A table of functions the project wrote
 * is installed from nowhere. What says where it lives is `receiver`: the name
 * the object is written under in this repository's own source, and a truer
 * statement of where the description applies than any dependency could be,
 * since it names the table itself rather than a library that happens to sit
 * beside it. It is also the one thing detection cannot read, because detection
 * answers from the manifest before a single source file has been opened.
 *
 * Adding a `packages` key anyway would buy the two descriptions the same
 * spelling and not the same meaning. Empty would have to mean everywhere, as it
 * does there — and empty is exactly what a project with a table of its own
 * writes, because it has no dependency to name, so describing one table in one
 * repository would put this reader's name on every repository of the project.
 * Non-empty would be no better: the dependency named would stand for the
 * repository rather than for the table, and every repository of the project
 * that happens to share that dependency would claim the description too.
 *
 * So this description does state where it applies, in `receiver`, and it is the
 * reading rather than detection that acts on the statement: a description whose
 * receiver is written nowhere in the repository matches nothing there, which is
 * the same outcome a dependency that is absent would have produced. What
 * decides whether the reader runs at all stays with the adapter's own
 * dependency list, and with `adapters.force.entry` for a repository that is on
 * neither — both statements about the repository, which is the question
 * detection is actually asking.
 */
export const entryRegistrySchema = z.strictObject({
  /** How this registry is named in reports and on the entries it produces. */
  name: z.string().min(1),
  /**
   * The object the call is made on, spelled the way it is written.
   *
   * A name rather than a type, because a table of functions usually has no type
   * of its own to point at. The object still has to be declared in the
   * repository being read, so an import from a package that happens to share the
   * name is not matched.
   */
  receiver: z.union([z.string().min(1), z.array(z.string().min(1))]),
  method: z.string().min(1).default('register'),
  /** Which argument carries the key a person types or presses. */
  keyArg: z.number().int().min(0).default(0),
  /** Which argument carries the function that answers it. */
  handlerArg: z.number().int().min(0).default(1),
  /** The kind of way in each registration opens. */
  kind: z.enum(ENTRY_KINDS).default('bot_callback'),
});

/**
 * Types whose values declare routes, as a cross product.
 *
 * A framework usually declares one application type, and usually re-exports it
 * from more than one package: the implementation, the types package beside it,
 * and whatever the repository happens to import it from. Writing every pair by
 * hand is the same list three times, so a group is a set of packages and a set
 * of type names, and every combination of them counts.
 */
export const entryHttpAppTypesSchema = z.strictObject({
  packages: z.array(z.string().min(1)).min(1),
  typeNames: z.array(z.string().min(1)).min(1),
});

/**
 * How one application is hung inside another.
 *
 * The path the mount adds is either an argument or a key of an options object,
 * and the application being mounted is either the argument itself or the first
 * parameter of a function the framework will call with an instance of its own.
 */
export const entryHttpMountSchema = z.strictObject({
  method: z.string().min(1),
  /** Which argument is the application; negative counts from the end. */
  appArg: z.number().int().default(-1),
  /** Which argument spells the path, when one does. */
  pathArg: z.number().int().optional(),
  /** The options argument and the key on it that spells the prefix. */
  prefixKey: z
    .strictObject({ arg: z.number().int().min(0), key: z.string().min(1) })
    .optional(),
  /** The application is the first parameter of the function handed over. */
  asPlugin: z.boolean().default(false),
  /** Methods that turn an application into the middleware it is mounted as. */
  through: z.array(z.string().min(1)).default([]),
});

/**
 * How middleware is installed on a whole application rather than on one route.
 *
 * This is the guard equivalent, and the reason it is worth describing: one such
 * call written above thirty mounts is what stands between a request and every
 * route under all of them.
 */
export const entryHttpMiddlewareSchema = z.strictObject({
  method: z.string().min(1),
  /** The first argument may be a path the middleware is scoped to. */
  scoped: z.boolean().default(false),
  /** The first argument names a lifecycle hook and is not middleware itself. */
  named: z.boolean().default(false),
  /** Keys of an options object that hold middleware for one route. */
  optionKeys: z.array(z.string().min(1)).default([]),
});

/** A route declared by one object argument rather than by position. */
export const entryHttpRouteObjectSchema = z.strictObject({
  method: z.string().min(1),
  verbKey: z.string().min(1),
  pathKey: z.string().min(1),
  handlerKey: z.string().min(1),
});

/**
 * A framework that registers an HTTP route by calling an application.
 *
 * The third and last of the descriptions this tool accepts instead of code, and
 * the one with the most variation behind it: every such framework wants the
 * same three things from the source — a verb, a path and a handler — and
 * differs only in what the methods are called and where the arguments sit. A
 * service built on something nobody here has heard of is read from this alone.
 *
 * Every field says where something is. None of them says how to compute
 * anything: the moment a description would need a condition it has stopped
 * being a description, and what it wants is an adapter.
 */
export const entryHttpSchema = z.strictObject({
  /** How this framework is named in reports and on the entries it produces. */
  name: z.string().min(1),
  /**
   * Dependencies any one of which means this framework is in use.
   *
   * One configuration covers every repository of a project, and most of them
   * are built on something else. An empty list means the description is tried
   * everywhere.
   */
  packages: z.array(z.string().min(1)).default([]),
  appTypes: z.array(entryHttpAppTypesSchema).min(1),
  /**
   * Method name to the verb it answers.
   *
   * Absent means the eight a method is usually named after, which is what every
   * framework measured so far spells.
   */
  verbs: z.record(z.string().min(1), z.string().min(1)).optional(),
  /** A method taking the verb as its first argument. */
  verbArgument: z.string().min(1).optional(),
  /**
   * A method taking the address, a list of verbs and a list of handlers, each
   * at a position of its own: koa-router's `register(path, ['get', 'post'],
   * [validate, handler])` (P270). The last of the handlers answers the request
   * and the ones before it are that route's middleware.
   */
  verbList: z
    .strictObject({
      method: z.string().min(1),
      pathArg: z.number().int().min(0).default(0),
      verbsArg: z.number().int().min(0).default(1),
      handlersArg: z.number().int().min(0).default(2),
    })
    .optional(),
  /** A method returning the same application with a prefix in front of it. */
  prefixMethod: z.string().min(1).optional(),
  /**
   * The prefix method changes the application it is called on rather than
   * returning a new one, so a bare statement of it moves every route on it.
   */
  prefixMutates: z.boolean().default(false),
  /** A key of the constructor's options object that prefixes the whole router. */
  prefixOption: z.string().min(1).optional(),
  /** A method returning a route object already bound to a path. */
  pathMethod: z.string().min(1).optional(),
  /** Which argument of a verb call spells the path. */
  pathArg: z.number().int().min(0).default(0),
  /** Which argument answers the request; negative counts from the end. */
  handlerArg: z.number().int().default(-1),
  /**
   * Arguments between the path and the handler are middleware for that route.
   *
   * True for every framework measured so far, and a field rather than a rule
   * because a framework that spells its route middleware somewhere else would
   * otherwise have every one of those arguments named as a guard it is not.
   */
  middlewareBetween: z.boolean().default(true),
  mount: entryHttpMountSchema.optional(),
  middleware: entryHttpMiddlewareSchema.optional(),
  routeObject: entryHttpRouteObjectSchema.optional(),
  /**
   * Where a handler finds the parts of a request and how it answers - places,
   * never code, read by the same reading every shipped framework is (P29).
   */
  request: requestReadingSchema.optional(),
});

/**
 * Where a tree of named ways in is hung so that requests reach it.
 *
 * The tree itself is a value in one file and is served from another, and the
 * serving file is usually three lines long: a call to something that turns the
 * tree into a handler. That call is worth describing for one reason — it is the
 * only place a reader can stand and say *this file serves a tree I could not
 * read*, which is the sentence a repository whose ways in are all of this shape
 * needs most.
 *
 * The tree is either the argument itself or a key of an options object written
 * there. Both are allowed on one row rather than two, because it is one call
 * with two accepted spellings and the reader tries the object first.
 */
export const entryProcedureMountSchema = z.strictObject({
  /** The function that turns a tree into something requests arrive at. */
  call: z.string().min(1),
  /** Which argument carries the tree, when it is the argument itself. */
  treeArg: z.number().int().min(0).default(0),
  /**
   * The key of an options argument that carries the tree, when it is one; a
   * dotted path for a key of an object under it (P256): `trpcOptions.router`.
   */
  treeKey: z.string().min(1).optional(),
  /**
   * The mount is a class built with `new` rather than a function called: a
   * handler object made once and handed each request later.
   */
  constructed: z.boolean().default(false),
  /**
   * Whether the mount also answers each way in at its own HTTP route - the
   * method and path its `routeMethod` link names, or the key path posted to
   * where it names none - so a caller of that route reaches the way in too.
   */
  routes: z.boolean().default(false),
  /**
   * Where the address the mount answers under is written, when it is not the
   * file's own: the key of an options argument of a method called on what the
   * mount made - `handle` and `prefix` in `handler.handle(request, { prefix })`.
   */
  prefixFrom: z
    .strictObject({
      method: z.string().min(1),
      key: z.string().min(1),
      /** Which argument holds the options. */
      arg: z.number().int().min(0).default(1),
    })
    .optional(),
  /**
   * The key of the mount call's own options that names the address it
   * answers under (P247): `endpoint` in `fetchRequestHandler({ endpoint })`,
   * `basePath` in `createHTTPServer({ basePath })`.
   */
  prefixKey: z.string().min(1).optional(),
  /** The address where the options name none under `prefixKey`; absent, another way is tried (P247). */
  prefixDefault: z.string().optional(),
  /**
   * The address is the path argument of the call the mount is handed to,
   * written in place or by the name it was assigned (P247): `use` and `0` in
   * `app.use('/trpc', createExpressMiddleware(…))`. Handed as that argument
   * itself, it answers at the root.
   */
  handedTo: z
    .strictObject({
      method: z.string().min(1),
      pathAt: z.number().int().min(0).default(0),
    })
    .optional(),
  /**
   * The address is the file's own, as the framework's file-system router
   * serves it, with its last parameter segment taken off (P247): a mount in
   * `pages/api/trpc/[trpc].ts` answers under `/api/trpc`.
   */
  fileRoute: z.boolean().default(false),
  /**
   * The mount is a plugin the repository never calls: it is handed, as the
   * argument `at`, to a `method` call whose other arguments are the mount's
   * own (P256) - `register` and `0` in `server.register(plugin, { prefix,
   * options: { router } })`. `call` is then the plugin's name, and `treeArg`,
   * `treeKey` and `prefixKey` are read on the `method` call.
   */
  plugin: z
    .strictObject({
      method: z.string().min(1),
      at: z.number().int().min(0).default(0),
    })
    .optional(),
  /** What the mount's protocol is called in `meta.mounted`, so a caller's link can be checked against it. */
  protocol: z.string().min(1).optional(),
});

/**
 * A tree of named ways in, assembled from object literals.
 *
 * The second family of call-registered boundary this tool reads, and it differs
 * from the first in exactly one structural fact, which is why it is a
 * description of its own rather than a field on the other one: the name of a way
 * in is a *key* of an object literal rather than a string argument at a
 * position, and its full address is every key above it. `entryHttpSchema` and
 * `entryRegistrySchema` both say where a name sits among a call's arguments —
 * `pathArg`, `keyArg` — and neither can say "the key this value is written
 * under", nor "and every key of every literal that encloses it". Nothing but a
 * walk of the tree produces the address, so the walk is code and this says what
 * the code should look for.
 *
 * `terminators` is the other half, and the half that makes the reading safe: a
 * value is a way in when it is a chain of calls whose last link is one of these
 * and whose argument is a function. That is a shape a repository does not write
 * by accident, and it is why this description needs no types to be sure of
 * itself — which matters, because a repository nobody has installed resolves
 * almost nothing and is the state most readers are pointed at.
 *
 * Every field says where something is or what something is called. None of them
 * says how to walk the tree.
 */
export const entryProcedureSchema = z.strictObject({
  /** How this is named in reports and on the entries it produces. */
  name: z.string().min(1),
  /**
   * Dependencies any one of which means this is in use.
   *
   * One configuration covers every repository of a project. An empty list means
   * the description is tried everywhere.
   */
  packages: z.array(z.string().min(1)).default([]),
  /**
   * Functions that assemble a tree out of one object literal.
   *
   * Names rather than types, and that is the one place this description is
   * looser than its HTTP counterpart. The builder is nearly always re-exported
   * through a file of the project's own — the value the library hands back is
   * taken apart and its pieces published under the project's own names — so the
   * type on the receiver is the project's, not the library's, and a row naming
   * the library's types would match nothing. What makes the looseness safe is
   * that a name alone is never enough: a call is only a tree once one of the
   * literal's values turns out to be a way in by the rule above.
   */
  assembledBy: z.array(z.string().min(1)).min(1),
  /**
   * The last link of a chain, and the kind of way in it opens.
   *
   * A lookup rather than a list, because the reader asks exactly one question of
   * it — what does this method mean — and the answer differs per spelling: one
   * of them reads and one of them writes, and a third may be a stream that is
   * not a request at all.
   */
  terminators: z.record(z.string().min(1), z.enum(ENTRY_KINDS)),
  /** How the keys down the tree are joined into one address. */
  separator: z.string().min(1).default('.'),
  /** The chain link carrying the shape of what a caller sends. */
  inputMethod: z.string().min(1).optional(),
  /**
   * The chain link that installs something in front of a way in.
   *
   * It is read on the chain and on whatever the chain starts from, because the
   * ordinary way to write this is to name the guarded starting point once and
   * then use it everywhere — which means the guard is nowhere near the way in it
   * protects.
   */
  guardMethod: z.string().min(1).optional(),
  /**
   * How the functions of a chain are handed the context, and where its type is
   * written (R157).
   *
   * A handler and a guard are both given one object, and the context arrives on
   * it under `key`; nobody annotates it, because the framework carries its type
   * from the root the chain was built on. That root is written once, with the
   * context's type as the first type argument of `method` - so the type is in the
   * source, only a long way from the functions that use it. Naming both is what
   * lets a reader that meets `ctx.db` in a handler know what `ctx` is with
   * nothing installed.
   */
  context: z
    .strictObject({
      /** The call on the root that is given the context's type: `context` in `initTRPC.context<T>()`. */
      method: z.string().min(1),
      /** The member of a handler's first parameter the context arrives under: `ctx`. */
      key: z.string().min(1),
    })
    .optional(),
  /**
   * Whether an object literal is a tree in its own right, with no call around
   * it (P58). Some frameworks of this family take any object whose values are
   * ways in as a tree, and the assembling call only adds something to one. The
   * same evidence decides as for a call: a literal is a tree only when a member
   * is a way in or another tree, so an unrelated literal produces nothing.
   */
  plainTrees: z.boolean().default(false),
  /**
   * Functions that take a contract - a tree of declarations with no code - and
   * hand back a builder whose property accesses name its members (P58):
   * `implement(contract).orders.list.handler(fn)`. The member's own chain, in
   * the contract, carries the input, output, errors and route.
   */
  implementedBy: z.array(z.string().min(1)).default([]),
  /**
   * Functions that load a tree from a module when it is first asked for, handed
   * a function returning `import(...)` (P58): the tree is that module's default
   * export.
   */
  lazyBy: z.array(z.string().min(1)).default([]),
  /** The chain link carrying the shape a way in answers with. */
  outputMethod: z.string().min(1).optional(),
  /**
   * The chain link declaring the failures a way in may answer with, as an
   * object literal whose keys are their codes and whose values may write a
   * `status`.
   */
  errorsMethod: z.string().min(1).optional(),
  /** The chain link giving a way in an HTTP route of its own: `{ method, path }` in its first argument. */
  routeMethod: z.string().min(1).optional(),
  /** The chain link, on the call that assembles a tree, prefixing the HTTP route of every way in under it. */
  prefixMethod: z.string().min(1).optional(),
  /** Where a tree is hung so that requests reach it. */
  mounts: z.array(entryProcedureMountSchema).default([]),
});

/**
 * A literal in a description that holds expressions: a string is an expression
 * in the infrastructure language, anything else is the value it says.
 */
/**
 * One function a project's data access goes through, named so that its calls
 * become queries of the table each one names (P37): `insert('orders', row)`
 * from a data kit nobody installed.
 */
export const dbTableAccessSchema = z.strictObject({
  name: z.string().min(1),
  /** The package that exports it, matched by the import; absent for a function of the repository's own. */
  package: z.string().min(1).optional(),
  /**
   * A function of the same package that makes a client, where `name` is a
   * method of what it returns: `const db = createClient(); db.insert('orders')`
   * (P39). The call is matched by following the receiver to that factory's call.
   */
  factory: z.string().min(1).optional(),
  /**
   * The type the same package names the factory's client by, so a client
   * handed in - a parameter, an injected field - typed `DataClient` is one
   * (P44). `ReturnType<typeof factory>` is recognised without it.
   */
  clientType: z.string().min(1).optional(),
  /** The argument that is the table's name, or the table itself for a function that always touches one. */
  table: z.union([z.number().int().min(0), z.string().min(1)]),
  op: z.enum(['read', 'write', 'delete']).optional(),
  where: whereSchema,
  describedBy: describedBySchema,
});

export type DbTableAccess = z.infer<typeof dbTableAccessSchema>;

/** One name or several, as a description writes either. */
const oneOrMany = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

/**
 * An HTTP client of the project's own, described in configuration (P121).
 *
 * The request half of what `broker.custom` is for messages: a wrapper a
 * project wrote around the network - `api.call('POST', url, body)`,
 * `send({ method, path })` - with no library behind it for a reader to know.
 * It says which call it is (the type it is made on, the function that makes
 * the client, or a function called by its name), where the address and the
 * body are written, and where the verb is: fixed, at a place in the call, or,
 * when neither is said, the method's own name (`post`, `delete`). The answer
 * is the call's type argument, as for every client. Read by the server
 * reader's request pass and by both browser readers beside
 * `frontend.localClientClasses`, through one matcher in the core.
 */
export const httpClientSchema = z
  .strictObject({
    /** Type the call is made on, as for a producer. */
    receiverType: oneOrMany.optional(),
    /** Or the function whose call made the receiver: `const api = useApi(); api.send(...)`. */
    factory: z.string().min(1).optional(),
    /** The method called on it, or every spelling of it. */
    method: oneOrMany.optional(),
    /** Or a function of the project's own that sends the request, called by its name. */
    function: z.string().min(1).optional(),
    /** The package `function` or `factory` is imported from, matched on the import. */
    module: z.string().min(1).optional(),
    /** The verb every call sends, when the call does not say. */
    verb: z.string().min(1).optional(),
    /** Where the call writes its verb, tried in order. */
    verbAt: z.array(nameLocatorSchema).min(1).optional(),
    /** Where the address is written, tried in order. */
    url: z.array(nameLocatorSchema).min(1),
    /** Where the body is written, tried in order. */
    body: z.array(nameLocatorSchema).min(1).optional(),
    where: whereSchema,
    describedBy: describedBySchema,
  })
  .superRefine((client, ctx) => {
    const onReceiver = client.receiverType !== undefined || client.factory !== undefined;
    if (client.function !== undefined && (onReceiver || client.method !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['function'],
        message: 'a client is either a function, or a method with the receiverType or factory it is called on, not both.',
      });
    } else if (client.function === undefined && (!onReceiver || client.method === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [onReceiver ? 'method' : 'receiverType'],
        message: 'a client names the function it is, or the method and the receiverType (or factory) it is called on.',
      });
    }
    if (client.receiverType !== undefined && client.factory !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['factory'], message: 'a client is matched by its receiverType or by its factory, not both.' });
    }
    if (client.verb !== undefined && client.verbAt !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['verbAt'], message: 'a verb is either fixed (verb) or read from the call (verbAt), not both.' });
    }
  });

export type HttpClientConfig = z.infer<typeof httpClientSchema>;

const expressionValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** `type.name` or `data.type.name`, the address a resource has inside its module. */
const RESOURCE_ADDRESS = /^(?:data\.)?[A-Za-z_][\w-]*\.[A-Za-z_][\w-]*$/;

/**
 * A module of infrastructure whose source is not in the repository, described.
 *
 * The fourth description this tool accepts instead of code, and it needs its
 * own justification (P20): the three before it say where a name is written in
 * source the tool reads, and this one stands in for source the tool cannot read
 * at all - a module fetched from a registry or another repository when the
 * deployment is planned. Nothing in the repository says what such a module
 * declares, so a function or a route declared through one is invisible unless
 * somebody writes it down.
 *
 * What is written down is what the module declares, in the module's own
 * language: each resource it creates, by its address inside the module, with
 * each argument as an expression over the module's inputs (`var.<input>`), the
 * other resources it declares and `each`/`count` where it repeats one. That is a
 * description rather than a program for the same reason the other three are -
 * it says where things are - and it is read by the code that reads a module
 * whose source is present, so a described module and a written one cannot be
 * read two different ways.
 *
 * `outputs` say which of the module's outputs are which attribute, so a caller
 * that hands one on - an integration naming the invoke address of a function
 * the module created - lands on the resource that was described.
 */
export const infraModuleSchema = z.strictObject({
  /**
   * The module's source as a call writes it, or several spellings of it.
   *
   * A version pinned on the source (`?ref=v2.1.0`) is ignored, and `*` stands
   * for any run of characters.
   */
  source: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  /** Inputs the module gives a default to, as expressions. */
  variables: z.record(z.string().min(1), expressionValueSchema).default({}),
  /** What the module declares, by address, each argument an expression. */
  resources: z
    .record(
      z.string().regex(RESOURCE_ADDRESS, 'a resource is named "type.name" or "data.type.name"'),
      z.record(z.string().min(1), expressionValueSchema),
    )
    .refine((resources) => Object.keys(resources).length > 0, 'a module description declares at least one resource'),
  /** Outputs, each an expression over what the module declares. */
  outputs: z.record(z.string().min(1), z.string().min(1)).default({}),
});

export const adapterForceSchema = z.strictObject({
  entry: adapterNamesSchema.optional(),
  db: adapterNamesSchema.optional(),
  broker: adapterNamesSchema.optional(),
  frontend: adapterNamesSchema.optional(),
});

/** How a tool is named in `mcp.include` and `mcp.exclude`: as the server lists it. */
const toolNameSchema = z.string().regex(/^[a-z][a-z0-9_]*$/, 'a tool is named in lower case with underscores, as the server lists it (check_rules)');

/** The `mcp` block (P201): which tools the server lists. */
export const mcpSettingsSchema = z.strictObject({
  tools: z.enum(['auto', 'all']).default('auto'),
  include: z.array(toolNameSchema).default([]),
  exclude: z.array(toolNameSchema).default([]),
  /**
   * `on-change`: an answer that finds the files it cites changed since the
   * build starts a background build (P230), and says `rebuilding`. Off unless
   * asked: work starting on its own is a surprise unless somebody chose it.
   */
  rebuild: z.enum(['off', 'on-change']).default('off'),
  /** `on-start`: the server pulls the team's graph (`remote`) when it starts, a conditional request when nothing is new (P236). */
  pull: z.enum(['off', 'on-start']).default('off'),
  /**
   * Whether the core tools are listed to load upfront (P380): Claude Code
   * then has their schemas from the first turn, with no ToolSearch call, and
   * pays for them on every turn. `false` leaves every tool deferred, as
   * `flowatlas mcp --no-always-load` does, and the guide `agents install`
   * writes says to load them in one ToolSearch call.
   */
  alwaysLoad: z.boolean().default(true),
  /**
   * Which of the core tools load upfront (P392), where all nine do unless
   * said: every upfront schema rides every turn of every session, asked or
   * not, so a team whose sessions rarely ask the graph can list fewer
   * (who_calls, impact, search, get_flow) and load the rest by ToolSearch
   * when a question needs them. Only core tools, each once; `flowatlas mcp
   * --upfront` says the same on the command line. Read while `alwaysLoad` is on.
   */
  upfront: z.array(toolNameSchema).optional(),
  /**
   * Whether the server offers its resources (P430): the overview, the reason
   * catalogue and one per service. `false` declares no resources capability
   * and lists none, as `flowatlas mcp --no-resources` does, so a client that
   * adds tools of its own for every server with resources (Claude Code's
   * resource list and read tools) adds none for this one. No answer, guide
   * or card points at a resource; start_here, findings and check_contract
   * answer what a service's resource holds.
   */
  resources: z.boolean().default(true),
});

/**
 * Where a team's graph is pulled from (P236): a bundle `flowatlas publish`
 * wrote, as a CI artifact (`gh:owner/repo/artifact-name`), an `https://`
 * address, or a path. `tokenEnv` names the variable holding a token for it;
 * the token is never written anywhere and never sent to another host.
 */
export const remoteSettingsSchema = z.strictObject({
  url: z.string().min(1),
  tokenEnv: z.string().min(1).optional(),
});

export type RemoteSettings = z.infer<typeof remoteSettingsSchema>;

/**
 * What the MCP server and the asking commands keep of each question (P235):
 * nothing unless `questions` is true (or `FLOWATLAS_LOG_QUESTIONS=1` is set),
 * then one line per question in `<output>/questions.jsonl`, on this machine
 * only. `text` also keeps a search's words; `maxBytes` is where the log is
 * moved aside, so at most two files are kept.
 */
export const logSettingsSchema = z.strictObject({
  questions: z.boolean().default(false),
  text: z.boolean().default(false),
  maxBytes: z.number().int().positive().optional(),
});

export type LogSettings = z.infer<typeof logSettingsSchema>;

export type McpSettings = z.infer<typeof mcpSettingsSchema>;

export const flowatlasConfigSchema = z
  .strictObject({
    services: z.array(serviceConfigSchema).default([]),
    /** Packages shared between repositories, followed when resolving constants. */
    sharedPackages: z.array(z.string().min(1)).default([]),
    /**
     * Whether a reader's built-in declaration shapes stand in for packages a
     * repository does not have installed: a few hand-written declarations of a
     * framework's public surface, read only where the package itself does not
     * resolve. On unless `false`; a service may say otherwise for itself.
     */
    builtInShapes: z.boolean().optional(),
    /**
     * Shape files of the project's own (P78): paths or globs of `.d.ts` files,
     * relative to this configuration, each holding one or more
     * `declare module '<package>' { ... }` blocks. Read in memory exactly as a
     * built-in shape is, only where the package is neither installed nor the
     * source of a repository read here; never executed, never written.
     */
    shapes: z.array(z.string().min(1)).optional(),
    /**
     * Pattern files of the project's own (P121): paths or globs of `.yml` /
     * `.yaml` files, relative to this configuration, each a list of rules that
     * say in code what a call of an in-house wrapper is - a publish, a
     * subscription, a request, a start, a table access - and where its name,
     * address and payload are written. Compiled into the descriptions under
     * `adapters` and read exactly as those are; `flowatlas patterns test`
     * runs each rule's own tests.
     */
    patterns: z.array(z.string().min(1)).optional(),
    /**
     * Whether an import of a package that is not installed is read from that
     * package's source when one is on disk (P78): a configured repository, or
     * a workspace member of one, whose `package.json` `name` is the package -
     * and, unless this says `"services"`, a directory directly under this
     * configuration whose manifest names it. Types only: nothing of the
     * package becomes a node of the service that imports it. `false` turns it
     * off. An installed package always wins.
     */
    packageSources: packageSourcesSchema.optional(),
    adapters: z
      .strictObject({
        auto: z.boolean().default(true),
        force: adapterForceSchema.default({}),
        entry: z
          .strictObject({
            registries: z.array(entryRegistrySchema).default([]),
            /** Frameworks that register an HTTP route by calling an application. */
            http: z.array(entryHttpSchema).default([]),
            /** Frameworks whose ways in are the keys of a tree of object literals. */
            procedures: z.array(entryProcedureSchema).default([]),
            /**
             * Places, helpers and answers of the project's own, read beside every
             * framework's: a helper that builds every answer, one that parses
             * every body (P30). Where a request's parts and its answer are read
             * at all, these are read too.
             */
            request: requestReadingSchema.optional(),
          })
          .default({ registries: [], http: [], procedures: [] }),
        broker: z
          .strictObject({
            custom: z.array(customBrokerSchema).default([]),
          })
          .default({ custom: [] }),
        /** Calls that start a workflow or invoke a function by its deployed name. */
        starters: z.array(starterSchema).default([]),
        /** Requests the project sends through a client of its own (P121). */
        http: z
          .strictObject({
            clients: z.array(httpClientSchema).default([]),
          })
          .default({ clients: [] }),
        /**
         * What a repository's infrastructure is read with, where its ways in are
         * declared there.
         */
        infra: z
          .strictObject({
            /** Modules whose source is not in the repository, described. */
            modules: z.array(infraModuleSchema).default([]),
          })
          .default({ modules: [] }),
        db: z
          .strictObject({
            /**
             * Classes declared in a repository that stand for its data layer.
             *
             * A project with its own repository base has no database package to
             * point at, so this is how it names one without the core learning
             * anything about the store behind it.
             */
            localBaseClasses: z
              .array(
                z.union([
                  z.string().min(1),
                  z.strictObject({
                    name: z.string().min(1),
                    /**
                     * The property each class extending the base sets to the name
                     * of its table: `collectionName` for
                     * `protected readonly collectionName = 'products'` (R165).
                     */
                    tableProperty: z.string().min(1).optional(),
                  }),
                ]),
              )
              .default([]),
            /**
             * Functions that touch a table the call names, from a package that
             * may not be installed: `insert('orders', row)` from a data kit of
             * the project's own (P37). Matched like an answer helper - by the
             * import in the calling file, or by a declaration of that name in
             * the repository - and the table is the string argument at index
             * `table`, or `table` itself when it is a name.
             */
            tables: z.array(dbTableAccessSchema).default([]),
          })
          .default({ localBaseClasses: [], tables: [] }),
        frontend: z
          .strictObject({
            /**
             * Classes declared in a repository that stand for its HTTP client.
             *
             * The browser's half of what `db.localBaseClasses` does for the data
             * half, and it is needed for the same reason: a class wrapping
             * `fetch` behind `get` and `post` is the normal way to write a front
             * end, and there is no package to point at. The reader recognises
             * such a class on its own wherever it can follow the class's own
             * verbs to the network; this is how a project says so where it
             * cannot — a base the verbs are inherited from, a transport reached
             * through a helper module, a repository whose dependencies are not
             * installed. Naming the class or any class it extends is enough.
             */
            localClientClasses: z.array(z.string().min(1)).default([]),
          })
          .default({ localClientClasses: [] }),
      })
      .default({
        auto: true,
        force: {},
        entry: { registries: [], http: [], procedures: [] },
        broker: { custom: [] },
        starters: [],
        http: { clients: [] },
        infra: { modules: [] },
        db: { localBaseClasses: [], tables: [] },
        frontend: { localClientClasses: [] },
      }),
    /**
     * Whether the values a repository's own files give its settings are read
     * (P77): example environment files, the environment a container is started
     * with, the variables a deployment declares. Only addresses are kept, and
     * only their scheme, host and path. `environment` chooses which of several
     * environments a file is for is read, where files name more than one
     * (`.env.development` and `.env.staging`): the files for it are read, and
     * the files for no environment in particular, and no other.
     *
     * Where a cluster's manifests are built several ways (P260), the
     * environment chooses too: the overlay whose folder is named for it, the
     * values file named for it. `overlays` names the overlays to read
     * outright, folders relative to this configuration, and `chartValues` the
     * values files a chart is installed with, by the chart's folder, each
     * relative to this configuration, read over the chart's own values.
     */
    settingFiles: z
      .strictObject({
        read: z.boolean().default(true),
        environment: z.string().min(1).optional(),
        overlays: z.array(z.string().min(1)).optional(),
        chartValues: z.record(z.string().min(1), z.array(z.string().min(1))).optional(),
      })
      .default({ read: true }),
    /** Directory for generated artefacts, relative to the configuration file. */
    output: z.string().min(1).default(DEFAULT_OUTPUT),
    /**
     * How the two ends of a boundary are compared.
     *
     * `rules.disable` switches off one of the named rules about what happens to
     * a shape on the way through JSON, for a project whose wire does not work
     * that way. `ignoreEdges` is the annotation for code nobody can annotate: a
     * third party's consumer, or a repository that is not yours to edit.
     */
    contracts: z
      .strictObject({
        /** How far into nested shapes to compare before settling for a hash. */
        depth: z.number().int().min(1).default(DEFAULT_TYPE_MAX_DEPTH),
        rules: z
          .strictObject({ disable: z.array(z.string().min(1)).default([]) })
          .default({ disable: [] }),
        /** Boundaries whose drift is deliberate, as `from|type|to`. */
        ignoreEdges: z.array(z.string().min(1)).default([]),
      })
      .default({ depth: DEFAULT_TYPE_MAX_DEPTH, rules: { disable: [] }, ignoreEdges: [] }),
    /**
     * Where the file saying which ref of each service runs in each environment
     * is (P117): `flowatlas check --env` reads it, `flowatlas deployed set`
     * writes it. Relative to this configuration; `flowatlas.deployed.json`
     * beside it when not given.
     */
    deployed: z.strictObject({ file: z.string().min(1).optional() }).optional(),
    /**
     * What a health check treats as already agreed to.
     *
     * `ignoreReasons` is for noise a project has decided to live with — a data
     * layer nothing describes yet, a bot whose triggers are all computed. Rows
     * of those reasons are still printed; they are only taken out of the number
     * `doctor --strict` compares with the baseline, so the setting quietens the
     * gate without hiding anything from the person reading the report.
     */
    doctor: z
      .strictObject({
        /** Where the accepted numbers live. Defaults to `<output>/baseline.json`. */
        baseline: z.string().min(1).optional(),
        /** Reasons left out of the growth check, still reported. */
        ignoreReasons: z.array(z.string().min(1)).default([]),
        /**
         * Decorators that mark a handler as public on purpose, so a route with no
         * guard in front of it is not reported as unguarded.
         */
        publicDecorators: z
          .array(z.string().min(1))
          .default(['Public', 'IsPublic', 'AllowAnonymous', 'SkipAuth']),
        /** Routes public by decision, as `METHOD /path`, with `*` for any run of characters. */
        publicRoutes: z.array(z.string().min(1)).default([]),
        /**
         * Guards that never refuse a request for who is asking — a rate limiter —
         * so a route with nothing else in front of it is still unguarded.
         */
        nonGateWrappers: z.array(z.string().min(1)).default(['ThrottlerGuard']),
        /**
         * Decorators that switch a guard off for one handler (a flag the guard
         * reads through the reflector), each with the guard classes it switches
         * off; an empty list means every guard. A route carrying one is audited
         * as if those guards were not there.
         */
        skipGuardDecorators: z.record(z.string().min(1), z.array(z.string().min(1))).default({}),
        markers: z
          .strictObject({
            /** Fail a strict run on a redundant annotation, not only a false one. */
            warnAsError: z.boolean().default(false),
          })
          .default({ warnAsError: false }),
      })
      .default({
        ignoreReasons: [],
        publicDecorators: ['Public', 'IsPublic', 'AllowAnonymous', 'SkipAuth'],
        publicRoutes: [],
        nonGateWrappers: ['ThrottlerGuard'],
        skipGuardDecorators: {},
        markers: { warnAsError: false },
      }),
    types: z
      .strictObject({
        /** How deep nested type structures are expanded before falling back to a reference. */
        maxDepth: z.number().int().min(1).default(DEFAULT_TYPE_MAX_DEPTH),
        /**
         * Whether the types of the repository's own packages are read with
         * their fields though `sharedPackages` does not list them (R256). On
         * unless `false`, which leaves such a type its name alone.
         */
        localPackages: z.boolean().optional(),
      })
      .default({ maxDepth: DEFAULT_TYPE_MAX_DEPTH }),
    /**
     * What a loop that runs a query per item may do on purpose (P89).
     *
     * `conditionalWrites` names the functions or methods of the project's own
     * that change a row only in the state it is expected in - a guarded
     * transition, a compare-and-set - which have no batch form: a loop whose
     * every query goes through one is a note, not a likely N+1.
     * `perItemHosts` does the same for requests to a host that takes one
     * recipient per call. `boundedCalls` names helpers that split a list into
     * chunks, beside the built-in `chunk`, `chunks`, `batches`, `inChunks` and
     * `splitEvery`: a loop over what one hands back is not listed.
     */
    callShape: z
      .strictObject({
        conditionalWrites: z.array(z.string().min(1)).default([]),
        perItemHosts: z.array(z.string().min(1)).default([]),
        boundedCalls: z.array(z.string().min(1)).default([]),
      })
      .default({ conditionalWrites: [], perItemHosts: [], boundedCalls: [] }),
    /**
     * What `flowatlas dead` reads as infrastructure (P91): routes something
     * outside the project calls by design - a probe, a webhook, a provider's
     * callback - listed apart from the routes nobody calls.
     *
     * `paths` are route patterns spelled as `doctor.publicRoutes` spells them
     * (`METHOD /path`, `*` for any run of characters); `decorators` name a
     * decorator on the handler or its controller; `names` a handler or a
     * controller by its name. All three are added to the built-in rules, which
     * `builtIn: false` turns off.
     */
    dead: z
      .strictObject({
        infrastructure: z
          .strictObject({
            paths: z.array(z.string().min(1)).default([]),
            decorators: z.array(z.string().min(1)).default([]),
            names: z.array(z.string().min(1)).default([]),
            builtIn: z.boolean().default(true),
          })
          .default({ paths: [], decorators: [], names: [], builtIn: true }),
      })
      .default({ infrastructure: { paths: [], decorators: [], names: [], builtIn: true } }),
    /**
     * The Markdown files `flowatlas docs` reads for blocks tied to flows
     * (P120): paths or globs relative to this configuration. Absent, every
     * `*.md` under the configuration's directory is read, outside
     * `node_modules`, `.git` and the output directory.
     */
    docs: z
      .strictObject({
        files: z.array(z.string().min(1)).optional(),
        /**
         * The tags a comment above a declaration starts with to be kept on its
         * node (P234): `WHY`, `NOTE`, `DECISION`, `HACK` and `SEE` unless set.
         */
        commentTags: z.array(z.string().regex(/^[A-Za-z]+$/)).optional(),
      })
      .optional(),
    /**
     * Who may call, write, publish to or consume what (P114): each rule a name,
     * a severity, a note and one of four shapes (`forbid`, `only`, `tags`,
     * `reachable`), checked by `flowatlas rules`, `doctor`, `diff` and the MCP
     * server over the joined graph. See `rule-config.ts`.
     */
    rules: z.array(ruleSchema).default([]),
    /** How the rules are read: whether a guessed edge can fail a run. */
    rulesSettings: rulesSettingsSchema.default({ failOnHeuristic: false }),
    /**
     * Which tools the MCP server lists (P201). `auto` lists those the
     * project can answer - the run-time tools once an observed file is beside
     * the graph, `check_rules` once `rules` holds one - and `all` every tool.
     * `include` lists a tool whatever it needs, `exclude` never lists one;
     * both take tool names, which the server checks when it starts, naming
     * any it does not have.
     */
    mcp: mcpSettingsSchema.optional(),
    remote: remoteSettingsSchema.optional(),
    log: logSettingsSchema.optional(),
  })
  .superRefine((config, ctx) => {
    // A tool both listed whatever it needs and never listed says nothing (P201).
    const excluded = new Set(config.mcp?.exclude ?? []);
    config.mcp?.include.forEach((tool, index) => {
      if (excluded.has(tool)) {
        ctx.addIssue({ code: 'custom', path: ['mcp', 'include', index], message: `${JSON.stringify(tool)} is in both mcp.include and mcp.exclude.` });
      }
    });
    // A rule's name is the key a baseline and an accept hold it by, so two
    // rules of one name would be one rule to both.
    const ruleNames = new Set<string>();
    config.rules.forEach((rule, index) => {
      if (ruleNames.has(rule.name)) {
        ctx.addIssue({ code: 'custom', path: ['rules', index, 'name'], message: `Duplicate rule name ${JSON.stringify(rule.name)}.` });
      }
      ruleNames.add(rule.name);
    });
    const seen = new Set<string>();
    config.services.forEach((service, index) => {
      if (seen.has(service.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['services', index, 'name'],
          message: `Duplicate service name ${JSON.stringify(service.name)}.`,
        });
      }
      seen.add(service.name);
      // A service's name keys every per-service table from the cache to the
      // diff, and the language keeps these for itself: a graph stored under
      // `__proto__` is silently not stored at all (R130).
      if (isUniversalMethod(service.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['services', index, 'name'],
          message: `${JSON.stringify(service.name)} is a name every object already has; call the service something else.`,
        });
      }
    });

    // An alias is a name, and a name names one service (P91): one written
    // twice, or the same as another service's name, would make whichever
    // annotation uses it mean two services.
    const claimed = new Map<string, string>(config.services.map((service) => [service.name, service.name]));
    config.services.forEach((service, index) => {
      (service.aliases ?? []).forEach((alias, at) => {
        const owner = claimed.get(alias);
        if (owner !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['services', index, 'aliases', at],
            message:
              owner === service.name
                ? `${JSON.stringify(alias)} is already a name of ${JSON.stringify(service.name)}.`
                : `${JSON.stringify(alias)} is already a name of ${JSON.stringify(owner)}; a name names one service.`,
          });
          return;
        }
        claimed.set(alias, service.name);
      });
    });

    // A target naming a service that does not exist is a typo that would
    // otherwise show up much later as a call that reaches nothing. An alias
    // is a name the service answers to (P91).
    const names = new Set(claimed.keys());
    config.services.forEach((service, index) => {
      for (const [key, target] of Object.entries(service.apiTarget ?? {})) {
        if (names.has(target)) continue;
        ctx.addIssue({
          code: 'custom',
          path: ['services', index, 'apiTarget', key],
          message: `${JSON.stringify(target)} is not a configured service.`,
        });
      }
      for (const [at, { service: from }] of (service.baseUrlAt ?? []).entries()) {
        if (from === undefined || names.has(from)) continue;
        ctx.addIssue({
          code: 'custom',
          path: ['services', index, 'baseUrlAt', at, 'service'],
          message: `${JSON.stringify(from)} is not a configured service.`,
        });
      }
    });
  });

export type CustomBrokerConfig = z.infer<typeof customBrokerSchema>;
export type StarterConfig = z.infer<typeof starterSchema>;
export type EntryHttpConfig = z.infer<typeof entryHttpSchema>;
/**
 * A description as it is written, before the schema fills in what it leaves out.
 *
 * Exported so that the descriptions shipped with the tool can be written in the
 * same shape a person writes in configuration, and go through the same schema
 * on the way in. A shape nothing but configuration ever uses is a shape only
 * configuration has ever tested.
 */
export type EntryHttpDescription = z.input<typeof entryHttpSchema>;
export type EntryRegistryConfig = z.infer<typeof entryRegistrySchema>;
export type EntryProcedureConfig = z.infer<typeof entryProcedureSchema>;
/**
 * A description as it is written, before the schema fills in what it leaves out.
 *
 * Exported for the same reason its HTTP counterpart is: what ships with the tool
 * is written in the shape a person writes in configuration and goes in through
 * the same schema, so a field only configuration had ever tested cannot exist.
 */
export type EntryProcedureDescription = z.input<typeof entryProcedureSchema>;
export type InfraModuleConfig = z.infer<typeof infraModuleSchema>;
/**
 * A module description as it is written, before the schema fills in what it
 * leaves out; the descriptions shipped with the tool are written in this shape
 * and go through the same schema a person's do.
 */
export type InfraModuleDescription = z.input<typeof infraModuleSchema>;
export type CustomConsumerConfig = z.infer<typeof customConsumerSchema>;
export type CustomProducerConfig = z.infer<typeof customProducerSchema>;
export type CustomSubscriberConfig = z.infer<typeof customSubscriberSchema>;
export type ServiceConfig = z.infer<typeof serviceConfigSchema>;
/** What a software catalogue says of a service (P119): `services[].catalog`. */
export type ServiceCatalog = NonNullable<ServiceConfig['catalog']>;
export type FlowatlasConfig = z.infer<typeof flowatlasConfigSchema>;

export interface LoadedConfig {
  config: FlowatlasConfig;
  /** Absolute path of the configuration file. */
  configPath: string;
  /** Directory holding the configuration file; every relative path is resolved against it. */
  rootDir: string;
  /** Absolute path of the output directory. */
  outputDir: string;
  /** Absolute path of a service's repository. */
  repoDir(service: ServiceConfig | string): string;
}

export interface LoadConfigOptions {
  /** Fail when a service repository directory is missing. Defaults to true. */
  checkRepos?: boolean;
}

/**
 * The rule an issue is about, by name, when it is about one (P114): a rule
 * that fails its schema is refused naming it (`rule-invalid`), since
 * `rules.3.forbid.from` is a place a reader has to count to.
 */
const ruleNamed = (data: unknown, path: readonly PropertyKey[]): string | undefined => {
  if (path[0] !== 'rules' || typeof path[1] !== 'number') return undefined;
  const rules = (data as { rules?: unknown } | null)?.rules;
  const name = Array.isArray(rules) ? (rules[path[1]] as { name?: unknown } | undefined)?.name : undefined;
  return typeof name === 'string' ? name : undefined;
};

const formatIssues = (error: z.ZodError, data?: unknown): string[] =>
  error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    const rule = ruleNamed(data, issue.path);
    const about = issue.path[0] === 'rules' && typeof issue.path[1] === 'number' ? ` (rule-invalid${rule === undefined ? '' : `: rule ${JSON.stringify(rule)}`})` : '';
    return `${path}${about}: ${issue.message}`;
  });

/** Validates an already-parsed object. `source` only labels error messages. */
export const parseConfig = (data: unknown, source = CONFIG_FILENAME): FlowatlasConfig => {
  const result = flowatlasConfigSchema.safeParse(data);
  if (!result.success) throw new ConfigInvalidError(source, formatIssues(result.error, data));
  return result.data;
};

/** Where a search for the configuration ended, and what it walked past (R182). */
export interface ConfigSearch {
  /** The configuration to use; nothing when none was found. */
  readonly path: string | undefined;
  /** The top of the checkout the search started in: the nearest directory holding `.git`. Nothing outside one. */
  readonly checkoutTop: string | undefined;
  /** Configurations above that checkout that were not used, because no service of theirs is in it. */
  readonly passed: readonly string[];
}

const realOrSpelled = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

/**
 * Whether a configuration above a checkout is that checkout's project: one of
 * its services' repositories is in the checkout, or holds it. A file that
 * cannot be read as a configuration is no project's.
 */
const claimsCheckout = (configPath: string, checkoutTop: string): boolean => {
  let services: unknown;
  try {
    services = (JSON.parse(readFileSync(configPath, 'utf8')) as { services?: unknown }).services;
  } catch {
    return false;
  }
  if (!Array.isArray(services)) return false;
  const top = realOrSpelled(checkoutTop);
  return services.some((service: unknown) => {
    const repo = (service as { repo?: unknown } | null)?.repo;
    if (typeof repo !== 'string' || repo === '') return false;
    const repoDir = realOrSpelled(isAbsolute(repo) ? repo : resolve(dirname(configPath), repo));
    return isWithinDir(top, repoDir) || isWithinDir(repoDir, top);
  });
};

/**
 * Walks up from `startDir` looking for a configuration file (R182).
 *
 * Inside a checkout, the first one at or below the checkout's top is used, as
 * a tool finds its own configuration. Above the top a configuration belongs to
 * whatever folder holds it - the folder holding several repositories, which
 * is the layout this tool is for, or another project altogether - so one up
 * there is used only when it lists a service in this checkout; any other is
 * walked past and named, never built silently. Outside a checkout the first
 * one found is used.
 */
export const searchConfig = (startDir: string = process.cwd()): ConfigSearch => {
  const start = resolve(startDir);
  // Asked of the disk afresh: a checkout made since the last search is one.
  const checkoutTop = checkoutTopOf(start, (path) => existsSync(path));
  const passed: string[] = [];
  let dir = start;
  let above = false;
  for (;;) {
    const candidate = join(dir, CONFIG_FILENAME);
    if (existsSync(candidate)) {
      if (!above || checkoutTop === undefined || claimsCheckout(candidate, checkoutTop)) return { path: candidate, checkoutTop, passed };
      passed.push(candidate);
    }
    if (checkoutTop !== undefined && dir === checkoutTop) above = true;
    const parent = dirname(dir);
    if (parent === dir) return { path: undefined, checkoutTop, passed };
    dir = parent;
  }
};

/** The configuration a search from `startDir` uses: see {@link searchConfig}. */
export const findConfig = (startDir: string = process.cwd()): string | undefined => searchConfig(startDir).path;

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * A configuration whose rules and excused edges name what the graph holds: a
 * channel is named by its address where that is its name, and one written with
 * the password in it, as an earlier version showed it, names the same channel
 * without it (R249). Addresses that are read for what they are, a service's
 * hosts, are left to whoever reads them.
 */
const withoutCredentialsInNames = (config: FlowatlasConfig): FlowatlasConfig => ({
  ...config,
  rules: valueWithoutCredentials(config.rules),
  contracts: { ...config.contracts, ignoreEdges: config.contracts.ignoreEdges.map(idWithoutCredentials) },
});

/**
 * Finds, reads and validates the configuration.
 *
 * `from` may be the configuration file itself or any directory below it.
 */
export const loadConfig = (
  from: string = process.cwd(),
  options: LoadConfigOptions = {},
): LoadedConfig => {
  const start = resolve(from);
  // A path that is neither a file nor a folder was named and is missing: it is
  // refused, never taken as a place to search upward from, which would read
  // another project's configuration in its stead (R197).
  if (!isFile(start) && !isDirectory(start)) throw new ConfigNotFoundError(start, undefined, true);
  const search = isFile(start) ? undefined : searchConfig(start);
  const configPath = search === undefined ? start : search.path;
  if (configPath === undefined) throw new ConfigNotFoundError(start, search);

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (cause) {
    throw new ConfigInvalidError(
      configPath,
      [`not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`],
      'Check the file for a trailing comma or an unquoted key.',
    );
  }

  const config = withoutCredentialsInNames(parseConfig(raw, configPath));
  const rootDir = dirname(configPath);
  const repoDirOf = (service: ServiceConfig | string): string => {
    const found =
      typeof service === 'string'
        ? config.services.find((candidate) => candidate.name === service)
        : service;
    if (found === undefined) {
      throw new ConfigInvalidError(configPath, [
        `no service named ${JSON.stringify(String(service))}`,
      ]);
    }
    return isAbsolute(found.repo) ? found.repo : resolve(rootDir, found.repo);
  };

  if (options.checkRepos !== false) {
    // A declared service is checked on the one path it actually has. Its `repo`
    // is the document's directory, filled in by the schema, so checking that
    // instead would pass whenever the folder existed and the document did not —
    // and the failure would arrive much later, as a service with no routes.
    const missing = config.services.flatMap((service) => {
      if (service.document !== undefined) {
        const written = service.document.path;
        const path = isAbsolute(written) ? written : resolve(rootDir, written);
        // Named by the key the file actually used, because a message pointing at
        // a key the reader did not write is a message they cannot act on.
        const key = service.openapi === undefined ? 'document.path' : 'openapi';
        return isFile(path) ? [] : [`services.${service.name}.${key}: ${written} is not a file`];
      }
      // With a team's graph to pull (P236), a repository not checked out here is
      // the point, not a mistake: its graph comes from the team's.
      return isDirectory(repoDirOf(service)) || config.remote !== undefined
        ? []
        : [`services.${service.name}.repo: ${service.repo} is not a directory`];
    });
    if (missing.length > 0) {
      // Not "re-run init": when init was the thing that wrote them, running it
      // again writes the same paths and the reader is in a loop. Say what they
      // are relative to and let them look.
      throw new ConfigInvalidError(
        configPath,
        missing,
        `Each one is relative to ${dirname(configPath)}, the directory this file is in. Correct them there, or point services[].repo at an absolute path.`,
      );
    }
  }

  // Whatever command loads a configuration reads what it names and no higher
  // (P357): a build, a reading of one service, the MCP server, every command
  // asking about a repository. A walk up from a directory of a service stops
  // at the configuration's directory or the service's, each widened to the
  // workspace declaring it, inside a checkout as outside one.
  boundWalksAt([rootDir, ...config.services.map((service) => repoDirOf(service))]);
  // And no reading enters a submodule that is a service of its own (R233). A
  // service that is a document has its document's folder here, not code.
  const withCode = config.services.filter((service) => service.document === undefined);
  rememberServices(
    configPath,
    withCode.map((service) => repoDirOf(service)),
    withCode.flatMap((service) => Object.entries(service.submodules ?? {}).map(([path, role]) => [resolve(repoDirOf(service), path), role] as const)),
  );

  return {
    config,
    configPath,
    rootDir,
    outputDir: isAbsolute(config.output) ? config.output : resolve(rootDir, config.output),
    repoDir: repoDirOf,
  };
};

/** One entry of `adapters.db.localBaseClasses`, in either spelling. */
export type LocalBaseClass = string | { readonly name: string; readonly tableProperty?: string | undefined };

/** The names of the configured repository bases, whichever spelling named them. */
export const localBaseClassNames = (entries: readonly LocalBaseClass[]): string[] =>
  entries.map((entry) => (typeof entry === 'string' ? entry : entry.name));

/**
 * The property a configured repository base's subclasses name their table in,
 * when the configuration says; undefined for a base named as a bare string.
 */
export const localBaseTableProperty = (
  entries: readonly LocalBaseClass[],
  base: string,
): string | undefined => {
  for (const entry of entries) {
    if (typeof entry !== 'string' && entry.name === base) return entry.tableProperty;
  }
  return undefined;
};

/** Whether built-in declaration shapes are read for a service (see `builtInShapes`). */
export const builtInShapesFor = (
  config: Pick<FlowatlasConfig, 'builtInShapes'> | undefined,
  service: Pick<ServiceConfig, 'builtInShapes'> | undefined,
): boolean => service?.builtInShapes ?? config?.builtInShapes ?? true;

/** Where a service's uninstalled packages may be read from (see `packageSources`). */
export type PackageSourcesSetting = z.infer<typeof packageSourcesSchema>;

/** Whether, and from where, a service reads the source of a package it has not installed. */
export const packageSourcesFor = (
  config: Pick<FlowatlasConfig, 'packageSources'> | undefined,
  service: Pick<ServiceConfig, 'packageSources'> | undefined,
): PackageSourcesSetting => service?.packageSources ?? config?.packageSources ?? true;

/**
 * The shape files a service reads, as absolute paths in a settled order (P78).
 *
 * The project's list and then the service's own, each path or glob relative to
 * the configuration's directory; a glob is expanded against the disk and a
 * plain path is kept whether or not it is there, so a file named and missing is
 * a row (`shape-file-unread`) rather than nothing. The grammar is `glob.ts`'s,
 * the one an accepted `file` rule is read with too.
 */
export const shapesFor = (
  config: Pick<FlowatlasConfig, 'shapes'> | undefined,
  service: Pick<ServiceConfig, 'shapes'> | undefined,
  configDir: string,
): string[] => {
  const patterns = [...(config?.shapes ?? []), ...(service?.shapes ?? [])];
  const out: string[] = [];
  for (const pattern of patterns) {
    for (const path of expandGlob(configDir, pattern)) if (!out.includes(path)) out.push(path);
  }
  return out;
};

/**
 * The pattern files a service reads, as absolute paths in a settled order
 * (P121): the project's list and then the service's own, expanded as
 * `shapes` are, so a file named and missing is a row (`pattern-file-unread`)
 * rather than nothing.
 */
export const patternFilesFor = (
  config: Pick<FlowatlasConfig, 'patterns'> | undefined,
  service: Pick<ServiceConfig, 'patterns'> | undefined,
  configDir: string,
): string[] => {
  const globs = [...(config?.patterns ?? []), ...(service?.patterns ?? [])];
  const out: string[] = [];
  for (const glob of globs) {
    for (const path of expandGlob(configDir, glob)) if (!out.includes(path)) out.push(path);
  }
  return out;
};

/**
 * Every name each service answers to, its own and its aliases, mapped to the
 * service's name (P91). The schema keeps the names unique, so each one maps
 * to exactly one service.
 */
export const serviceNamesOf = (
  config: Pick<FlowatlasConfig, 'services'>,
): ReadonlyMap<string, string> => {
  const names = new Map<string, string>();
  for (const service of config.services) {
    names.set(service.name, service.name);
    for (const alias of service.aliases ?? []) if (!names.has(alias)) names.set(alias, service.name);
  }
  return names;
};
