/**
 * The tool list as a model reads it, with what every tool shares said once
 * (P366).
 *
 * A client hands the model each tool's name, description and input schema.
 * Most tools take the same bounds - `detail`, `maxNodes`, `offset`, `service`
 * and whatever else the common input gains - and the schema the SDK writes
 * repeats each one's type, default and range on every tool, with a `$schema`
 * header on each: more than a third of what the list costs, re-read on every
 * turn once the tools are loaded. The server's instructions say what those
 * inputs mean and their defaults once, so here each keeps only its type (and
 * `detail`, `maxNodes` and `verbose` not even that, P427), and a tool whose
 * bound differs (`get_flow`'s 60 rows) keeps what differs. The inputs are
 * checked against the full schema all the same: only the listing is thinner.
 */
import { z } from 'zod';
import { commonInput, MAX_ASKED, pageInput, serviceInput } from './tools/common.js';

type Json = Record<string, unknown>;

/** Each shared input as the SDK lists it, from the definitions every tool spreads. */
const SHARED: ReadonlyMap<string, Json> = (() => {
  const schema = z.toJSONSchema(z.object({ ...commonInput, ...pageInput, service: serviceInput }), { io: 'input' }) as { properties?: Record<string, Json> };
  return new Map(Object.entries(schema.properties ?? {}));
})();

/** One input's schema with every part the shared one says the same left out, its type kept. */
const thinned = (property: Json, shared: Json): Json => {
  const kept: Json = {};
  for (const [key, value] of Object.entries(property)) {
    if (key !== 'type' && key in shared && JSON.stringify(shared[key]) === JSON.stringify(value)) continue;
    kept[key] = value;
  }
  return kept;
};

/**
 * The lower bounds a model never needs told (P380): a list or a string of at
 * least one, a number of at least 0 or 1. Nobody asks for an empty list or a
 * depth of 0, and a call that did is still refused by the full schema; the
 * core tools are listed on every turn, so each costs every turn.
 */
const SAYS_NOTHING: ReadonlyMap<string, ReadonlySet<unknown>> = new Map([
  ['minItems', new Set([0, 1])],
  ['minLength', new Set([0, 1])],
  ['minimum', new Set([0, 1])],
]);

/**
 * A bound the instructions say once for every input it bounds (P427): the
 * plural keys (`symbols`, `ids`, `queries`, `types`, `channels`) take at most
 * `MAX_ASKED` names each, said on the instructions' line that names them.
 */
const saidOnce = (key: string, value: unknown): boolean => key === 'maxItems' && value === MAX_ASKED;

/** One input's schema without the lower bounds that say nothing, nor the bounds said once, its items' too. */
const withoutTrivialBounds = (property: Json): Json => {
  const kept: Json = {};
  for (const [key, value] of Object.entries(property)) {
    if (SAYS_NOTHING.get(key)?.has(value) === true || saidOnce(key, value)) continue;
    kept[key] = key === 'items' && value !== null && typeof value === 'object' && !Array.isArray(value) ? withoutTrivialBounds(value as Json) : value;
  }
  return kept;
};

/**
 * The shared inputs left out of the listing where they say nothing of their
 * own (P427): `detail`, `maxNodes` and `verbose`, a type each on every tool,
 * were 87 characters a tool in a listing re-sent on every request, and what
 * they mean, with their defaults, is said once in the server's instructions.
 * A call still takes them, checked against the full schema. A tool whose
 * bound differs (`get_flow`'s 60 rows) keeps it listed. `offset` stays
 * listed: a cut answer's `next` pages with it, and a client that keeps only
 * the listed inputs must still reach the rest of a list; `service` stays
 * listed too, the filter most questions take.
 */
export const UNLISTED_SHARED: ReadonlySet<string> = new Set(['detail', 'maxNodes', 'verbose']);

/** Whether a shared input, thinned, says nothing but its type: listed, it would only repeat the instructions. */
const saysNothingOwn = (name: string, kept: Json): boolean => UNLISTED_SHARED.has(name) && Object.keys(kept).every((key) => key === 'type');

/** A tool's input schema as listed: no `$schema` header, the shared inputs reduced to what they say of their own (and left out where that is nothing), no bound that says nothing. */
export const listedInputSchema = (schema: Json): Json => {
  const { $schema: _header, ...rest } = schema;
  const properties = rest['properties'];
  if (properties === null || typeof properties !== 'object') return rest;
  const out: Json = {};
  for (const [name, property] of Object.entries(properties as Record<string, Json>)) {
    const shared = SHARED.get(name);
    if (property === null || typeof property !== 'object') out[name] = property;
    else if (shared === undefined) out[name] = withoutTrivialBounds(property);
    else {
      const kept = thinned(property, shared);
      if (!saysNothingOwn(name, kept)) out[name] = withoutTrivialBounds(kept);
    }
  }
  return { ...rest, properties: out };
};

/**
 * What the graph holds that narrows a listed input (P427): `list_entries`'
 * `kind` lists only the kinds of way in the graph has, where the full schema
 * names every kind any reader makes (twelve, most of them in no one
 * project). A call is still checked against the full schema, so a kind the
 * graph does not hold is answered (with no rows), not refused.
 */
export interface ListedNarrowing {
  entryKinds?: ReadonlySet<string>;
}

/** An enum input kept to the values held, in its own order; as it is where nothing it names is held. */
const narrowedEnum = (property: unknown, held: ReadonlySet<string> | undefined): unknown => {
  if (held === undefined || property === null || typeof property !== 'object') return property;
  const values = (property as Json)['enum'];
  if (!Array.isArray(values)) return property;
  const kept = values.filter((value) => typeof value === 'string' && held.has(value));
  return kept.length === 0 ? property : { ...(property as Json), enum: kept };
};

/** One tool's listed input schema narrowed to what the graph holds. */
const narrowed = (name: string | undefined, schema: Json, narrowing: ListedNarrowing): Json => {
  const properties = schema['properties'] as Record<string, unknown> | undefined;
  if (name !== 'list_entries' || properties === undefined || !('kind' in properties)) return schema;
  return { ...schema, properties: { ...properties, kind: narrowedEnum(properties['kind'], narrowing.entryKinds) } };
};

/** A `tools/list` answer with every tool's input schema as listed; anything else as it is. */
export const listedTools = (result: unknown, narrowing: ListedNarrowing = {}): unknown => {
  if (result instanceof Promise) return result.then((answer: unknown) => listedTools(answer, narrowing));
  const answer = result as { tools?: Array<{ name?: string; inputSchema?: Json }> } | undefined;
  if (answer === undefined || answer === null || !Array.isArray(answer.tools)) return result;
  return {
    ...answer,
    tools: answer.tools.map((tool) =>
      tool.inputSchema === undefined || tool.inputSchema === null || typeof tool.inputSchema !== 'object'
        ? tool
        : { ...tool, inputSchema: narrowed(tool.name, listedInputSchema(tool.inputSchema), narrowing) },
    ),
  };
};
