/**
 * The two ends of each crossing behind the place where a type is not read any
 * further (R259).
 *
 * The documents of two revisions say what a service gives, and not what the
 * code at the other end takes it for. Both ends are here, as the contracts
 * have them: what lies behind the end of a reading has a hash on each, so it
 * is known whether it changed, and whether the two still say the same.
 */
import { excusedBoundaries, lookupOf, withoutLine, type CheckOptions, type Exchange } from '@flowatlas/contracts';
import { behindOf, KNOWN_META, USES_META, type ProjectGraph } from '@flowatlas/core';
import { compareSchemas, typeToJsonSchema, type SchemaSide, type SpecOperation, type SpecUncompared, type UnreadShape } from '@flowatlas/linker';

type End = 'sender' | 'receiver';

/** The part of an operation a crossing is about, and the end of it no document says anything of. */
const PARTS: Readonly<Record<Exchange['direction'], { part: string; far: End }>> = {
  request: { part: 'body', far: 'sender' },
  response: { part: 'response', far: 'receiver' },
  payload: { part: 'payload', far: 'receiver' },
};

interface Side {
  readonly graph: ProjectGraph;
  readonly written: Map<string, SchemaSide>;
}

const sideOf = (graph: ProjectGraph): Side => ({ graph, written: new Map() });

/** What one end declares, written to where its reading ends; nothing for one that declares no type. */
const declaredAt = ({ graph, written }: Side, exchange: Exchange, end: End): SchemaSide | undefined => {
  const { service, symbol, typeId } = exchange[end];
  if (typeId === null) return undefined;
  const isHandler = (exchange.direction === 'response') === (end === 'sender');
  const at = { symbol, isHandler, ...(isHandler ? {} : { call: exchange.edge.from }) };
  const key = JSON.stringify([service, end, typeId, at]);
  const known = written.get(key);
  if (known !== undefined) return known;
  const { schema, components } = typeToJsonSchema(typeId, { type: (id) => graph.types[id] }, { side: end, comparedOf: service, at });
  const found: SchemaSide = { document: { components: { schemas: components } }, schema };
  written.set(key, found);
  return found;
};

/** The places in `head` where its reading ends and `base` is not known to have the same behind it. */
const endsApart = (base: SchemaSide, head: SchemaSide, part: string): UnreadShape[] => {
  const found: UnreadShape[] = [];
  compareSchemas(base, head, part, undefined, (at) => (at.behind === undefined ? undefined : found.push(at)), true);
  return found;
};

/** Without the line of either end: a call that moved is the same one. */
export const crossingKey = ({ edge, direction, sender, receiver }: Pick<Exchange, 'edge' | 'direction' | 'sender' | 'receiver'>): string =>
  JSON.stringify([withoutLine(edge.from), edge.type, withoutLine(edge.to), direction, withoutLine(sender.symbol), withoutLine(receiver.symbol)]);

const isAt = ({ edge }: Exchange, { kind, node, channel }: SpecOperation): boolean =>
  kind === 'http' ? edge.to === node : [edge.from, edge.to].some((id) => id === node || id === channel);

export interface BehindEnds {
  /** Whether everybody at the other end of an operation says the same as it does wherever a reading ends. */
  isAgreed: (operation: SpecOperation, field: string) => boolean;
  /** What changed behind the end of a reading at the end no document has, with where it is. */
  changed: (operations: readonly SpecOperation[]) => SpecUncompared[];
}

const NOTHING: BehindEnds = { isAgreed: () => false, changed: () => [] };

export const behindEnds = (before: ProjectGraph, now: ProjectGraph, options: CheckOptions = {}, isEarlier = false): BehindEnds => {
  if (Object.values(now.types).every((entry) => Object.keys(behindOf(entry)).length === 0 && [KNOWN_META, USES_META].every((key) => entry.meta?.[key] === undefined))) return NOTHING;
  const [base, head] = [sideOf(before), sideOf(now)];
  const exchanges = excusedBoundaries(lookupOf(now), options);

  const agreed = new Map<Exchange, boolean>();
  const isAgreedAt = (exchange: Exchange): boolean => {
    const known = agreed.get(exchange);
    if (known !== undefined) return known;
    const [sent, wanted] = [declaredAt(head, exchange, 'sender'), declaredAt(head, exchange, 'receiver')];
    const [here, there] = sent === undefined || wanted === undefined ? [undefined, undefined] : [endsApart(sent, wanted, '.'), endsApart(wanted, sent, '.')];
    // What the receiver says no more of than that it is an object is no claim about what the sender's is.
    const isOpen = ({ field }: UnreadShape): boolean => there?.some((other) => other.field === field && other.behind === 'unknown') === true;
    const found = here !== undefined && there !== undefined && here.every((end) => end.behind === 'new' && isOpen(end)) && there.every(({ behind }) => behind === 'unknown');
    agreed.set(exchange, found);
    return found;
  };

  return {
    isAgreed: (operation, field) => {
      const here = exchanges.filter(({ exchange }) => field.startsWith(PARTS[exchange.direction].part) && isAt(exchange, operation));
      const isThere = (id: string): boolean => here.some(({ exchange: { edge } }) => edge.from === id || edge.to === id);
      return here.length > 0 && operation.callers.every(({ id }) => isThere(id)) && here.every(({ exchange, isExcused }) => isExcused || isAgreedAt(exchange));
    },
    changed: (operations) => {
      const were = new Map<string, Exchange[]>();
      for (const { exchange } of excusedBoundaries(lookupOf(before), options)) were.set(crossingKey(exchange), [...(were.get(crossingKey(exchange)) ?? []), exchange]);
      const nodes = new Map(now.nodes.map((node) => [node.id, node]));
      const found = new Map<string, SpecUncompared>();
      for (const { exchange, isExcused } of exchanges) {
        const was = were.get(crossingKey(exchange))?.shift();
        if (was === undefined || isExcused) continue;
        const { part, far } = PARTS[exchange.direction];
        const [then, since] = [declaredAt(base, was, far), declaredAt(head, exchange, far)];
        if (then === undefined || since === undefined) continue;
        const ends = endsApart(isEarlier ? { ...then, isEarlier } : then, since, part);
        if (ends.length === 0 || isAgreedAt(exchange)) continue;
        const [mine, other] = [exchange[far], exchange[far === 'sender' ? 'receiver' : 'sender']];
        const [at, there] = [nodes.get(mine.symbol), nodes.get(other.symbol)];
        for (const end of ends) {
          const row: SpecUncompared = {
            service: mine.service,
            operation: operations.find((operation) => operation.kind !== 'receive' && isAt(exchange, operation))?.key ?? exchange.edge.to,
            ...end,
            ...(at?.file === undefined ? {} : { file: at.file }),
            ...(at?.line === undefined ? {} : { line: at.line }),
            users: [other.service],
            ...(there?.file === undefined ? {} : { usedAt: [{ service: other.service, file: there.file, ...(there.line === undefined ? {} : { line: there.line }) }] }),
          };
          found.set(JSON.stringify(row), row);
        }
      }
      return [...found.values()];
    },
  };
};
