import { createFlowatlasServer } from '@flowatlas/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { callSaid, type CardCall, type PlannedCard } from './prompt-hook.js';

/**
 * Renders prompt cards (P386) by asking the graph server itself, so a card
 * holds exactly the compact answer the tool gives an agent (the P97 rule:
 * one text per answer). Loaded only when a prompt names something, which is
 * when the hook pays for starting a server.
 */

/** The fewest rows a cut answer keeps before it is only named by its call. */
const MIN_ROWS = 2;

/**
 * The most times one call of a card is asked (P421): whole, ids only
 * (`detail: 0`), then at most four row counts (`maxNodes`), each estimated
 * from the sizes already seen. A card makes at most four calls (`dead`'s four
 * kinds), so it asks at most 24 times.
 */
export const MAX_ASKS = 6;

/** One answer the tool gave: `rows` is the `maxNodes` it was asked with, none for the whole answer and ids only. */
interface Asked {
  rows?: number;
  detail?: 0;
  text: string;
}

interface Answered {
  call: CardCall;
  said: string;
  /** Every answer asked, the whole one first. */
  asked: Asked[];
  /** The answer in the card; none when the answer is only named by its call. */
  shown?: Asked;
}

/** The services an impact answer reaches, beside the target's own. */
const crossesRepository = (text: string, target: string): boolean => {
  try {
    const answer = JSON.parse(text) as { entriesByService?: Record<string, number>; reachedByService?: Record<string, number>; throughChannels?: unknown[] };
    const own = target.split('#')[0];
    const services = [...Object.keys(answer.entriesByService ?? {}), ...Object.keys(answer.reachedByService ?? {})];
    return services.some((service) => service !== own) || (answer.throughChannels?.length ?? 0) > 0;
  } catch {
    return false;
  }
};

/** The fields of a contract answer that hold either side of a crossing. */
const SIDES: readonly string[] = ['reads', 'answer', 'callers', 'request', 'response', 'fields', 'findings', 'producers', 'consumers', 'answers', 'missing', 'unused'];

/**
 * Whether a contract card's answer says nothing (P429): an error, or none of
 * the fields that hold either side - no body read on the route's path, no
 * answer read, no caller, no request or response compared, no producer or
 * handler - so the cards it stands in for say more.
 */
export const saysNothing = (text: string): boolean => {
  try {
    const answer = JSON.parse(text) as Record<string, unknown>;
    if (answer['error'] !== undefined) return true;
    const holds = (value: unknown): boolean =>
      Array.isArray(value) ? value.length > 0 : typeof value === 'number' ? value > 0 : typeof value === 'object' && value !== null;
    return !SIDES.some((field) => holds(answer[field]));
  } catch {
    return true;
  }
};

/** Whether an answer is the whole answer: it says `complete: true` and leaves nothing out (`left`). */
export const isWhole = (text: string): boolean => {
  try {
    const answer = JSON.parse(text) as { complete?: unknown; left?: unknown };
    return answer.complete === true && (answer.left === undefined || (Array.isArray(answer.left) && answer.left.length === 0));
  } catch {
    return false;
  }
};

/** Fields of an answer that are no list of rows. */
const NOT_ROWS: ReadonlySet<string> = new Set(['next', 'left']);

/**
 * The rows an answer shows: its longest list of rows (objects; a list of
 * words, such as the kinds an answer left out, is none), no more than the
 * `maxNodes` it was asked with.
 */
const rowsOf = (asked: Asked): number | undefined => {
  let most: number | undefined;
  try {
    const answer = JSON.parse(asked.text) as Record<string, unknown>;
    for (const [field, value] of Object.entries(answer)) {
      if (Array.isArray(value) && !NOT_ROWS.has(field) && value.some((row) => typeof row === 'object' && row !== null)) most = Math.max(most ?? 0, value.length);
    }
  } catch {
    // Not an answer of rows: only what it was asked for is known.
  }
  return most === undefined ? asked.rows : Math.min(most, asked.rows ?? most);
};

/**
 * How many rows an answer can show in `target` characters, from the sizes of
 * its ids-only answers asked so far: on the line through the two nearest the
 * target, or in proportion to the one there is.
 */
const rowsFor = (answered: Answered, target: number): number | undefined => {
  const points = new Map<number, number>();
  for (const asked of answered.asked) {
    const rows = asked.detail === 0 ? rowsOf(asked) : undefined;
    if (rows !== undefined && rows > 0 && !points.has(rows)) points.set(rows, asked.text.length);
  }
  const sorted = [...points].map(([rows, length]) => ({ rows, length })).sort((a, b) => a.rows - b.rows);
  if (sorted.length === 0) return undefined;
  const proportion = (point: { rows: number; length: number }): number => Math.floor((point.rows * target) / point.length);
  if (sorted.length === 1) return proportion(sorted[0]!);
  const above = sorted.findIndex((point) => point.length > target);
  const at = above === -1 ? sorted.length - 2 : Math.max(0, above - 1);
  const low = sorted[at]!;
  const high = sorted[at + 1]!;
  const perRow = (high.length - low.length) / (high.rows - low.rows);
  if (!(perRow > 0)) return proportion(low);
  return low.rows + Math.floor((target - low.length) / perRow);
};

