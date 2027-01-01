/**
 * Two written schemas compared field by field, in the words `diff` already
 * has for a declaration that changed (`TypeFieldChange`: added, removed,
 * type, optionality).
 *
 * Both sides are documents written by the same writer, with the wire rules
 * already applied (D1), so what is compared here is what goes over the wire.
 * Component names never decide anything: a reference is followed to what it
 * names, and two shapes with the same fields under different names are the
 * same shape. A side that says it was not read (`x-flowatlas-unread`) is not
 * compared at all - a change into or out of something unread is not a change
 * anybody read (I3).
 */
import { createHash } from 'node:crypto';
import { alsoAt, elsewhereOf, heldIn, placedOnce, placeIn, placesOver, type Found, type Way } from '@flowatlas/contracts';
import { BEHIND_KEY, DEFAULT_SPEC_DEPTH, HELD_KEY, LAST_KEY, SCHEMA_REF_PREFIX, TYPE_KEY, UNREAD_KEY, type Held, type JsonSchema, type SpecUnreadReason } from '../document/write-shapes.js';
import type { TypeFieldChange } from '../diff/types.js';
import type { SpecBehind } from './types.js';

/** One side: the document a schema is in, so its references can be followed. */
export interface SchemaSide {
  document: Record<string, unknown>;
  schema: JsonSchema | undefined;
  /** Read by an earlier flowatlas, which kept nothing of what is under any key, of a tuple's three dots or of a place that may be left out (R259). */
  isEarlier?: boolean;
}

const componentsOf = (document: Record<string, unknown>): Record<string, JsonSchema> => {
  const components = (document['components'] as { schemas?: Record<string, JsonSchema> } | undefined)?.schemas;
  return components ?? {};
};

/** The schema a reference names, followed until it names no other; bounded. */
const resolve = (document: Record<string, unknown>, schema: JsonSchema | undefined): JsonSchema | undefined => {
  let found = schema;
  for (let hops = 0; hops < 16 && typeof found?.['$ref'] === 'string'; hops += 1) {
    const ref = found['$ref'] as string;
    found = ref.startsWith(SCHEMA_REF_PREFIX) ? componentsOf(document)[ref.slice(SCHEMA_REF_PREFIX.length)] : undefined;
  }
  return found;
};

const isUnread = (schema: JsonSchema | undefined): boolean => schema === undefined || typeof schema[UNREAD_KEY] === 'string';

const isOfType = (schema: JsonSchema, type: string): boolean => schema['type'] === type || (Array.isArray(schema['type']) && (schema['type'] as unknown[]).includes(type));

const isObject = (schema: JsonSchema): boolean => isOfType(schema, 'object') && schema['properties'] !== undefined;

/** `object` and no more, which is all that an earlier flowatlas wrote of one with any keys (R259). */
const isBare = (schema: JsonSchema): boolean => isOfType(schema, 'object') && schema['properties'] === undefined && schema['additionalProperties'] === undefined;

/** What is under any key a schema does not name, where it says so. */
const indexIn = (schema: JsonSchema): JsonSchema | undefined => {
  const index = schema['additionalProperties'];
  return typeof index === 'object' && index !== null ? (index as JsonSchema) : undefined;
};

/** The places of a list: those in front of the one that repeats, that one, and those after it. */
const placesIn = (schema: JsonSchema): { before: readonly JsonSchema[]; rest: JsonSchema | undefined; after: readonly JsonSchema[]; least: number } => ({
  before: (schema['prefixItems'] as JsonSchema[] | undefined) ?? [],
  rest: schema['items'] as JsonSchema | undefined,
  after: (schema[LAST_KEY] as JsonSchema[] | undefined) ?? [],
  least: (schema['minItems'] as number | undefined) ?? 0,
});

const everyPlace = (schema: JsonSchema): JsonSchema[] => {
  const { before, rest, after } = placesIn(schema);
  return [...before, ...(rest === undefined ? [] : [rest]), ...after];
};

const heldOf = (schema: JsonSchema | undefined): Held | undefined => schema?.[HELD_KEY] as Held | undefined;

/** What a path calls every key a shape does not name. */
const ANY_KEY = '*';

/** The fields of a shape, and which parts of it have fields that were not read. */
interface Fields {
  readonly properties: Readonly<Record<string, JsonSchema>>;
  /** What is under any other key. */
  readonly index?: JsonSchema;
  /** One part of it is `object`, and may have anything. */
  readonly isOpen?: boolean;
  readonly required: ReadonlySet<string>;
  readonly unread: readonly string[];
  /** What lies behind the end of a reading (R259), by the path of the field, or by the name of the part. */
  readonly behind: Behind;
}

