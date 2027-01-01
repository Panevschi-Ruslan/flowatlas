/**
 * Two revisions' documents compared operation by operation (P118).
 *
 * Routes are matched by what a request is matched on - the verb and the path
 * with its parameters as `:param` - so renaming a parameter is not a removed
 * route. Channel ends are matched by the operation's key, then by the action
 * and the channel. Each pair is compared part by part: the request body and
 * values, the success answer, the failure statuses, the guards; a payload for
 * a channel. Every change is one kind of `SPEC_CHANGE_KINDS`, with the
 * callers joined to it on the base side, and its level follows from them
 * (D2): a breaking change with no caller and no public mark is a warning.
 */
import { guardNamed, type Confidence } from '@flowatlas/core';
import { weakest } from '../analysis/graph.js';
import type { TypeFieldChange } from '../diff/types.js';
import { cmp, type SpecCaller, type SpecOperation, type WrittenSpec } from '../document/written.js';
import { UNREAD_KEY, type JsonSchema } from '../document/write-shapes.js';
import { compareSchemas, fieldIn, schemaSaid, type FieldHeld, type FoundChange, type SchemaSide, type UnreadShape } from './compare.js';
import {
  NO_CALLER_NOTE,
  SPEC_CHANGE_KINDS,
  SPEC_CHANGE_LEVELS,
  SPEC_DIFF_FORMAT_VERSION,
  type SpecChange,
  type SpecChangeKind,
  type SpecChangeUse,
  type SpecDiffReport,
  type SpecUncompared,
} from './types.js';

export interface SpecDiffOptions {
  /**
   * Who is joined to an operation on the base side. The callers each written
   * operation carries by default; a caller that reads them elsewhere passes
   * its own.
   */
  callers?: (operation: SpecOperation) => SpecCaller[];
  /** How far into nested shapes fields are compared. */
  depth?: number;
  /** Compares below that depth too, each pair of shapes once, for documents that follow every type (R259). */
  isWhole?: boolean;
  /** The base side was read by an earlier flowatlas, which kept less of a type (R259). */
  isEarlier?: boolean;
  /** Whether everybody at the other end declares the same behind the end of a reading, so that what changed there breaks nobody (R259). */
  isAgreed?: (operation: SpecOperation, field: string) => boolean;
  /**
   * What each change does to the code that uses it (P390), read off the
   * graphs by a caller that holds them; its level becomes the change's.
   */
  useOf?: (change: SpecChange, at: SpecUseContext) => SpecChangeUse | undefined;
  /** What the other end of an operation does on the head side and did not before (R240), read off the same graphs. */
  newUseOf?: (at: SpecNewUseContext) => SpecNewUse;
}

/** An operation both sides have, and who is joined to it on each. */
export interface SpecNewUseContext {
  /** The head side's operation. */
  operation: SpecOperation;
  callers: readonly SpecCaller[];
  before: readonly SpecCaller[];
  /** Whether the answer or the message holds a field: of a channel, whether anything that publishes there sends it. */
  isSent: (field: string) => FieldHeld;
  /** The route takes a body whose shape was read. */
  takesBody: boolean;
}

/** What was found at the other end. */
export interface SpecNewUse {
  /** Fields read now and not before, that are not sent; `isGuess` where fields that are not sent were read before too. */
  reads: Array<{ field: string; callers: SpecCaller[]; isGuess: boolean }>;
  /** What an end reads or sends that was not read, so nothing says whether it fits. */
  unread: Array<{ field: 'body' | 'response' | 'payload'; side: UnreadShape['side']; caller: SpecCaller; isNew?: true }>;
  /** Everything each end reads was read, and all of it is sent. */
  fits: boolean;
}

/** What `useOf` is told beside the change: the operation on each side it is about. */
export interface SpecUseContext {
  /** The base side's operation, or the head side's for an added one. */
  operation: SpecOperation;
  /** The head side's operation, for a pair. */
  head?: SpecOperation;
  side: 'base' | 'head';
  /** The change is likely and not proved: never more than a warning (`SpecNewUse.reads`). */
  isGuess?: boolean;
}

type Part = 'request' | 'response' | 'message';