/** The most characters each of `lengths` may keep for them all to fit `room`: the largest ones cut to one level. */
const levelFor = (lengths: readonly number[], room: number): number => {
  const sorted = [...lengths].sort((a, b) => a - b);
  let rest = room;
  for (const [at, length] of sorted.entries()) {
    const share = Math.floor(rest / (sorted.length - at));
    if (length > share) return share;
    rest -= length;
  }
  return Number.POSITIVE_INFINITY;
};

const lineOf = (answered: Answered): string =>
  answered.shown !== undefined
    ? `${answered.said}:\n${answered.shown.text}`
    : `${answered.said}: ${(answered.asked[0]?.text ?? '').length} characters, more than this note has room for; call it.`;

/**
 * The cards' body within `room` characters: every call's answer, the largest
 * asked again smaller until all fit - ids only, then the most rows its share
 * of the room holds - an answer that fits at no size named by its call; then
 * the names past the cards, by their calls, as far as room allows.
 *
 * An answer that is whole (`complete: true`, nothing `left`) and was cut to
 * fit is then put back whole where the body stays within `wholeRoom` (P421):
 * a request saved is worth far more than the characters it adds. The other
 * answers keep what they had within `room`, so a whole answer never crowds
 * them out; a cut one is then given the rows the room left over holds.
 * `body` is undefined when no card was kept.
 */