type Behind = Readonly<Record<string, string>>;

const behindIn = (schema: JsonSchema | undefined): Behind => (schema?.[BEHIND_KEY] as Behind | undefined) ?? {};

/** What the name of a part begins with there, which no field's does. */
const PART = '&';

const MOST_PARTS_DEEP = 8;

/**
 * The fields of an object, or of all parts of an `allOf` together (R257);
 * nothing where a part is neither an object with fields nor one not read.
 */
const fieldsOf = ({ document, schema }: SchemaSide, depth = 0): Fields | undefined => {
  const found = resolve(document, schema);
  if (found === undefined || depth > MOST_PARTS_DEEP) return undefined;
  const own = indexIn(found);
  const indexed = own === undefined ? {} : { index: own };
  if (isObject(found)) return { properties: found['properties'] as Record<string, JsonSchema>, ...indexed, required: new Set((found['required'] as string[] | undefined) ?? []), unread: [], behind: behindIn(found) };
  if (own !== undefined) return { properties: {}, index: own, required: new Set(), unread: [], behind: behindIn(found) };
  if (!Array.isArray(found['allOf'])) return undefined;
  let index: JsonSchema | undefined;
  let isOpen = false;
  const properties: Record<string, JsonSchema> = {};
  const required = new Set<string>();
  const unread: string[] = [];
  const behind: Record<string, string> = { ...behindIn(found) };
  for (const member of found['allOf'] as JsonSchema[]) {
    const part = resolve(document, member);
    if (part !== undefined && isUnread(part)) {
      const name = String(part[TYPE_KEY] ?? part[UNREAD_KEY]);
      unread.push(name);
      for (const hash of Object.values(behindIn(part))) behind[`${PART}${name}`] = hash;
      continue;
    }
    // `object` beside a shape says no more than the shape does.
    if (part !== undefined && isBare(part) && part[BEHIND_KEY] === undefined) {
      isOpen = true;
      continue;
    }
    const fields = fieldsOf({ document, schema: part }, depth + 1);
    if (fields === undefined) return undefined;
    for (const [name, own] of Object.entries(fields.properties)) {
      const before = Object.hasOwn(properties, name) ? properties[name] : undefined;
      properties[name] = before === undefined || JSON.stringify(before) === JSON.stringify(own) ? own : { allOf: [before, own] };
    }
    index ??= fields.index;
    for (const name of fields.required) required.add(name);
    unread.push(...fields.unread);
    Object.assign(behind, fields.behind);
  }
  return { properties, ...(index === undefined ? {} : { index }), ...(isOpen ? { isOpen } : {}), required, unread, behind };
};

/** Whether a shape holds a field; `unread` where the shape, or a part on the way, was not read. */
export type FieldHeld = 'yes' | 'no' | 'unread';

/** The loudest of the arms' answers: one arm holding it is enough, and one not read leaves it open. */
const anyHeld = (found: readonly FieldHeld[]): FieldHeld => (found.includes('yes') ? 'yes' : found.includes('unread') ? 'unread' : 'no');

/**
 * Whether `path` (`customer.name`) is a field of a written shape (R240), as
 * code reads one: a list's element is read at the list's own path, and what is
 * read of a value that is no object (`name.length`) is that value's.
 */
export const fieldIn = (side: SchemaSide, path: string, depth = 0): FieldHeld => {
  const found = resolve(side.document, side.schema);
  if (found === undefined || isUnread(found) || depth > 16) return 'unread';
  const held = (schema: JsonSchema | undefined, rest: string): FieldHeld => fieldIn({ document: side.document, schema }, rest, depth + 1);
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    if (Array.isArray(found[key])) return anyHeld((found[key] as JsonSchema[]).filter((arm) => arm['type'] !== 'null').map((arm) => held(arm, path)));
  }
  const [name = '', ...rest] = path.split('.');
  if (found['type'] === 'array') {
    if (name in Array.prototype) return 'yes';
    // A place of a tuple is read by its number, or with the list taken apart by none.
    const inside = found['prefixItems'] !== undefined && /^\d+$/.test(name) ? rest.join('.') : path;
    return inside === '' ? 'yes' : anyHeld(everyPlace(found).map((place) => held(place, inside)));
  }
  if (!isObject(found)) return 'yes';
  const properties = found['properties'] as Record<string, JsonSchema>;
  if (Object.hasOwn(properties, name)) return rest.length === 0 ? 'yes' : held(properties[name], rest.join('.'));
  return found['additionalProperties'] === undefined || found['additionalProperties'] === false ? 'no' : 'yes';
};