/** Which kind a field-level change is, by which way the data flows. */
const KIND_OF: Readonly<Record<Part, (change: TypeFieldChange) => SpecChangeKind | undefined>> = {
  request: (change) => {
    if (change.change === 'added') return change.optional ? 'optional-property-added' : 'request-property-added-required';
    if (change.change === 'removed') return 'request-property-removed';
    if (change.change === 'optionality') return change.optional ? undefined : 'request-property-became-required';
    return 'request-property-type-changed';
  },
  response: (change) => {
    if (change.change === 'added') return change.optional ? 'optional-property-added' : undefined;
    if (change.change === 'removed') return 'response-property-removed';
    if (change.change === 'optionality') return change.optional ? 'response-property-became-optional' : undefined;
    return 'response-property-type-changed';
  },
  message: (change) => {
    if (change.change === 'added') return change.optional ? 'optional-property-added' : undefined;
    if (change.change === 'removed') return 'message-property-removed';
    if (change.change === 'optionality') return change.optional ? 'message-property-became-optional' : undefined;
    return 'message-property-type-changed';
  },
};

const at = (document: Record<string, unknown>, pointer: readonly string[]): Record<string, unknown> | undefined => {
  let found: unknown = document;
  for (const step of pointer) {
    if (found === null || typeof found !== 'object') return undefined;
    found = (found as Record<string, unknown>)[step];
  }
  return found !== null && typeof found === 'object' ? (found as Record<string, unknown>) : undefined;
};

const jsonOf = (holder: unknown): JsonSchema | undefined =>
  ((holder as { content?: Record<string, { schema?: JsonSchema }> } | undefined)?.content?.['application/json']?.schema);

/** A route's parts as the comparison reads them. */
interface RouteParts {
  body: JsonSchema | undefined;
  parameters: Map<string, { required: boolean; schema: JsonSchema | undefined }>;
  responses: Record<string, Record<string, unknown>>;
  guards: string[];
  /** The ones of `guards` that are only probable (P437): said so, and compared by name like any other. */
  probable: ReadonlySet<string>;
}

const routeParts = (operation: Record<string, unknown>): RouteParts => {
  const parameters = new Map<string, { required: boolean; schema: JsonSchema | undefined }>();
  for (const parameter of (operation['parameters'] as Array<Record<string, unknown>> | undefined) ?? []) {
    const place = parameter['in'] === 'header' ? 'header' : parameter['in'] === 'query' ? 'query' : 'path';
    // Path parameters are matched by position: their names are not on the wire.
    const name = place === 'path' ? `path.${parameters.size}` : `${place}.${String(parameter['name'])}`;
    parameters.set(name, { required: parameter['required'] === true, schema: parameter['schema'] as JsonSchema | undefined });
  }
  const guards = (operation['x-flowatlas-guards'] as Array<{ name?: unknown; confidence?: unknown }> | undefined) ?? [];
  return {
    body: jsonOf(operation['requestBody']),
    parameters,
    responses: (operation['responses'] as Record<string, Record<string, unknown>> | undefined) ?? {},
    guards: guards.map((guard) => String(guard.name)),
    probable: new Set(guards.filter((guard) => guard.confidence === 'heuristic').map((guard) => String(guard.name))),
  };
};

/** What each change needs to know about its operation, beside the change itself. */
interface Context {
  spec: WrittenSpec;
  operation: SpecOperation;
  head?: SpecOperation;
  callers: SpecCaller[];
  /** Which side `operation` is on: the base side, but for an added one. */
  side?: 'base' | 'head';
  isGuess?: boolean;
  useOf?: SpecDiffOptions['useOf'];
  /** Told of each part of a pair whose fields were not compared (R240). */
  unread?: (at: UnreadShape) => void;
  isWhole?: boolean;
  isEarlier?: boolean;
}

const baseOf = ({ isEarlier }: Context, { document }: WrittenSpec, schema: JsonSchema | undefined): SchemaSide => ({ document, schema, ...(isEarlier === true ? { isEarlier } : {}) });

