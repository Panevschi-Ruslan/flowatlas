/**
 * What a caller or a consumer does now that it did not before, against what
 * the other end sends (R240).
 *
 * The documents of two revisions say what a service gives. Where only the
 * code that takes it changed, they are the same document twice, and a consumer
 * that reads a field by its new name before anything publishes it would pass
 * as no change at all.
 */
import { MESSAGE_TYPES_META, type GraphNode } from '@flowatlas/core';
import type { GraphDb, SpecCaller, SpecNewUse, SpecNewUseContext } from '@flowatlas/linker';
import { answerReadingOf, consumerReading, isWrapping, readsField, shapeFields, unwrapped } from '@flowatlas/mcp';
import type { UseGraphs } from './api-use.js';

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
  const declared = shapeFields(db, edgeTo(db, caller, target)?.returns);
  return declared === undefined ? undefined : { fields: declared, isWhole: true };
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
    const bodyOf = (db: GraphDb, caller: SpecCaller): string[] | undefined => shapeFields(db, edgeTo(db, caller, operation.node)?.params?.[0]);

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
    const bodies = kept<boolean>();
    const sentBody = (service: string): boolean => bodies(service, () => (byService.get(service) ?? []).some((each) => bodyOf(graphs.base, each) !== undefined));

    const reads = new Map<string, { callers: SpecCaller[]; isGuess: boolean }>();
    const unread: SpecNewUse['unread'] = [];
    let fits = true;
    for (const caller of callers) {
      const { count, wasRead, fields: readBefore, isKnown } = beforeOf(caller.service);
      const now = readingOf('head', caller);
      fits &&= now?.isWhole === true && now.fields.every((field) => isWrapping(field) || sent(field) === 'yes');
      if ((now === undefined || !now.isWhole) && wasRead && count > 0) unread.push({ field: part, side: 'head', caller });
      for (const field of new Set(now?.fields ?? [])) {
        if (isWrapping(field) || readBefore.some((each) => readsField(each, field) || readsField(field, each)) || sent(field) !== 'no') continue;
        const found = reads.get(field) ?? { callers: [], isGuess: false };
        reads.set(field, { callers: [...found.callers, caller], isGuess: found.isGuess || !isKnown });
      }
      if (takesBody && bodyOf(graphs.head, caller) === undefined) {
        const wasSent = count === 0 || sentBody(caller.service);
        unread.push({ field: 'body', side: wasSent ? 'head' : 'both', caller, ...(count === 0 ? { isNew: true as const } : {}) });
      }
    }
    return { reads: [...reads].map(([field, found]) => ({ field, ...found })), unread, fits };
  };
};