/** The one arm of `anyOf: [T, {type: null}]` that is not null; nothing for any other schema. */
const nullArm = (schema: JsonSchema): JsonSchema | undefined => {
  const arms = schema['anyOf'];
  if (!Array.isArray(arms) || arms.length !== 2) return undefined;
  const others = (arms as JsonSchema[]).filter((arm) => arm['type'] !== 'null');
  return others.length === 1 ? others[0] : undefined;
};

const literal = (value: unknown): string => (typeof value === 'string' ? `'${value}'` : String(value));

/**
 * What a schema is, in a few words, never naming a component: `string`,
 * `number | null`, `'post' | 'courier'`, `string[]`, `object`. `isInOrder`
 * puts the arms of a choice in one order, for whoever compares two of these.
 */
export const schemaSaid = (document: Record<string, unknown>, schema: JsonSchema | undefined, depth = 0, isInOrder = false): string => {
  const found = resolve(document, schema);
  if (found === undefined) return 'unknown';
  const said = (inner: JsonSchema | undefined): string => schemaSaid(document, inner, depth + 1, isInOrder);
  const inOrder = (all: string[]): string[] => (isInOrder ? all.sort() : all);
  const generic = heldOf(found);
  if (generic !== undefined && depth <= 4) return `${generic.name}<${generic.args.map(said).join(', ')}>`;
  if (typeof found[UNREAD_KEY] === 'string') return `unread (${found[UNREAD_KEY] as string})`;
  if (depth > 4) return '…';
  if (Array.isArray(found['enum'])) return inOrder((found['enum'] as unknown[]).map(literal)).join(' | ');
  if (Object.hasOwn(found, 'const')) return literal(found['const']);
  const choice = (key: string, join: string): string | undefined =>
    Array.isArray(found[key]) ? inOrder((found[key] as JsonSchema[]).map(said)).join(join) : undefined;
  const composed = choice('anyOf', ' | ') ?? choice('oneOf', ' | ') ?? choice('allOf', ' & ');
  if (composed !== undefined) return composed;
  const types = Array.isArray(found['type']) ? (found['type'] as string[]) : typeof found['type'] === 'string' ? [found['type'] as string] : [];
  if (types.length === 0) return 'any';
  return types
    .map((type) => {
      if (type === 'array' && found['prefixItems'] !== undefined) {
        const { before, rest, after, least } = placesIn(found);
        const places = [...before.map((place, at) => `${said(place)}${at < least ? '' : '?'}`), ...(rest === undefined ? [] : [`...${said(rest)}[]`]), ...after.map(said)];
        return `[${places.join(', ')}]`;
      }
      if (type === 'array') return `${said(found['items'] as JsonSchema | undefined)}[]`;
      if (type === 'object' && found['additionalProperties'] !== undefined && found['properties'] === undefined) {
        return `Record<string, ${said(found['additionalProperties'] as JsonSchema)}>`;
      }
      return type === 'string' && typeof found['format'] === 'string' ? `string (${found['format'] as string})` : type;
    })
    .join(' | ');
};

const shown = (said: string | null): string => (said === null ? 'nothing' : `\`${said}\``);

/** A place whose fields were not compared (R240), and the side they were not read on. */
export interface UnreadShape {
  field: string;
  side: 'base' | 'head' | 'both';
  /** The type whose reading ended there, where it has a name. */
  type?: string;
  /**
   * Set where the head side's reading of a type ends there (R259). What lies
   * behind is another thing than it was (`changed`), was not kept by the
   * flowatlas that read the base side (`unknown`), or was read there (`new`).
   */
  behind?: SpecBehind;
  /** In how many other places the same type stands. */
  elsewhere?: number;
}

const typeIn = (...schemas: ReadonlyArray<JsonSchema | undefined>): { type?: string } => {
  const found = schemas.map((schema) => schema?.[TYPE_KEY]).find((type) => typeof type === 'string');
  return found === undefined ? {} : { type: found as string };
};

const ARMS = ['anyOf', 'oneOf', 'allOf'];