const make = (
  context: Context,
  kind: SpecChangeKind,
  field: string | null,
  values: { base: string | null; head: string | null },
  message: string,
): SpecChange => {
  const catalogued = SPEC_CHANGE_KINDS[kind].level;
  const uncalled = catalogued === 'error' && context.callers.length === 0 && context.operation.public === undefined;
  const levels: Confidence[] = [context.operation.confidence, ...(context.head === undefined ? [] : [context.head.confidence])];
  const change: SpecChange = {
    kind,
    level: uncalled ? 'warning' : catalogued,
    document: context.spec.name,
    format: context.spec.kind,
    service: context.spec.service,
    operation: context.operation.key,
    field,
    base: values.base,
    head: values.head,
    message: `${context.operation.key}: ${message}${uncalled ? ` (${NO_CALLER_NOTE})` : ''}`,
    place:
      context.operation.file === undefined
        ? null
        : { side: context.side ?? 'base', file: context.operation.file, ...(context.operation.line === undefined ? {} : { line: context.operation.line }) },
    callers: context.callers,
    public: context.operation.public ?? null,
    note: uncalled ? NO_CALLER_NOTE : null,
    confidence: weakest(levels),
    key: `${kind}|${context.spec.name}|${context.operation.key}|${field ?? ''}`,
  };
  const use = context.useOf?.(change, {
    operation: context.operation,
    ...(context.head === undefined ? {} : { head: context.head }),
    side: context.side ?? 'base',
    ...(context.isGuess === true ? { isGuess: true } : {}),
  });
  return use === undefined ? change : { ...change, level: use.level, use };
};

const levelOf = ({ level }: SpecChange): number => SPEC_CHANGE_LEVELS.indexOf(level);

/**
 * A change of a type is one change however many places it stands at (R259),
 * and code may read any of them: it is said at the nearest, with what the use
 * of the one that is used most does. Where not every place is known, that none
 * of them is used proves nothing.
 */
const fieldChanges = (context: Context, part: Part, changes: readonly FoundChange[]): SpecChange[] =>
  changes.flatMap((change) => {
    const kind = KIND_OF[part](change);
    if (kind === undefined) return [];
    const madeAt = (field: string): SpecChange => make(context, kind, field, { base: change.base, head: change.head }, change.message);
    const nearest = madeAt(change.field);
    const elsewhere = change.elsewhere === undefined ? {} : { elsewhere: change.elsewhere };
    if (nearest.use === undefined || SPEC_CHANGE_KINDS[kind].level === 'info') return [{ ...nearest, ...elsewhere }];
    const loudest = change.places.all.slice(1).map(madeAt).reduce((one, other) => (levelOf(other) < levelOf(one) ? other : one), nearest);
    const isOpen = change.places.isMore && loudest.level === 'info' && nearest.callers.length > 0;
    return [
      {
        ...nearest,
        ...elsewhere,
        level: isOpen ? 'warning' : loudest.level,
        ...(loudest.use === undefined ? {} : { use: isOpen ? { ...loudest.use, level: 'warning', verdict: `${loudest.use.verdict}, at the places that were looked at; there are more` } : loudest.use }),
      },
    ];
  });

const isSuccess = (status: string): boolean => /^2/.test(status);

/** Two routes on the same verb, the head's path the base's with parameters put in. */
const paramsAdded = (base: string, head: string): boolean => {
  const [bv, bp = ''] = base.split(/:(.*)/s);
  const [hv, hp = ''] = head.split(/:(.*)/s);
  if (bv !== hv) return false;
  const bs = bp.split('/').filter(Boolean);
  const hs = hp.split('/').filter(Boolean);
  if (hs.length <= bs.length) return false;
  let i = 0;
  for (const segment of hs) {
    if (i < bs.length && segment === bs[i]) i += 1;
    else if (segment !== ':param') return false;
  }
  return i === bs.length;
};

