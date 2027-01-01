/**
 * What a caller or a consumer does now that it did not before, against what
 * the other end sends (R240).
 *
 * The documents of two revisions say what a service gives. Where only the
 * code that takes it changed, they are the same document twice, and a consumer
 * that reads a field by its new name before anything publishes it would pass
 * as no change at all.
 */
import { MESSAGE_TYPES_META, parseTypeRef, readingFor, writtenAt, type GraphNode, type TypeEntry, type TypeRefAst } from '@flowatlas/core';
import type { GraphDb, SpecCaller, SpecNewUse, SpecNewUseContext } from '@flowatlas/linker';
import { answerReadingOf, consumerReading, isWrapping, readsField, shapeFields, unwrapped } from '@flowatlas/mcp';
import type { UseGraphs } from './api-use.js';
import { sameCallers } from './same-caller.js';

/** The fields one end reads, and whether that is all of them; undefined where they were not read. */
interface EndReading {
  fields: string[];
  isWhole: boolean;
}

/** The type of message a publish sends, where it says one. */
const typeOf = (db: GraphDb, producer: string): string | undefined => {
  const types = (db.node(producer)?.meta?.[MESSAGE_TYPES_META] as unknown[] | undefined) ?? [];
  return types.length === 1 && typeof types[0] === 'string' ? types[0] : undefined;
};

const edgeTo = (db: GraphDb, caller: SpecCaller, target: string) => {
  const edges = db.edgesFrom(caller.id, [caller.via]);
  return edges.find((edge) => edge.to === target) ?? edges[0];
};

/** What a consumer reads of a message. A field it checks for first is not one it counts on. */
const ofMessage = (db: GraphDb, node: GraphNode, type: string | undefined): EndReading | undefined => {
  const reading = consumerReading(db, node, type);
  if (!reading.known) return undefined;
  return { fields: reading.reads.filter((row) => row.guarded !== true).map((row) => row.field), isWhole: reading.unread.length === 0 };
};

/** What a request's client reads of the answer; where no reader followed it, the fields it declares the answer to have. */
const ofAnswer = (db: GraphDb, caller: SpecCaller, target: string): EndReading | undefined => {
  const reading = answerReadingOf(db, caller.id);
  if (reading.known) {
    return {
      fields: reading.reads.filter((row) => !reading.guarded.has(`${row.field}|${row.id}|${row.line}`)).map((row) => row.field),
      isWhole: reading.unread.length === 0,
    };
  }
  const declared = shapeFields(db, edgeTo(db, caller, target)?.returns, { service: caller.service });
  return declared === undefined ? undefined : { fields: declared, isWhole: true };
};

/** Whether a type was read in all its parts, where it has no fields to name: a record, a list, a tuple of what was (R259). */
const isReadWhole = (typeOf: (id: string) => TypeEntry | undefined, ast: TypeRefAst): boolean => {
  const isRead = (part: TypeRefAst): boolean => isReadWhole(typeOf, part);
  switch (ast.kind) {
    case 'array':
      return isRead(ast.element);
    case 'tuple':
      return ast.elements.every(isRead);
    case 'generic':
      return ast.args.length > 0 && ast.args.every(isRead);
    case 'union':
    case 'intersection':
      return ast.members.every(isRead);
    case 'id':
      return ![undefined, 'external', 'unknown'].includes(typeOf(ast.id)?.kind);
    case 'primitive':
      return !['object', 'any', 'unknown'].includes(ast.name);
    default:
      return true;
  }
};

/** Whether a type sent as a body is one of others that were all read; the text of a record is only `object`. */
const isOfRead = (db: GraphDb, ref: string | undefined, { service, id: call }: SpecCaller, symbol: string): boolean => {
  if (ref === undefined) return false;
  const typeOf = (id: string): TypeEntry | undefined => readingFor(db.type(id), service);
  try {
    const ast = parseTypeRef(writtenAt(typeOf, service, ref, symbol, { isSent: true, isHandler: false, call }).ref);
    return ['array', 'tuple', 'generic', 'object'].includes(ast.kind) && isReadWhole(typeOf, ast);
  } catch {
    return false;
  }
};

/** Keeps each answer by its key, one that is undefined as well. */
const kept = <T>(): ((key: string, make: () => T) => T) => {
  const held = new Map<string, T>();
  return (key, make) => {
    if (!held.has(key)) held.set(key, make());
    return held.get(key) as T;
  };
};

/** What one service did at an operation before: read of all its callers there once. */
interface Before {
  count: number;
  wasRead: boolean;
  fields: readonly string[];
  /** It read something, and nothing that is not sent. */
  isKnown: boolean;
}

/**
 * The reads and sends of an operation's other end that are new on the head
 * side. A new read of what is not sent is certain where every field that
 * service read before was one that is sent; where it already read others,
 * something adds fields on the way that was not read, and it is a guess.
 *
 * A consumer is asked about once for each publish of its channel, and what a
 * service read before once for each of its callers: each is read once.
 */