/** Every schema a path of fields leads to, through lists and each arm of a choice; none where the shape has no such field. */
const schemasAt = ({ document, schema }: SchemaSide, path: string, depth = 0): JsonSchema[] => {
  const found = resolve(document, schema);
  if (found === undefined || depth > 32) return [];
  const next = (inner: JsonSchema | undefined, rest: string): JsonSchema[] => schemasAt({ document, schema: inner }, rest, depth + 1);
  const arms = ARMS.flatMap((key) => (Array.isArray(found[key]) ? (found[key] as JsonSchema[]) : []));
  if (arms.length > 0) return arms.flatMap((arm) => next(arm, path));
  if (found['type'] === 'array') return everyPlace(found).flatMap((place) => next(place, path));
  if (path === '') return [found];
  const generic = heldOf(found);
  if (generic !== undefined) return generic.args.flatMap((arg) => next(arg, path));
  const index = indexIn(found);
  if (index !== undefined && (path === ANY_KEY || path.startsWith(`${ANY_KEY}.`))) return next(index, path.slice(ANY_KEY.length + 1));
  const properties = found['properties'] as Record<string, JsonSchema> | undefined;
  // A name may have a dot in it, so each field whose name the path begins with is asked.
  return Object.keys(properties ?? {}).flatMap((name) => (path === name ? next(properties?.[name], '') : path.startsWith(`${name}.`) ? next(properties?.[name], path.slice(name.length + 1)) : []));
};

/** Whether a place says no more than that something is there: `object` alone is what an earlier flowatlas wrote where it read no further. */
const isEnded = (schema: JsonSchema): boolean => typeof schema[UNREAD_KEY] === 'string' || isBare(schema);

/**
 * The places below two schemas where the head side's reading ends, and what
 * lies behind is another thing than on the base side, or is not known to be
 * the same: a base an earlier flowatlas read has no hash there (R259).
 */
const behindChanged = (base: SchemaSide, head: SchemaSide, path: string, before: Behind, after: Behind): UnreadShape[] =>
  Object.entries(after).flatMap(([at, hash]): UnreadShape[] => {
    if (before[at] === hash) return [];
    // A part the base side does not have is said to be new.
    if (at.startsWith(PART)) return before[at] === undefined ? [] : [{ field: path, side: 'both', type: at.slice(PART.length), behind: 'changed' }];
    const were = schemasAt(base, at);
    // A field the base side does not have is an added one, which is said as such.
    if (were.length === 0) return [];
    const field = placeIn(path, at);
    const type = typeIn(head.schema, base.schema);
    if (before[at] !== undefined) return [{ field, side: 'both', ...type, behind: 'changed' }];
    return [were.some(isEnded) ? { field, side: 'both', ...type, behind: 'unknown' } : { field, side: 'head', ...type, behind: 'new' }];
  });

/** What lies behind everything a schema leads to, each named shape once: all there is to compare of a choice of shapes, which is not taken apart. */
const behindAll = ({ document, schema }: SchemaSide): { hashes: Set<string>; type?: string } => {
  const hashes = new Set<string>();
  const met = new Set<string>();
  const waiting: unknown[] = [schema];
  let type: string | undefined;
  for (let next = waiting.pop(); waiting.length > 0 || next !== undefined; next = waiting.pop()) {
    if (Array.isArray(next)) {
      waiting.push(...next.filter((each) => each !== undefined));
      continue;
    }
    if (next === null || typeof next !== 'object') continue;
    const own = next as JsonSchema;
    if (typeof own['$ref'] === 'string') {
      if (met.has(own['$ref'])) continue;
      met.add(own['$ref']);
      waiting.push(resolve(document, own) ?? null);
      continue;
    }
    for (const hash of Object.values(behindIn(own))) hashes.add(hash);
    if (own[BEHIND_KEY] !== undefined) type ??= typeIn(own).type;
    waiting.push(...Object.entries(own).filter(([key]) => key !== BEHIND_KEY && key !== TYPE_KEY).map(([, value]) => value ?? null));
  }
  return { hashes, ...(type === undefined ? {} : { type }) };
};

const NOTHING_SENT: SpecUnreadReason = 'nothing-sent';

/** A side that carries nothing there, which is known, unlike a shape that was not read. */
const isNothing = (schema: JsonSchema | undefined): boolean => schema === undefined || schema[UNREAD_KEY] === NOTHING_SENT;

/**
 * Which side a shape was not read on; nothing where neither side carries one.
 * Below the top, a field unread on both sides is one both have, of a type from
 * outside the project: its name was compared, and that is all it has here.
 */