const compareRoutes = (context: Context, base: WrittenSpec, head: WrittenSpec, depth: number): SpecChange[] => {
  const headOperation = context.head as SpecOperation;
  const was = at(base.document, context.operation.pointer);
  const now = at(head.document, headOperation.pointer);
  if (was === undefined || now === undefined) return [];
  const b = routeParts(was);
  const h = routeParts(now);
  const found: SpecChange[] = [];
  const sides = (left: JsonSchema | undefined, right: JsonSchema | undefined) => [
    baseOf(context, base, left),
    { document: head.document, schema: right },
  ] as const;

  if (b.body === undefined && h.body !== undefined) {
    found.push(make(context, 'request-property-added-required', 'body', { base: null, head: schemaSaid(head.document, h.body) }, 'the request now takes a body, which callers on the base side do not send'));
  } else if (b.body !== undefined && h.body === undefined) {
    found.push(make(context, 'request-property-removed', 'body', { base: schemaSaid(base.document, b.body), head: null }, 'the request takes no body any more; callers still send one'));
  } else if (b.body !== undefined && h.body !== undefined) {
    found.push(...fieldChanges(context, 'request', compareSchemas(...sides(b.body, h.body), 'body', depth, context.unread, context.isWhole)));
  }

  for (const [name, param] of h.parameters) {
    const before = b.parameters.get(name);
    if (before === undefined) {
      found.push(make(context, param.required ? 'request-property-added-required' : 'optional-property-added', name, { base: null, head: schemaSaid(head.document, param.schema) }, `head reads \`${name}\`${param.required ? ' and requires it' : ''}; base did not`));
      continue;
    }
    if (param.required && !before.required) {
      found.push(make(context, 'request-property-became-required', name, { base: schemaSaid(base.document, before.schema), head: schemaSaid(head.document, param.schema) }, `\`${name}\` could be left out in base and is required in head`));
    }
    found.push(...fieldChanges(context, 'request', compareSchemas(...sides(before.schema, param.schema), name, depth, context.unread, context.isWhole)));
  }
  for (const [name, param] of b.parameters) {
    if (h.parameters.has(name)) continue;
    found.push(make(context, 'request-property-removed', name, { base: schemaSaid(base.document, param.schema), head: null }, `head no longer reads \`${name}\`; callers may still send it`));
  }

  for (const status of Object.keys(b.responses).filter(isSuccess)) {
    if (Object.hasOwn(h.responses, status)) {
      found.push(...fieldChanges(context, 'response', compareSchemas(...sides(jsonOf(b.responses[status]), jsonOf(h.responses[status])), 'response', depth, context.unread, context.isWhole)));
      continue;
    }
    const replaced = Object.keys(h.responses).filter(isSuccess);
    found.push(make(context, 'response-status-removed', `status ${status}`, { base: status, head: replaced.join(', ') || null }, `success status ${status} is no longer answered${replaced.length === 0 ? '' : ` (head answers ${replaced.join(', ')})`}`));
  }
  for (const status of Object.keys(h.responses).filter((key) => !isSuccess(key))) {
    const before = b.responses[status];
    const description = String(h.responses[status]?.['description'] ?? '');
    if (before === undefined) {
      found.push(make(context, 'response-status-added', `status ${status}`, { base: null, head: description }, `it can now fail with ${status} (${description}), which callers may not handle`));
      continue;
    }
    if (String(before['description'] ?? '') !== description) {
      found.push(make(context, 'description-changed', `status ${status}`, { base: String(before['description'] ?? ''), head: description }, `what ${status} is answered for changed`));
    }
  }

  const added = h.guards.filter((guard) => !b.guards.includes(guard));
  if (added.length > 0) {
    const named = (parts: RouteParts, names: readonly string[]): string => names.map((name) => guardNamed(name, parts.probable.has(name))).join(', ');
    found.push(make(context, 'security-added', 'guards', { base: named(b, b.guards) || null, head: named(h, h.guards) }, `${named(h, added)} now stand${added.length === 1 ? 's' : ''} in front of it`));
  }
  return found;
};

const payloadOf = (spec: WrittenSpec, operation: SpecOperation): JsonSchema | undefined => {
  const written = at(spec.document, operation.pointer);
  const message = (written?.['messages'] as Array<{ $ref?: string }> | undefined)?.[0]?.$ref?.split('/').pop();
  const messages = (spec.document['components'] as { messages?: Record<string, { payload?: JsonSchema }> } | undefined)?.messages;
  return message === undefined ? undefined : messages?.[message]?.payload;
};

/** What an operation hands to its other end: the payload published, or each success answer. */
const handedOn = (spec: WrittenSpec, operation: SpecOperation): SchemaSide[] => {
  if (operation.kind === 'send') return [{ document: spec.document, schema: payloadOf(spec, operation) }];
  const written = at(spec.document, operation.pointer);
  if (operation.kind !== 'http' || written === undefined) return [];
  return Object.entries(routeParts(written).responses)
    .filter(([status]) => isSuccess(status))
    .map(([, response]) => ({ document: spec.document, schema: jsonOf(response) }));
};

/** What is handed on at one place, and which fields of it were asked about: every publish of a channel asks for the same ones. */
interface Published {
  shapes: SchemaSide[];
  held: Map<string, FieldHeld>;
}

const publishedAs = (shapes: SchemaSide[]): Published => ({ shapes, held: new Map() });