export const newUseOf = (graphs: UseGraphs): ((at: SpecNewUseContext) => SpecNewUse) => {
  const messages = kept<EndReading | undefined>();
  return ({ operation, callers, before, isSent, takesBody }) => {
    const isMessage = operation.kind === 'send';
    const part = isMessage ? 'payload' : 'response';
    const held = kept<ReturnType<typeof isSent>>();
    const sent = (field: string): ReturnType<typeof isSent> =>
      held(field, () => {
        const inner = unwrapped(field);
        const found = isSent(field);
        return found === 'yes' || inner === undefined ? found : isSent(inner);
      });
    const types = kept<string | undefined>();
    const readingOf = (side: keyof UseGraphs, caller: SpecCaller): EndReading | undefined => {
      const db = graphs[side];
      const read = (): EndReading | undefined => {
        const node = db.node(caller.id);
        if (node === undefined) return undefined;
        return isMessage ? ofMessage(db, node, type) : ofAnswer(db, caller, operation.node);
      };
      const type = isMessage ? types(side, () => typeOf(db, operation.node)) : undefined;
      return isMessage ? messages(JSON.stringify([side, caller.id, type]), read) : read();
    };

    const byService = new Map<string, SpecCaller[]>();
    for (const each of before) {
      const same = byService.get(each.service);
      if (same === undefined) byService.set(each.service, [each]);
      else same.push(each);
    }
    const befores = kept<Before>();
    const beforeOf = (service: string): Before =>
      befores(service, () => {
        const were = (byService.get(service) ?? []).map((each) => readingOf('base', each));
        const fields = [...new Set(were.flatMap((reading) => reading?.fields ?? []))];
        return {
          count: were.length,
          wasRead: were.every((reading) => reading?.isWhole === true),
          fields,
          isKnown: fields.length > 0 && fields.every((field) => isWrapping(field) || sent(field) !== 'no'),
        };
      });
    // A consumer is a function of its own, and its id says no line.
    const ownerOf = (side: keyof UseGraphs, caller: SpecCaller): string => (isMessage ? caller.id : (graphs[side].edgesTo(caller.id, ['calls'])[0]?.from ?? caller.id));
    const isBodyRead = (side: keyof UseGraphs, caller: SpecCaller): boolean => {
      const db = graphs[side];
      const sent = edgeTo(db, caller, operation.node)?.params?.[0];
      return shapeFields(db, sent, { service: caller.service }) !== undefined || isOfRead(db, sent, caller, ownerOf(side, caller));
    };
    const likenesses = kept<string>();
    const likenessOf = (side: keyof UseGraphs, caller: SpecCaller): string =>
      likenesses(JSON.stringify([side, caller.id]), () => {
        const [db, owner] = [graphs[side], ownerOf(side, caller)];
        const calls = db.edgesFrom(owner, ['calls']).map(({ to }) => to).filter((to) => db.node(to)?.type === 'method');
        return JSON.stringify([db.node(owner)?.meta?.['signature'] ?? null, db.edgesTo(owner, ['calls']).map(({ from }) => from).sort(), calls.sort()]);
      });
    const amounts = kept<number>();
    const readOf = (side: keyof UseGraphs, caller: SpecCaller): number =>
      amounts(JSON.stringify([side, caller.id]), () => Number(readingOf(side, caller)?.isWhole === true) + Number(!isMessage && isBodyRead(side, caller)));
    const was = sameCallers(before, callers, { ownerOf, likenessOf, readOf });

    const reads = new Map<string, { callers: SpecCaller[]; isGuess: boolean }>();
    const unread: SpecNewUse['unread'] = [];
    let fits = true;
    for (const caller of callers) {
      const { count, wasRead, fields: readBefore, isKnown } = beforeOf(caller.service);
      const old = was.get(caller);
      const now = readingOf('head', caller);
      fits &&= now?.isWhole === true && now.fields.every((field) => isWrapping(field) || sent(field) === 'yes');
      if ((now === undefined || !now.isWhole) && count > 0) {
        if (old === undefined ? wasRead : readingOf('base', old)?.isWhole === true) unread.push({ field: part, side: 'head', caller, ...(old === undefined ? { isNew: true as const } : {}) });
      }
      for (const field of new Set(now?.fields ?? [])) {
        if (isWrapping(field) || readBefore.some((each) => readsField(each, field) || readsField(field, each)) || sent(field) !== 'no') continue;
        const found = reads.get(field) ?? { callers: [], isGuess: false };
        reads.set(field, { callers: [...found.callers, caller], isGuess: found.isGuess || !isKnown });
      }
      if (takesBody && !isBodyRead('head', caller)) {
        unread.push({ field: 'body', side: old === undefined || isBodyRead('base', old) ? 'head' : 'both', caller, ...(old === undefined ? { isNew: true as const } : {}) });
      }
    }
    return { reads: [...reads].map(([field, found]) => ({ field, ...found })), unread, fits };
  };
};