const unreadSide = (base: JsonSchema | undefined, head: JsonSchema | undefined, isTop: boolean): UnreadShape['side'] | undefined => {
  if (isNothing(base) && isNothing(head)) return undefined;
  if (isUnread(base) && isUnread(head)) return isTop ? 'both' : undefined;
  return isUnread(base) ? 'base' : 'head';
};

/** A change of a field, with every place it is at where the same type stands at several (R259). */
export interface FoundChange extends TypeFieldChange {
  elsewhere?: number;
  /** The nearest first, which is `field`. */
  places: { readonly all: readonly string[]; readonly isMore: boolean };
}

/** The same before its place is known, which the words name. */
type Unplaced = Omit<TypeFieldChange, 'message'> & { readonly say: (at: string) => string };

const addedOf = (field: string, isOptional: boolean, said: string): Unplaced => ({
  field,
  change: 'added',
  optional: isOptional,
  base: null,
  head: said,
  rule: null,
  say: (at) => `head has \`${at}\` as ${shown(said)}${isOptional ? '' : ' and requires it'}; base did not`,
});

const removedOf = (field: string, said: string): Unplaced => ({ field, change: 'removed', optional: true, base: said, head: null, rule: null, say: (at) => `base had \`${at}\` as ${shown(said)}; head has no such field` });

const optionalityOf = (field: string, isOptional: boolean, base: string, head: string): Unplaced => ({
  field,
  change: 'optionality',
  optional: isOptional,
  base,
  head,
  rule: null,
  say: (at) => (isOptional ? `\`${at}\` was required in base and may be left out in head` : `\`${at}\` could be left out in base and is required in head`),
});