export const renderCards = async (
  dbPath: string,
  cards: readonly PlannedCard[],
  more: readonly PlannedCard[],
  room: number,
  wholeRoom: number = room,
): Promise<{ body?: string; keys: string[]; calls: string[] }> => {
  // The hook's calls are not an agent's questions: the question log, where it is switched on by the environment, does not record them.
  const logging = process.env['FLOWATLAS_LOG_QUESTIONS'];
  delete process.env['FLOWATLAS_LOG_QUESTIONS'];
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({ dbPath, toolsPollMs: 0 });
  if (logging !== undefined) process.env['FLOWATLAS_LOG_QUESTIONS'] = logging;
  const client = new Client({ name: 'flowatlas-prompt-card', version: '0' });
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    const ask = async (call: CardCall, size: { detail?: 0; rows?: number } = {}): Promise<Asked | undefined> => {
      const args = { ...call.args, ...(size.detail === 0 ? { detail: 0 } : {}), ...(size.rows === undefined ? {} : { maxNodes: size.rows }) };
      const response = await client.callTool({ name: call.tool, arguments: args });
      if (response.isError === true) return undefined;
      const content = response.content as Array<{ type: string; text?: string }>;
      return { ...size, text: content.map((part) => part.text ?? '').join('') };
    };
    /** Asked again smaller, its text within `target` where it can be: ids only, then fewer rows, at worst named. */
    const shrink = async (answered: Answered, target: number): Promise<void> => {
      const shown = answered.shown!;
      if (shown.detail === undefined) {
        const asked = answered.asked.length < MAX_ASKS ? await ask(answered.call, { detail: 0 }) : undefined;
        if (asked !== undefined) answered.asked.push(asked);
        answered.shown = asked;
        return;
      }
      const rows = rowsOf(shown);
      if (rows === undefined || rows <= MIN_ROWS || answered.asked.length >= MAX_ASKS) {
        answered.shown = undefined;
        return;
      }
      // The last ask aims a little lower, so an estimate a row too high still leaves rows in the card.
      const aim = answered.asked.length === MAX_ASKS - 1 ? Math.floor(target * 0.9) : target;
      const wanted = Math.max(MIN_ROWS, Math.min(rows - 1, rowsFor(answered, aim) ?? rows - 1));
      const asked = answered.asked.find((each) => each.rows === wanted) ?? (await ask(answered.call, { detail: 0, rows: wanted }));
      if (asked !== undefined && !answered.asked.includes(asked)) answered.asked.push(asked);
      // An answer no smaller than the one shown (a tool that does not cut by rows) is named: every step makes the card smaller.
      answered.shown = asked !== undefined && asked.text.length < shown.text.length ? asked : undefined;
    };

    let kept: Array<{ card: PlannedCard; answers: Answered[] }> = [];
    const keep = async (card: PlannedCard): Promise<void> => {
      const answers: Answered[] = [];
      for (const call of card.calls) {
        const asked = await ask(call);
        if (asked !== undefined) answers.push({ call, said: callSaid(call), asked: [asked], shown: asked });
      }
      // A contract card that answers nothing (P429): the cards it stands in for, in its place.
      if (card.instead !== undefined && answers.every((answered) => saysNothing(answered.asked[0]!.text))) {
        for (const other of card.instead) await keep(other);
        return;
      }
      if (answers.length === 0) return;
      if (card.crossingOnly === true && !crossesRepository(answers[0]!.asked[0]!.text, String(card.calls[0]!.args['symbol'] ?? ''))) return;
      kept.push({ card, answers });
    };
    for (const card of cards) await keep(card);
    // A class's card beside the card of one of its methods (P426): the method's answers what was asked, or the contract
    // card standing in for it (P429).
    const keptKeys = new Set(kept.flatMap((each) => [each.card.key, ...(each.card.instead ?? []).map((other) => other.key)]));
    kept = kept.filter((each) => !(each.card.yieldsTo ?? []).some((key) => keptKeys.has(key)));
    if (kept.length === 0) return { keys: [], calls: [] };

    const all = kept.flatMap((each) => each.answers);
    const moreLine = more.length === 0 ? '' : `Also named here, not answered: ${more.map((card) => card.calls.map(callSaid).join(' and ')).join('; ')}.`;
    const moreSaid = moreLine.length <= room / 4 ? moreLine : more.length === 0 ? '' : `Also named here, not answered: ${more.length} more names.`;
    const lengthOf = (answered: Answered): number => lineOf(answered).length + 1;
    const total = (): number => all.reduce((sum, answered) => sum + lengthOf(answered), 0) + moreSaid.length;
    while (total() > room) {
      // The largest answer still in the card, cut to its share: the level every answer over it keeps for all to fit.
      const open = all.filter((answered) => answered.shown !== undefined);
      if (open.length === 0) break;
      const largest = open.reduce((most, answered) => (lengthOf(answered) > lengthOf(most) ? answered : most));
      const fixed = total() - open.reduce((sum, answered) => sum + lengthOf(answered), 0);
      await shrink(largest, levelFor(open.map(lengthOf), room - fixed) - (largest.said.length + 3));
    }

    // An answer whose rows were cut to fit, put back whole - its shortest whole answer, ids only where it was asked so -
    // where the body stays within `wholeRoom`; what it adds is its own. One cut to ids only is still whole: no request
    // for the rest follows, so it stays as it is.
    let added = 0;
    for (const answered of all) {
      if (answered.shown !== undefined && isWhole(answered.shown.text)) continue;
      const whole = answered.asked.filter((asked) => isWhole(asked.text)).sort((a, b) => a.text.length - b.text.length)[0];
      if (whole === undefined) continue;
      const before = lengthOf(answered);
      const cut = answered.shown;
      answered.shown = whole;
      if (total() <= wholeRoom) added += lengthOf(answered) - before;
      else answered.shown = cut;
    }
    // Then an answer as its call gives it (R229), though it says what it could not read: asking it again would only
    // repeat it, so a cut one costs a request for nothing new.
    for (const answered of all) {
      const own = answered.asked[0];
      if (own === undefined || answered.shown === own || isWhole(own.text)) continue;
      const before = lengthOf(answered);
      const cut = answered.shown;
      answered.shown = own;
      if (total() <= wholeRoom) added += lengthOf(answered) - before;
      else answered.shown = cut;
    }
    const limit = Math.min(wholeRoom, room + added);

    // A cut answer given the rows the room left over holds, within its asks.
    for (const answered of all) {
      for (let step = 0; step < MAX_ASKS && answered.shown?.rows !== undefined && answered.asked.length < MAX_ASKS; step += 1) {
        const shown: Asked = answered.shown;
        const target = shown.text.length + limit - total();
        const rows = rowsOf(shown) ?? shown.rows!;
        const tooMany = answered.asked
          .filter((asked) => asked.rows !== undefined && asked.rows > rows && asked.text.length > target)
          .reduce((least, asked) => Math.min(least, asked.rows!), Number.POSITIVE_INFINITY);
        const wanted = Math.min(rowsFor(answered, target) ?? rows, tooMany - 1);
        if (wanted <= rows) break;
        const asked = answered.asked.find((each) => each.rows === wanted) ?? (await ask(answered.call, { detail: 0, rows: wanted }));
        if (asked === undefined) break;
        if (!answered.asked.includes(asked)) answered.asked.push(asked);
        if (asked.text.length <= target) answered.shown = asked;
      }
    }

    const lines = [...all.map(lineOf), ...(moreSaid === '' ? [] : [moreSaid])];
    // Every answer named and still too long (only with very many names): the lines that fit.
    while (lines.length > 1 && lines.join('\n').length > limit) lines.pop();
    const given = (answered: Answered): boolean => answered.shown !== undefined;
    return {
      body: lines.join('\n'),
      // A name whose answer was only named is said again next time, with room to answer it.
      keys: kept.filter((each) => each.answers.some(given)).map((each) => each.card.key),
      calls: all.filter(given).map((answered) => answered.said),
    };
  } finally {
    await client.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
};