const heldIn = (shapes: readonly SchemaSide[], field: string): FieldHeld => {
  let isUnread = shapes.length === 0;
  for (const shape of shapes) {
    const held = fieldIn(shape, field);
    if (held === 'yes') return 'yes';
    isUnread ||= held === 'unread';
  }
  return isUnread ? 'unread' : 'no';
};

/**
 * What the other end of an operation reads now and did not before (R240): the
 * documents are the same on both sides where only a caller or a consumer
 * changed, and code that reads a field nobody sends is broken all the same.
 */
const newUseIn = (
  context: Context,
  spec: WrittenSpec,
  published: ReadonlyMap<string, Published>,
  newUseOf: NonNullable<SpecDiffOptions['newUseOf']>,
  callers: { before: SpecCaller[]; now: SpecCaller[] },
): { changes: SpecChange[]; unread: SpecUncompared[]; fits: boolean } => {
  const operation = context.head as SpecOperation;
  if (operation.kind === 'receive' || callers.now.length === 0) return { changes: [], unread: [], fits: true };
  const { shapes, held } = (operation.kind === 'send' && operation.channel !== undefined ? published.get(operation.channel) : undefined) ?? publishedAs(handedOn(spec, operation));
  const written = at(spec.document, operation.pointer);
  const body = operation.kind === 'http' && written !== undefined ? routeParts(written).body : undefined;
  const { reads, unread, fits } = newUseOf({
    operation,
    callers: callers.now,
    before: callers.before,
    isSent: (field) => {
      const known = held.get(field);
      if (known !== undefined) return known;
      const found = heldIn(shapes, field);
      held.set(field, found);
      return found;
    },
    takesBody: body !== undefined && body[UNREAD_KEY] === undefined,
  });
  const isMessage = operation.kind === 'send';
  return {
    changes: reads.map(({ field, callers: readers, isGuess }) =>
      make(
        { ...context, spec, operation, callers: readers, side: 'head', isGuess },
        isMessage ? 'message-property-read-unsent' : 'response-property-read-unsent',
        `${isMessage ? 'payload' : 'response'}.${field}`,
        { base: null, head: null },
        `${[...new Set(readers.map((reader) => reader.service))].join(', ')} now reads \`${field}\`, which ${isMessage ? 'is not published there' : 'the answer does not hold'}`,
      ),
    ),
    unread: unread.map(({ field, side, caller, isNew }) => ({
      service: caller.service,
      operation: operation.key,
      field,
      side,
      ...(caller.file === undefined ? {} : { file: caller.file }),
      ...(caller.line === undefined ? {} : { line: caller.line }),
      users: [spec.service],
      ...(isNew === undefined ? {} : { isNew }),
    })),
    fits,
  };
};

const compareMessages = (context: Context, base: WrittenSpec, head: WrittenSpec, depth: number): SpecChange[] => {
  if (context.operation.kind !== 'send') return [];
  const was = payloadOf(base, context.operation);
  const now = payloadOf(head, context.head as SpecOperation);
  return fieldChanges(context, 'message', compareSchemas(baseOf(context, base, was), { document: head.document, schema: now }, 'payload', depth, context.unread, context.isWhole));
};

const removedKind = (operation: SpecOperation, head: WrittenSpec | undefined): SpecChangeKind => {
  if (operation.kind === 'send') return 'channel-removed';
  if (operation.kind === 'receive') return 'channel-consumer-removed';
  const path = (operation.route ?? '').slice((operation.route ?? '').indexOf(':') + 1);
  const pathStays = (head?.operations ?? []).some((other) => other.route !== undefined && other.route.slice(other.route.indexOf(':') + 1) === path);
  return pathStays ? 'method-removed' : 'endpoint-removed';
};

const REMOVED_SAID: Readonly<Record<string, string>> = {
  'channel-removed': 'this service no longer publishes there',
  'channel-consumer-removed': 'this service no longer handles what is published there',
  'method-removed': 'the path no longer answers this verb',
  'endpoint-removed': 'the route is gone',
};