const typeChangeOf = (field: string, base: string, head: string): Unplaced => ({
  field,
  change: 'type',
  optional: false,
  base,
  head,
  rule: null,
  say: (at) => `${at === '' ? 'the whole shape' : `\`${at}\``} was ${shown(base)} in base and is ${shown(head)} in head`,
});

/** Two shapes that are compared once, and where in them others stand. */
interface Pair {
  readonly b: JsonSchema | undefined;
  readonly h: JsonSchema | undefined;
  readonly ways: Way[];
}

/** How many of them are compared: more than any two documents have that people wrote. */
const MOST_PAIRS = 20_000;

const TOP = 'top ';

/** The arms of a choice, or the parts of an `allOf`. */
const armsIn = (schema: JsonSchema): JsonSchema[] => {
  const arms = ARMS.map((key) => schema[key]).find(Array.isArray);
  return (arms as JsonSchema[] | undefined) ?? [];
};

/** What only names a schema, or says what was not read of it. */
const NAMING: ReadonlySet<string> = new Set([TYPE_KEY, BEHIND_KEY, 'title', 'description']);

/** Keys whose list says the same in any order. */
const UNORDERED: ReadonlySet<string> = new Set([...ARMS, 'enum', 'required', 'type']);

/** A schema as one text, whatever its keys and arms are ordered by; `named` says what stands for a `$ref`. `isFields` where the keys are the names of fields. */
const textOf = (value: unknown, named: (ref: string) => string, isFields = false): string => {
  if (Array.isArray(value)) return `[${value.map((each) => textOf(each, named)).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? '';
  const own = value as JsonSchema;
  if (!isFields && typeof own['$ref'] === 'string') return named(own['$ref']);
  const said = Object.keys(own)
    .filter((key) => isFields || !NAMING.has(key))
    .sort()
    .map((key) => {
      const each = own[key];
      const isUnordered = !isFields && UNORDERED.has(key) && Array.isArray(each);
      return `${JSON.stringify(key)}:${isUnordered ? `[${each.map((one) => textOf(one, named)).sort().join(',')}]` : textOf(each, named, !isFields && key === 'properties')}`;
    });
  return `{${said.join(',')}}`;
};

const textIn = (schema: JsonSchema): string => textOf(schema, (ref) => JSON.stringify(ref));

/** Two shapes with names as one name. An `allOf` has its text for one: it has the fields of the shapes in it, which may lead to it again. */
const namesOf = (b: JsonSchema | undefined, h: JsonSchema | undefined): string | undefined => {
  const [before, now] = [b, h].map((schema) => (typeof schema?.['$ref'] === 'string' ? schema['$ref'] : Array.isArray(schema?.['allOf']) ? textIn(schema) : undefined));
  return before === undefined || now === undefined ? undefined : `${before}|${now}`;
};

/** How long the names of a pair may be: two parts with one field are both in what stands for it, again and again. */
const LONGEST_PAIR = 10_000;

/** How many names deep two arms are looked at to tell whether they are one that was renamed. */
const LIKENESS_DEPTH = 6;

/** The text of a schema of one document with no name in it. What differs further down than is looked is found when the two are compared. */
const likenessIn = (document: Record<string, unknown>): ((schema: JsonSchema) => string) => {
  const known = new Map<string, string>();
  const named = (depth: number) => (ref: string): string => {
    if (depth === 0) return '…';
    const key = `${depth} ${ref}`;
    const found = known.get(key) ?? createHash('sha256').update(textOf(resolve(document, { $ref: ref }), named(depth - 1))).digest('hex');
    known.set(key, found);
    return found;
  };
  return (schema) => textOf(schema, named(LIKENESS_DEPTH));
};

/**
 * Every field-level difference from `base` to `head`, below `prefix`; `unread`
 * is told of each place that was not compared.
 *
 * Read as data flowing from the base side to the head side, as `diff` reads a
 * declaration: `added` is a field the head side has and the base side did
 * not, `optional` says whether the head side may go without it.
 *
 * Two shapes with names are compared once, however many places lead to them
 * (R259): what changed is said at the nearest, with the others beside it.
 * `isWhole` goes on below `depth`, for documents that were written to their end.
 */
export const compareSchemas = (
  base: SchemaSide,
  head: SchemaSide,
  prefix: string,
  depth = DEFAULT_SPEC_DEPTH,
  unread?: (at: UnreadShape) => void,
  isWhole = false,
  mostPairs = MOST_PAIRS,
): FoundChange[] => {
  // What stands at the top is told apart from the same two types inside it: of the one it is said that it was not read.
  const root = `${TOP}${namesOf(base.schema, head.schema) ?? ''}`;
  const pairs = new Map<string, Pair>([[root, { b: base.schema, h: head.schema, ways: [] }]]);
  const changed: Array<Found<Unplaced>> = [];
  const notRead: Array<Found<UnreadShape>> = [];
  let isCut = false;
  const [likenessBefore, likenessNow] = [likenessIn(base.document), likenessIn(head.document)];
  // Those met with the fewest steps are compared first, so that all that is within the depth is compared.
  const byLevel: string[][] = [[root]];
  const endsIn = (b: JsonSchema | undefined, h: JsonSchema | undefined, path: string, before = behindIn(b), after = behindIn(h)): UnreadShape[] =>
    behindChanged({ document: base.document, schema: b }, { document: head.document, schema: h }, path, before, after);

  const comparePair = (key: string, from: number): void => {
    const pair = pairs.get(key) as Pair;
    const isTop = key === root;
    const types = isTop ? key.slice(TOP.length) : key;
    const push = (change: Unplaced): number => changed.push({ key, inside: change.field, same: JSON.stringify([types, change.field, change.change, change.base, change.head]), value: change });
    /** Where something is said of the end of a reading already. */
    const ended = new Set<string>();
    const leave = (at: UnreadShape): number => notRead.push({ key, inside: at.field, same: JSON.stringify([types, at]), value: at });

    const walkPlaces = (bs: JsonSchema, hs: JsonSchema, path: string, level: number): void => {
      const [was, now] = [placesIn(bs), placesIn(hs)];
      const { length } = was.before.length > now.before.length ? was.before : now.before;
      const every = everyPlace(hs);
      // Without its three dots, the one that repeats is a place as the others are.
      if (base.isEarlier === true && was.rest === undefined && now.rest !== undefined && was.before.length === every.length) {
        leave({ field: path, side: 'both', behind: 'unknown' });
        was.before.forEach((own, place) => walk(own, every[place], `${path}[${place}]`, level + 1));
        return;
      }
      for (let place = 0; place < length; place += 1) {
        const at = `${path}[${place}]`;
        const [own, other] = [was.before[place] ?? was.rest, now.before[place] ?? now.rest];
        if (own !== undefined && other !== undefined) {
          if (base.isEarlier === true && place < was.least && place >= now.least) leave({ field: at, side: 'both', behind: 'unknown' });
          else if (place < was.least !== place < now.least) push(optionalityOf(at, place >= now.least, schemaSaid(base.document, own), schemaSaid(head.document, other)));
          walk(own, other, at, level + 1);
        } else if (own === undefined && other !== undefined) push(addedOf(at, place >= now.least, schemaSaid(head.document, other)));
        else if (own !== undefined) push(removedOf(at, schemaSaid(base.document, own)));
      }
      if (was.rest !== undefined && now.rest !== undefined) walk(was.rest, now.rest, `${path}[]`, level + 1);
      else if (now.rest !== undefined && was.before.length <= now.before.length) push(addedOf(`${path}[]`, true, schemaSaid(head.document, now.rest)));
      else if (was.rest !== undefined && now.before.length <= was.before.length) push(removedOf(`${path}[]`, schemaSaid(base.document, was.rest)));
      if (was.after.length === now.after.length) was.after.forEach((own, place) => walk(own, now.after[place], `${path}[-${was.after.length - place}]`, level + 1));
      else push(typeChangeOf(path, schemaSaid(base.document, bs), schemaSaid(head.document, hs)));
    };

    /** The arms of a choice, or the parts of one with a choice in it, each with the one it is on the other side; false where which one that is is not known of all. */
    const walkArms = (bs: JsonSchema, hs: JsonSchema, path: string, level: number): boolean => {
      let [were, are] = [armsIn(bs), armsIn(hs)];
      const isChoice = were.length > 0 && are.length > 0;
      for (const [of, other] of [
        [textIn, textIn],
        [likenessBefore, likenessNow],
      ] as const) {
        const now = new Map<string, JsonSchema[]>();
        for (const arm of are) now.set(other(arm), [...(now.get(other(arm)) ?? []), arm]);
        were = were.filter((arm) => {
          const same = now.get(of(arm))?.shift();
          if (same !== undefined) walk(arm, same, path, level + 1);
          return same === undefined;
        });
        are = are.filter((arm) => now.get(other(arm))?.includes(arm) === true);
      }
      if (were.length === 1 && are.length === 1) {
        walk(were[0], are[0], path, level + 1);
        return true;
      }
      return isChoice && were.length === 0 && are.length === 0;
    };

    const walkFields = (before: Fields, after: Fields, path: string, level: number): void => {
      const { properties: bp, required: br } = before;
      const { properties: hp, required: hr } = after;
      // A part that was not read may have what the other side writes out; one both have was compared by its name.
      const isGone = before.unread.some((part) => !after.unread.includes(part));
      const isNew = after.unread.some((part) => !before.unread.includes(part));
      if (isGone || isNew) leave({ field: path, side: isNew ? 'head' : 'base' });
      else if (isTop && level === 0 && after.unread.length > 0) leave({ field: path, side: 'both' });
      for (const name of new Set([...Object.keys(bp), ...Object.keys(hp)])) {
        const at = placeIn(path, name);
        const [own, other] = [bp, hp].map((properties) => (Object.hasOwn(properties, name) ? properties[name] : undefined));
        if (own === undefined) {
          if (!isGone) push(addedOf(at, !hr.has(name), schemaSaid(head.document, other)));
          continue;
        }
        if (other === undefined) {
          if (!isNew) push(removedOf(at, schemaSaid(base.document, own)));
          continue;
        }
        if (br.has(name) !== hr.has(name)) push(optionalityOf(at, !hr.has(name), schemaSaid(base.document, own), schemaSaid(head.document, other)));
        walk(own, other, at, level + 1);
      }
      const at = placeIn(path, ANY_KEY);
      if (before.index !== undefined && after.index !== undefined) walk(before.index, after.index, at, level + 1);
      else if (after.index !== undefined && (before.isOpen === true || base.isEarlier === true)) leave({ field: path, side: 'both', behind: 'unknown' });
      else if (after.index !== undefined) push(addedOf(at, true, schemaSaid(head.document, after.index)));
      else if (before.index !== undefined && after.isOpen === true) leave({ field: path, side: 'head', behind: 'new' });
      else if (before.index !== undefined) push(removedOf(at, schemaSaid(base.document, before.index)));
    };

    const walk = (b: JsonSchema | undefined, h: JsonSchema | undefined, path: string, level: number, isOwn = false): void => {
      if (level > depth && !isWhole) return;
      const to = isOwn ? undefined : namesOf(b, h);
      if (to !== undefined) {
        if (!pairs.has(to)) {
          if (pairs.size >= mostPairs || to.length > LONGEST_PAIR) {
            isCut = true;
            return;
          }
          pairs.set(to, { b, h, ways: [] });
          (byLevel[level] ??= []).push(to);
        }
        pair.ways.push({ at: path, to });
        return;
      }
      const rb = resolve(base.document, b);
      const rh = resolve(head.document, h);
      const [held, holds] = [heldOf(rb), heldOf(rh)];
      if (held !== undefined && holds !== undefined) {
        if (held.name === holds.name && held.args.length === holds.args.length) held.args.forEach((arg, at) => walk(arg, holds.args[at], heldIn(path, held.name), level + 1));
        else push(typeChangeOf(path, schemaSaid(base.document, rb), schemaSaid(head.document, rh)));
        return;
      }
      if (isUnread(rb) || isUnread(rh)) {
        const side = unreadSide(rb, rh, isTop && level === 0);
        const ends = isUnread(rb) && isUnread(rh) ? endsIn(rb, rh, path) : [];
        if (ends.length > 0) ends.forEach(leave);
        else if (side !== undefined) leave({ field: path, side });
        return;
      }
      // `T | null` on both sides is `T` compared, the null said by the type
      // line only when one side lost or gained it.
      const bn = nullArm(rb as JsonSchema);
      const hn = nullArm(rh as JsonSchema);
      if (bn !== undefined && hn !== undefined) {
        walk(bn, hn, path, level);
        return;
      }
      const bs = rb as JsonSchema;
      const hs = rh as JsonSchema;
      const [was, now] = [schemaSaid(base.document, bs), schemaSaid(head.document, hs)];
      const isLikeNull = isOfType(bs, 'null') === isOfType(hs, 'null');
      // Of what one side says no more of than `object` it is not known whether the other says the same (R259).
      if (isWhole && isLikeNull && isBare(bs) !== isBare(hs) && isOfType(bs, 'object') && isOfType(hs, 'object')) {
        if (!ended.has(path)) leave(isBare(bs) ? { field: path, side: 'both', behind: 'unknown' } : { field: path, side: 'head', behind: 'new' });
        return;
      }
      const [before, after] = [fieldsOf({ document: base.document, schema: bs }), fieldsOf({ document: head.document, schema: hs })];
      const isRecord = (schema: JsonSchema): boolean => !isObject(schema) && indexIn(schema) !== undefined;
      if (before !== undefined && after !== undefined && !(was !== now && (isRecord(bs) || isRecord(hs)))) {
        for (const end of endsIn(bs, hs, path, before.behind, after.behind)) {
          ended.add(end.field);
          leave(end);
        }
        walkFields(before, after, path, level);
        return;
      }
      if (isOfType(bs, 'array') && isOfType(hs, 'array') && isLikeNull && (bs['prefixItems'] === undefined) === (hs['prefixItems'] === undefined)) {
        walkPlaces(bs, hs, path, level);
        return;
      }
      if (was !== now && schemaSaid(base.document, bs, 0, true) !== schemaSaid(head.document, hs, 0, true)) {
        push(typeChangeOf(path, was, now));
        return;
      }
      if (walkArms(bs, hs, path, level)) return;
      if (armsIn(bs).length > 0) {
        // Which arm is which is not known, of two that were renamed and changed at once.
        leave({ field: path, side: 'both', behind: base.isEarlier === true ? 'unknown' : 'changed' });
        return;
      }
      // The others are compared by what they say, which is nothing of where the reading of their shapes ends.
      const [then, since] = [behindAll({ document: base.document, schema: bs }), behindAll({ document: head.document, schema: hs })];
      if ([...since.hashes].some((hash) => !then.hashes.has(hash))) {
        leave({ field: path, side: 'both', ...(since.type === undefined ? {} : { type: since.type }), behind: then.hashes.size === 0 ? 'unknown' : 'changed' });
      }
    };
    walk(pair.b, pair.h, '', from, true);
  };

  for (let level = 0; level < byLevel.length; level += 1) for (const key of byLevel[level] ?? []) comparePair(key, level);
  const { placesOf } = placesOver((key) => pairs.get(key)?.ways ?? [], root);
  for (const placed of placedOnce(notRead, placesOf)) unread?.({ ...placed.value, field: placeIn(prefix, placed.all[0] as string), ...elsewhereOf(placed) });
  if (isCut) unread?.({ field: prefix, side: 'both', behind: 'large' });
  return placedOnce(changed, placesOf).map((placed): FoundChange => {
    const { say, ...change } = placed.value;
    const { isMore } = placed;
    const all = placed.all.map((place) => placeIn(prefix, place));
    const field = all[0] as string;
    const elsewhere = elsewhereOf(placed);
    return { ...change, field, ...elsewhere, places: { all, isMore }, message: `${say(field)}${elsewhere.elsewhere === undefined ? '' : `; ${alsoAt(elsewhere.elsewhere, isMore)}`}` };
  });
};