/** Match head operations to base ones: by key, then a channel end by action and channel. */
const pairOperations = (base: WrittenSpec, head: WrittenSpec | undefined): { pairs: Array<[SpecOperation, SpecOperation]>; removed: SpecOperation[]; added: SpecOperation[] } => {
  const identity = (operation: SpecOperation): string => (operation.kind === 'http' ? `http|${operation.route ?? operation.key}` : operation.key);
  // A service that publishes to one channel at two places has two operations of one key: each is held against its own
  // place, and one there is no place for any more against the first, since the channel is still published to.
  const known = new Map<string, SpecOperation[]>();
  for (const operation of head?.operations ?? []) known.set(identity(operation), [...(known.get(identity(operation)) ?? []), operation]);
  const open = new Map([...known].map(([key, operations]) => [key, operations.at(-1) as SpecOperation]));
  const paired = new Map<string, number>();
  const pairs: Array<[SpecOperation, SpecOperation]> = [];
  const unmatched: SpecOperation[] = [];
  for (const operation of base.operations) {
    const key = identity(operation);
    const found = known.get(key);
    if (found === undefined) {
      unmatched.push(operation);
      continue;
    }
    const at = paired.get(key) ?? 0;
    paired.set(key, at + 1);
    open.delete(key);
    pairs.push([operation, (found[at] ?? found[0]) as SpecOperation]);
  }
  const removed: SpecOperation[] = [];
  for (const operation of unmatched) {
    const same = [...open.values()].filter((other) =>
      operation.kind === 'http'
        ? other.kind === 'http' && paramsAdded(operation.route ?? '', other.route ?? '')
        : other.kind === operation.kind && other.channel === operation.channel,
    );
    // The key of a channel end says where it is only beside another of the channel, so one that came or went renames the
    // rest: the channel is still published to while any end of it is there.
    const ends = operation.kind === 'http' ? [] : (head?.operations ?? []).filter((other) => other.kind === operation.kind && other.channel === operation.channel);
    const found = same.length === 1 ? same[0] : (ends.find((other) => other.node === operation.node) ?? same[0] ?? ends[0]);
    if (found !== undefined && (same.length === 1 || operation.kind !== 'http')) {
      open.delete(identity(found));
      pairs.push([operation, found]);
      continue;
    }
    removed.push(operation);
  }
  return { pairs, removed, added: [...open.values()] };
};

const LEVEL_RANK = new Map(SPEC_CHANGE_LEVELS.map((level, rank) => [level, rank]));

/**
 * Every change from the base side's documents to the head side's, sorted by
 * level, document, operation, field and kind.
 */
export const diffSpecs = (base: readonly WrittenSpec[], head: readonly WrittenSpec[], options: SpecDiffOptions = {}): SpecDiffReport => {
  const callersOf = options.callers ?? ((operation: SpecOperation) => operation.callers);
  const depth = options.depth ?? 8;
  const useOf = options.useOf === undefined ? {} : { useOf: options.useOf };
  const identity = (spec: WrittenSpec): string => `${spec.kind}|${spec.name}`;
  const heads = new Map(head.map((spec) => [identity(spec), spec]));
  const changes: SpecChange[] = [];
  const uncompared: SpecUncompared[] = [];
  const seen = new Set<string>();
  // A channel's message is what any of its publishers sends: a consumer does not say whose it reads.
  const published = new Map<string, Published>();
  for (const spec of head) {
    for (const operation of spec.operations) {
      if (operation.kind !== 'send' || operation.channel === undefined) continue;
      const found = published.get(operation.channel);
      if (found === undefined) published.set(operation.channel, publishedAs(handedOn(spec, operation)));
      else found.shapes.push(...handedOn(spec, operation));
    }
  }
  // Only of what somebody uses: a route nobody calls has no other end to break.
  const unreadIn =
    ({ spec, operation, head: after, callers }: Context) =>
    (at: UnreadShape): void => {
      const all = [...callers, ...(after === undefined ? [] : callersOf(after))];
      const users = [...new Set(all.map((caller) => caller.service))].sort(cmp);
      if (users.length === 0) return;
      const { file, line } = after?.file === undefined ? operation : after;
      const usedAt = [...new Map(all.flatMap(({ id, service, file: from, line: on }) => (from === undefined ? [] : [[id, { service, file: from, ...(on === undefined ? {} : { line: on }) }] as const]))).values()];
      uncompared.push({
        service: spec.service,
        operation: operation.key,
        ...at,
        ...(file === undefined ? {} : { file }),
        ...(line === undefined ? {} : { line }),
        users,
        ...(usedAt.length === 0 ? {} : { usedAt }),
      });
    };

  for (const spec of base) {
    const other = heads.get(identity(spec));
    heads.delete(identity(spec));
    const { pairs, removed, added } = pairOperations(spec, other);
    for (const operation of removed) {
      const kind = removedKind(operation, other);
      changes.push(make({ spec, operation, callers: callersOf(operation), ...useOf }, kind, null, { base: operation.key, head: null }, REMOVED_SAID[kind] ?? 'removed'));
    }
    for (const operation of added) {
      changes.push(make({ spec: other as WrittenSpec, operation, callers: [], side: 'head', ...useOf }, 'endpoint-added', null, { base: null, head: operation.key }, 'added on the head side'));
    }
    for (const [was, now] of pairs) {
      const context: Context = { spec, operation: was, head: now, callers: callersOf(was), ...useOf, ...(options.isWhole === true ? { isWhole: true } : {}), ...(options.isEarlier === true ? { isEarlier: true } : {}) };
      const open: UnreadShape[] = [];
      context.unread = (at) => open.push(at);
      if (was.route !== undefined && now.route !== undefined && was.route !== now.route) {
        changes.push(make(context, 'path-param-added', null, { base: was.key, head: now.key }, `the path is now ${now.key.slice(now.key.indexOf(' ') + 1)}`));
        continue;
      }
      changes.push(...(was.kind === 'http' ? compareRoutes(context, spec, other as WrittenSpec, depth) : compareMessages(context, spec, other as WrittenSpec, depth)));
      const found = options.newUseOf === undefined ? undefined : newUseIn(context, other as WrittenSpec, published, options.newUseOf, { before: callersOf(was), now: callersOf(now) });
      // Read now and not before: what each end does now is known, and settles it. What callers send is the contract's.
      const isSettled = ({ side, field, behind }: UnreadShape): boolean =>
        behind === undefined ? side === 'base' && found !== undefined && (found.fits || !/^(?:response|payload)/.test(field)) : options.isAgreed?.(now, field) === true;
      open.filter((each) => !isSettled(each)).forEach(unreadIn(context));
      if (found === undefined) continue;
      // A publish is written once for its channel and once for its type of message: the same read is said once.
      changes.push(...found.changes.filter((change) => !seen.has(`${now.node}|${change.kind}|${change.field}`)));
      uncompared.push(...found.unread.filter((each) => !seen.has(`${now.node}|${each.service}|${each.file}|${each.line}|${each.field}`)));
      for (const change of found.changes) seen.add(`${now.node}|${change.kind}|${change.field}`);
      for (const each of found.unread) seen.add(`${now.node}|${each.service}|${each.file}|${each.line}|${each.field}`);
    }
  }
  for (const spec of heads.values()) {
    for (const operation of spec.operations) {
      changes.push(make({ spec, operation, callers: [], side: 'head', ...useOf }, 'endpoint-added', null, { base: null, head: operation.key }, 'added on the head side'));
    }
  }

  changes.sort(
    (a, b) =>
      (LEVEL_RANK.get(a.level) ?? 0) - (LEVEL_RANK.get(b.level) ?? 0) ||
      cmp(a.document, b.document) ||
      cmp(a.operation, b.operation) ||
      cmp(a.field ?? '', b.field ?? '') ||
      cmp(a.kind, b.kind),
  );
  const level = (wanted: string): number => changes.filter((change) => change.level === wanted).length;
  return {
    specDiffFormatVersion: SPEC_DIFF_FORMAT_VERSION,
    documents: { base: base.length, head: head.length },
    changes,
    summary: {
      errors: level('error'),
      warnings: level('warning'),
      infos: level('info'),
      breaking: changes.filter((change) => SPEC_CHANGE_KINDS[change.kind].level === 'error').length,
      uncalled: changes.filter((change) => change.note === NO_CALLER_NOTE).length,
    },
    ...(uncompared.length === 0 ? {} : { uncompared }),
  };
};

/** The changes at or above a level, which is what `--fail-on` fails on. */
export const SPEC_FAIL_LEVELS = ['none', 'error', 'warning'] as const;
export type SpecFailLevel = (typeof SPEC_FAIL_LEVELS)[number];

export const specFailures = (report: SpecDiffReport, failOn: SpecFailLevel): SpecChange[] =>
  failOn === 'none' ? [] : report.changes.filter((change) => change.level === 'error' || (failOn === 'warning' && change.level === 'warning'));
