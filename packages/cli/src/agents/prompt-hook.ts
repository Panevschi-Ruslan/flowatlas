import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { MEMBER, readCardNamesAt, routeKey, type CardIndex, type CardName } from './card-names.js';

/**
 * Prompt cards (P386): before the first turn, what the graph says about the
 * things a prompt names.
 *
 * Claude Code runs this hook when a prompt is submitted, with the prompt on
 * stdin. Where the prompt names something the graph holds - a route said
 * aloud or as a path, `Class.method`, a backticked identifier, a channel, an
 * `UPPER_SNAKE` message type, a service named beside "dead", "unused" or
 * "nothing calls" - it adds the compact answer the tool for that thing gives,
 * rendered by the graph server's own tools, so a question the graph answers
 * needs no call to ask it; a question about what crosses one of them - a
 * body's fields, a payload, the same name (`CONTRACT`) - gets `check_contract`'s
 * answer in place of the cards that hold no field (P429). Otherwise it says
 * nothing.
 *
 * Bounded so it never costs more than it saves: at most `MAX_NAMES` names and
 * `MAX_CARD_CHARS` characters (`MAX_WHOLE_CARD_CHARS` where that holds a whole
 * answer it would cut), each name once per session, a name only where
 * it is spelled exactly as the graph holds it. Telling whether a prompt names
 * anything is one flat file read (`card-names.json`, written by `build`); the
 * graph server is loaded only when it does. The prompt is read here and
 * nowhere else: never written, never logged. Like the search hook it adds and
 * never refuses (P227 D3): anything it cannot do is silence and exit 0.
 */
export const MAX_NAMES = 3;
export const MAX_CARD_CHARS = 2000;
/**
 * The most a card runs to where the room past `MAX_CARD_CHARS` holds whole
 * answers (`complete: true`, nothing left) it would otherwise cut (P421).
 * A cut answer costs the agent a request for the rest, and a request re-sends
 * the whole conversation (tens of thousands of tokens); 3,000 characters more
 * is about 750 tokens. It holds about 35 of `dead`'s compact rows; the other
 * answers keep what they get within `MAX_CARD_CHARS`.
 */
export const MAX_WHOLE_CARD_CHARS = 5000;
/** Past this the hook gives up and says nothing; a prompt waits for it. */
export const PROMPT_DEADLINE_MS = 5000;
/** A prompt this long is read up to here. */
const MAX_PROMPT = 20_000;
/** Sessions whose cards are remembered. */
const SESSIONS_KEPT = 50;
export const CARDS_SEEN_FILE = 'cards-seen.json';

/** A tool call a card makes. */
export interface CardCall {
  tool: string;
  args: Record<string, unknown>;
}

/** One name of the prompt and the calls that answer for it. */
export interface PlannedCard {
  /** Remembered per session: a node's id, or `dead:<service>`. */
  key: string;
  calls: CardCall[];
  /** Kept only where its answer reaches another repository (a method nothing else marks as crossing one). */
  crossingOnly?: true;
  /**
   * Left out where a card of one of these keys is kept beside it (P426): a
   * class's card where the prompt names one of its methods, whose own card
   * answers the question asked; the class's card is kept where that method's
   * card is not (a method reached only inside its repository).
   */
  yieldsTo?: string[];
  /**
   * The cards this one stands in for (P429): a contract card's, made only
   * where it gives no answer - its call fails, or its answer holds nothing of
   * either side - in its place. Its answer names the caller and the route, so
   * the route's `who_calls` and the caller's `find_symbol` would say again
   * what it says without the fields asked about.
   */
  instead?: PlannedCard[];
}

/** A name as a prompt writes it. */
interface Spelled {
  text: string;
  at: number;
  quoted: boolean;
}

const VERBS = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS';
/**
 * Words that make a service named beside them a question about what nothing
 * uses (English only, P418): dead, unused, uncalled, unreferenced, orphaned;
 * not, never or n't (a word between allowed) used, called, referenced, invoked
 * or hit; nothing, no one, nobody, no code, no caller or no client, up to
 * eight words before (a word in brackets one of them, R225), calls, uses,
 * hits, reaches, invokes, requests, or sends a request; no callers;
 * still used, called or needed; used, called or referenced anywhere; called or
 * used by anything; safe to remove, delete or drop. Listed in docs/mcp.md.
 */
export const UNUSED = new RegExp(
  [
    'dead',
    'unused',
    'uncalled',
    'unreferenced',
    'orphan(?:ed)?',
    "(?:not|never|\\w+n[’']t)(?: \\w+)? (?:used|called|referenced|invoked|hit)",
    "(?:nothing|no ?one|nobody|no (?:code|caller|client|service|repo(?:sitory)?|app|frontend))(?: [\\w'’()-]+){0,8}? (?:calls?|uses?|hits?|reach(?:es)?|invokes?|requests?|sends? (?:an? |any )?requests?)",
    '(?:no|zero|without(?: any)?) callers',
    'still (?:used|called|needed)',
    '(?:used|called|referenced) anywhere',
    '(?:called|used) by (?:anything|anyone|anybody)',
    'safe to (?:remove|delete|drop)',
  ]
    .map((words) => `\\b${words}\\b`)
    .join('|'),
  'i',
);

/** What of a service a question about what nothing uses asks for, by `dead`'s kinds: the words for each, written in lower case or with a capital (P418). */
const DEAD_KIND_WORDS: ReadonlyArray<readonly [kind: string, words: RegExp]> = [
  ['entries', /\b(?:[Rr]outes?|[Ee]ndpoints?|[Ww]ays in|[Ee]ntry points?|[Ee]ntries|[Hh]andlers?)\b/],
  ['channels', /\b(?:[Cc]hannels?|[Ee]vents?|[Tt]opics?|[Qq]ueues?|[Mm]essages?)\b/],
  ['providers', /\b(?:[Pp]roviders?|[Ii]njectables?|[Cc]lasses)\b/],
  ['methods', /\b(?:[Mm]ethods?|[Ff]unctions?)\b/],
];

/**
 * Words that make a route, a caller of one, a channel or a message type named
 * beside them a question about what crosses it (English only, P429): contract;
 * payload; DTO; a request, response, reply, answer, message or event body;
 * a body's, request's, response's, reply's, answer's, payload's, message's or
 * event's fields, shape, keys or properties; field, up to the sentence's end,
 * before sends, sent, reads, read, expects, receives, takes or accepts; sends
 * or sent before reads, expects or receives in one sentence, and the other way
 * round; the same name; under another, a different or other name; renamed
 * field; field name; mismatch; reads of or from the answer, response or reply.
 * Not "the response changes shape" nor "send requests to": a blast radius and
 * a question of who calls keep their cards. Listed in docs/mcp.md.
 */
export const CONTRACT = new RegExp(
  [
    'contracts?',
    'payloads?',
    'dtos?',
    '(?:request|response|reply|answer|message|event) bod(?:y|ies)',
    "(?:bod(?:y|ies)|request|response|reply|answer|payload|message|event)(?:['’]s)? (?:fields?|shapes?|keys?|propert(?:y|ies))",
    'fields?\\b[^.?!]{0,60}?\\b(?:sends?|sent|reads?|read|expects?|receives?|takes?|accepts?)',
    '(?:sends?|sent)\\b[^.?!]{0,80}?\\b(?:reads?|expects?|receives?)',
    '(?:reads?|expects?|receives?)\\b[^.?!]{0,80}?\\b(?:sends?|sent)',
    'same names?',
    '(?:under|by|with) (?:another|a different|other) names?',
    'renamed fields?',
    'field names?',
    'mismatch(?:es|ed)?',
    'reads? (?:of|from) (?:the|its) (?:answer|response|reply)',
  ]
    .map((words) => `\\b${words}\\b`)
    .join('|'),
  'i',
);

/** `Class.method` as a question about one method writes it; not a file (`Main.ts`, `Main.py`) or a runtime (`Node.js`). */
const CLASS_MEMBER = /^[A-Z][\w$]*\.(?!(?:js|ts|jsx|tsx|mjs|cjs|json|py)$)[a-z_$][\w$]*$/;

/** A word naming a service as one in prose: `the orders service`, `the shop repo`. */
const SERVICE_NOUN = /^['’]?s?\s+(?:service|repo|repository)\b/i;

/** The calls that answer what nothing uses in a service: `dead` once for each kind the prompt names, or with its own default. */
export const deadCallsFor = (service: string, prompt: string): CardCall[] => {
  const kinds = DEAD_KIND_WORDS.filter(([, words]) => words.test(prompt)).map(([kind]) => kind);
  return kinds.length === 0 ? [{ tool: 'dead', args: { service } }] : kinds.map((kind) => ({ tool: 'dead', args: { service, kind } }));
};

/** Trailing punctuation a sentence puts after a name, and a call's empty brackets. */
const trimmed = (word: string): string => word.replace(/\(\)$/, '').replace(/[.,:;!?]+$/, '').replace(/\(\)$/, '');

/** Every name the prompt spells, in order: backticked spans, routes with their verb, paths, and words. */
const spellingsOf = (prompt: string): { routes: Array<{ verb?: string; key: string; at: number }>; words: Spelled[] } => {
  const routes: Array<{ verb?: string; key: string; at: number }> = [];
  const words: Spelled[] = [];
  const said = new Set<number>();
  const route = (verb: string | undefined, path: string, at: number): void => {
    const key = routeKey(trimmed(path));
    if (!/[A-Za-z]/.test(key)) return;
    routes.push({ ...(verb === undefined ? {} : { verb: verb.toUpperCase() }), key, at });
  };
  for (const match of prompt.matchAll(/`([^`\n]{1,200})`/g)) {
    const inner = trimmed(match[1]!.trim());
    const at = match.index;
    const aloud = new RegExp(`^(${VERBS})\\s+(/\\S*)$`, 'i').exec(inner);
    if (aloud !== null) route(aloud[1], aloud[2]!, at);
    else if (inner.startsWith('/')) route(undefined, inner, at);
    else words.push({ text: inner, at, quoted: true });
    said.add(at);
  }
  for (const match of prompt.matchAll(new RegExp(`\\b(${VERBS})\\s+\`?(/[^\\s\`'",;()]*)`, 'gi'))) {
    route(match[1], match[2]!, match.index);
    said.add(match.index + match[0].indexOf('/'));
  }
  for (const match of prompt.matchAll(/(^|[\s('"])(\/[^\s`'",;()]+)/g)) {
    const at = match.index + match[1]!.length;
    if (!said.has(at)) route(undefined, match[2]!, at);
  }
  for (const match of prompt.matchAll(/[^\s,;()"'`<>]+/g)) {
    const text = trimmed(match[0]);
    if (text.length >= 4 && !text.startsWith('/')) words.push({ text, at: match.index, quoted: false });
  }
  return { routes, words };
};

/**
 * Whether a word written without backticks is a name rather than prose: it
 * holds something other than letters (`Class.method`, `order.created`,
 * `ORDER_PAID`, `shop:*:orders`). A plain word (`orders`, `PAID`,
 * `fetchOrders`) is a name only in backticks.
 */
const spelledLikeName = (text: string): boolean => /[^A-Za-z]/.test(text);

/** The calls that answer for a name, by what it is. */
export const callsFor = (name: CardName): PlannedCard => {
  switch (name.kind) {
    case 'route':
    case 'function':
      return { key: name.id, calls: [{ tool: 'who_calls', args: { symbol: name.id } }] };
    case 'handler':
      return { key: name.id, calls: [{ tool: 'impact', args: { symbol: name.id } }] };
    case 'client':
      return { key: name.id, calls: [{ tool: 'find_symbol', args: { query: name.id } }] };
    case 'method':
      return { key: name.id, calls: [{ tool: 'impact', args: { symbol: name.id } }], crossingOnly: true };
    case 'channel':
    case 'type':
      return {
        key: name.id,
        calls: [
          { tool: 'who_emits', args: { channel: name.id } },
          { tool: 'who_consumes', args: { channel: name.id } },
        ],
      };
  }
};

/**
 * A channel's name with each part a person or the graph leaves open written `*` (R229): the graph's `${…}` for a
 * part not read, and a prompt's `<id>`, `{id}`, `${id}` or `*`, so `tenant:<id>:events` is the channel the graph
 * spells `tenant:${…}:events`.
 */
export const channelShape = (text: string): string =>
  text
    .split(/([:./])/)
    .map((part) => (/^(?:\$\{.*\}|<[^>]*>|\{[^}]*\}|\*)$/.test(part) ? '*' : part))
    .join('');

/** The channel a message type's card is about: its id up to the type (`channel:orders#PAID` → `channel:orders`). */
const channelOfType = (id: string): string => (id.includes('#') ? id.slice(0, id.lastIndexOf('#')) : id);

/** Words that rule out the names after them (R229): "not `/a` or `/b`", "except `X`", "other than `Y`". */
const RULED_OUT = /\b(?:not|except|excluding|other than|rather than|apart from|leave out|leaving out)\s*$/i;
/** What may stand between such a word and a name it rules out: other names, and `or`, `and`, `nor`, commas. */
const BETWEEN_RULED_OUT = /^(?:\s|,|\bor\b|\band\b|\bnor\b|\beither\b|\bthe\b|`[^`\n]*`|(?:[A-Z]+\s+)?\/\S+)*$/;

/** The sentence a name at `at` is in, up to the name: from the last line break or `. `, `? `, `! `, `; ` before it. */
const sentenceBefore = (text: string, at: number): string => {
  const before = text.slice(0, at);
  return before.slice(Math.max(before.lastIndexOf('\n'), ...[...before.matchAll(/[.?!;]\s/g)].map((match) => match.index + 1)) + 1);
};

/** The code whose callers a prompt may ask for (R230). */
const CALLED_CODE: ReadonlySet<CardName['kind']> = new Set(['method', 'client', 'handler', 'function']);
/** A name right after the verb of a question asking for its callers: "which methods call `X`", "who invokes the method `X`". */
const CALLED_BEFORE = /\b(?:calls?|invokes?|uses?|calling|invoking|using)\s+(?:the\s+|a\s+)?(?:(?:method|function)\s+)?`?$/i;
const ASKS_WHO = /\b(?:who|which|what)\b/gi;
/** Words between the question word and the verb saying the question is about something else: "what happens when `A` calls `B`". */
const ASKS_OTHER = /\b(?:if|when|whenever|once|after|before|until|unless|while|because|happens?|breaks?|changes?|stops?|fails?)\b/i;

/**
 * Whether the name a prompt spells at `at` is what a question in its sentence asks the callers of (R230): the call
 * verb right before it, and before that a question word with no clause between them ("what breaks if `A` calls it").
 */
export const calledAt = (text: string, at: number): boolean => {
  const sentence = sentenceBefore(text, at);
  const verb = CALLED_BEFORE.exec(sentence);
  if (verb === null) return false;
  const asks = [...sentence.slice(0, verb.index).matchAll(ASKS_WHO)].at(-1);
  return asks !== undefined && !ASKS_OTHER.test(sentence.slice(asks.index + asks[0].length, verb.index).replace(/\bif any\b/gi, ''));
};

/** A field as a prompt writes one in backticks: a name starting lower case, dotted for a nested one (`order.id`). */
const FIELD_SPELLING = /^[a-z_$][\w$]*(?:\.[\w$]+)*$/;
const FIELD_WORD_BEFORE = /\b(?:field|property|key|attribute)s?\s+`?$/i;
const FIELD_WORD_AFTER = /^`?\s+(?:field|property|key|attribute)s?\b/i;
const FIELD_VERB_BEFORE = /\b(?:reads?|reading|sends?|sending|carr(?:y|ies)|expects?|receives?)\s+`?$/i;
/** What follows a name that is code's output, not a field: "receives `getOrders` output". */
const OUTPUT_AFTER = /^`?\s+(?:outputs?|results?|responses?|returns?|return values?)\b/i;

/**
 * The one field a prompt names (R231): a name in backticks that the graph holds as nothing else, beside the word
 * field, property, key or attribute, or, undotted, right after reads, sends, carries, expects or receives (a dotted
 * name there is as likely a channel the index does not hold: "who sends `orders.updated`"). Two fields named ask
 * about both, which no one `field` answers: none.
 */
export const fieldSaid = (text: string, words: readonly Spelled[], isName: (word: string) => boolean): string | undefined => {
  const fields = new Set<string>();
  for (const word of words) {
    if (!word.quoted || !FIELD_SPELLING.test(word.text) || isName(word.text)) continue;
    const before = text.slice(0, word.at);
    const after = text.slice(word.at + 1 + word.text.length);
    const byVerb = !word.text.includes('.') && FIELD_VERB_BEFORE.test(before) && !OUTPUT_AFTER.test(after);
    if (FIELD_WORD_BEFORE.test(before) || FIELD_WORD_AFTER.test(after) || byVerb) fields.add(word.text);
  }
  return fields.size === 1 ? [...fields][0] : undefined;
};

/** The tools whose answers keep the code reading or sending one field. */
const FIELD_TOOLS: ReadonlySet<string> = new Set(['who_emits', 'who_consumes', 'check_contract']);

/** A card's calls on a channel, a type or a contract asked about one field, the cards it stands in for too (R231). */
const withField = (card: PlannedCard, field: string): PlannedCard => ({
  ...card,
  // A key of its own, so a session told the type's answer without the field is still told this one.
  ...(card.calls.some((call) => FIELD_TOOLS.has(call.tool)) ? { key: `${card.key}|field:${field}` } : {}),
  calls: card.calls.map((call) => (FIELD_TOOLS.has(call.tool) ? { ...call, args: { ...call.args, field } } : call)),
  ...(card.instead === undefined ? {} : { instead: card.instead.map((other) => withField(other, field)) }),
});

/** `after`, the cards of `before` with some given new keys, its cards giving way to those by the new keys. */
const rekeyed = (before: readonly PlannedCard[], after: readonly PlannedCard[]): PlannedCard[] => {
  const to = new Map(before.map((card, at) => [card.key, after[at]!.key]));
  return after.map((card) => (card.yieldsTo === undefined ? card : { ...card, yieldsTo: card.yieldsTo.map((key) => to.get(key) ?? key) }));
};

/** Whether the name a prompt spells at `at` is one its sentence rules out: "only that route, not `X`". */
export const ruledOut = (text: string, at: number): boolean => {
  const sentence = sentenceBefore(text, at);
  for (let end = sentence.length; end >= 0; end -= 1) {
    // The backtick opening the name, where a route with its verb is read from inside it.
    if (RULED_OUT.test(sentence.slice(0, end))) return BETWEEN_RULED_OUT.test(sentence.slice(end).replace(/`$/, ''));
  }
  return false;
};

/** The names `dead` judges by id where a prompt asks what nothing uses (R225): code and routes, not channels or types. */
const DEAD_ANSWERS: ReadonlySet<CardName['kind']> = new Set(['route', 'handler', 'client', 'method', 'function']);

/** `dead` on one name, keyed apart from the name's own card (R225). */
const deadCardFor = (name: CardName): PlannedCard => ({ key: `dead:${name.id}`, calls: [{ tool: 'dead', args: { id: name.id } }] });

/** What a prompt names that the graph holds, in the order it names them: the cards to make, and the rest past `MAX_NAMES`. */
export const planCards = (prompt: string, index: CardIndex, seen: ReadonlySet<string> = new Set()): { cards: PlannedCard[]; more: PlannedCard[] } => {
  const text = prompt.slice(0, MAX_PROMPT);
  const byRoute = new Map<string, CardName[]>();
  const byText = new Map<string, CardName[]>();
  for (const name of index.names) {
    const into = name.kind === 'route' ? byRoute : byText;
    const keys = name.kind === 'route' ? [name.text, `${name.verb ?? ''} ${name.text}`] : [name.text];
    for (const key of keys) (into.get(key) ?? into.set(key, []).get(key)!).push(name);
  }
  const { routes, words } = spellingsOf(text);

  // A service a prompt names, by its name or its repository's folder: it picks among names several services hold.
  // Asked about as a whole only where it is spelled like a name (`shop-api`, `` `web` ``) or called a service or a
  // repository (`the orders service`, P418): "the web app" is prose.
  const services = new Set<string>();
  const asked = new Set<string>();
  for (const word of words) {
    // `the catalog's routes`: the service, not a word of its own.
    const lower = word.text.toLowerCase().replace(/['’]s$/, '');
    for (const service of index.services) {
      if (service.name.toLowerCase() !== lower && service.folder.toLowerCase() !== lower) continue;
      services.add(service.name);
      if (word.quoted || spelledLikeName(word.text) || SERVICE_NOUN.test(text.slice(word.at + word.text.length))) asked.add(service.name);
    }
  }

  // A channel said with a part left open (R229): `tenant:<id>:events` and `tenant:*:events` are the channel the graph
  // spells `tenant:${…}:events`, and `jobs:<id>:done` the pattern it spells `jobs:*:done`.
  const byShape = new Map<string, CardName[]>();
  for (const name of index.names) {
    if (name.kind !== 'channel') continue;
    const shape = channelShape(name.text);
    (byShape.get(shape) ?? byShape.set(shape, []).get(shape)!).push(name);
  }

  const hits: Array<{ at: number; names: CardName[] }> = [];
  for (const said of routes) {
    // A route the prompt rules out ("only that route, not `/orders/:id`", R229) is no question of its own.
    if (ruledOut(text, said.at)) continue;
    const names = byRoute.get(said.verb === undefined ? said.key : `${said.verb} ${said.key}`);
    if (names !== undefined) hits.push({ at: said.at, names });
  }
  for (const word of words) {
    if (ruledOut(text, word.at)) continue;
    const names = byText.get(word.text) ?? byShape.get(channelShape(word.text));
    if (names === undefined || (!word.quoted && !spelledLikeName(word.text))) continue;
    // A method is `Class.method` in prose; a plain function's name only in backticks.
    const fit = names.filter((name) => word.quoted || name.kind === 'channel' || name.kind === 'type' || name.kind === 'function' || MEMBER.test(name.text));
    if (fit.length > 0) hits.push({ at: word.at, names: fit });
  }
  hits.sort((a, b) => a.at - b.at);

  // A message type carried on several channels (R229): the cards on the channel the prompt names, or else on the
  // channels a publisher it names sends the type on. Every channel answered left the one asked about cut from the card.
  const channelsSaid = new Set(hits.flatMap((hit) => hit.names.filter((name) => name.kind === 'channel').map((name) => name.id)));
  const sentByNamed = new Set(hits.flatMap((hit) => hit.names.flatMap((name) => name.sends ?? [])));
  const onAskedChannels = (names: readonly CardName[]): readonly CardName[] => {
    if (names.length < 2 || !names.every((name) => name.kind === 'type')) return names;
    const onSaid = names.filter((name) => channelsSaid.has(channelOfType(name.id)));
    if (onSaid.length > 0) return onSaid;
    const sent = names.filter((name) => sentByNamed.has(name.id) || sentByNamed.has(channelOfType(name.id)));
    return sent.length > 0 ? sent : names;
  };

  let planned: PlannedCard[] = [];
  const named: CardName[] = [];
  const namedAt: number[] = [];
  const keys = new Set<string>();
  for (const hit of hits) {
    const inNamed = onAskedChannels(hit.names).filter((name) => name.service !== null && services.has(name.service));
    for (const name of inNamed.length > 0 ? inNamed : onAskedChannels(hit.names)) {
      if (keys.has(name.id)) continue;
      keys.add(name.id);
      named.push(name);
      namedAt.push(hit.at);
      planned.push(callsFor(name));
    }
  }
  // A prompt asking what nothing uses among the code it names (R225): `dead` on each class, method, handler, function
  // or route, which judges each way in a class declares. A class's own card said where it is reached from and left a
  // class nothing reaches without a word, nor the routes it declares, so the assistant searched every repository.
  if (UNUSED.test(text)) {
    planned = planned.map((card, at) => (DEAD_ANSWERS.has(named[at]!.kind) ? deadCardFor(named[at]!) : card));
  }
  // A class named beside one of its methods (P426): the method's card answers for the method; the class's only where
  // that one is not kept, so the prompt does not pay for a second answer holding the first.
  // A channel named beside a type it carries (R229) gives way the same: the type's card on it is the question.
  for (const card of planned) {
    const members = planned.filter((other) => other.key.startsWith(`${card.key}.`) || other.key.startsWith(`${card.key}#`)).map((other) => other.key);
    if (members.length > 0) card.yieldsTo = members;
  }
  // A prompt asking who calls a method or a function it names (R230): `who_calls` on it, which lists its callers, in
  // place of the card saying what it reaches; a class named before it in the question ("which methods of `Bot`
  // call `Orders.list`") says whose callers are asked about, and gives way to it.
  if (!UNUSED.test(text)) {
    const callees = named.flatMap((name, at) => (CALLED_CODE.has(name.kind) && (name.kind === 'function' || MEMBER.test(name.text)) && calledAt(text, namedAt[at]!) ? [at] : []));
    // A key of its own: a session told what the method reaches is still told who calls it.
    const before = [...planned];
    for (const at of callees) planned[at] = { key: `who_calls:${named[at]!.id}`, calls: [{ tool: 'who_calls', args: { symbol: named[at]!.id } }] };
    planned = rekeyed(before, planned);
    for (const at of callees) {
      const start = namedAt[at]! - sentenceBefore(text, namedAt[at]!).length;
      for (const [index, name] of named.entries()) {
        if (name.kind !== 'client' || MEMBER.test(name.text) || namedAt[index]! < start || namedAt[index]! > namedAt[at]!) continue;
        planned[index] = { ...planned[index]!, yieldsTo: [...(planned[index]!.yieldsTo ?? []), planned[at]!.key] };
      }
    }
  }
  // A service asked about as a whole (P418): what nothing uses in it, the kinds the prompt names, only when the prompt
  // names exactly one service and nothing in it - no route or method the graph holds, no `Class.method` it does not.
  // Two services named ask something else (what one does not call of the other), never guessed at.
  const memberSaid = words.some((word) => CLASS_MEMBER.test(word.text));
  if (planned.length === 0 && !memberSaid && services.size === 1 && asked.size === 1 && UNUSED.test(text)) {
    const [service] = [...asked] as [string];
    const calls = deadCallsFor(service, text);
    const kinds = calls.flatMap((call) => (typeof call.args['kind'] === 'string' ? [call.args['kind']] : []));
    planned.push({ key: kinds.length === 0 ? `dead:${service}` : `dead:${service}:${kinds.join('+')}`, calls });
  }
  if (CONTRACT.test(text)) planned = withContractCards(planned, named, seen);
  // One field the prompt names (R231): the answers on a channel, a type or a contract keep the code reading or sending it.
  // A method's own name (`getOrders` of `Orders.getOrders`) is code, never a field.
  const members = new Set(index.names.filter((name) => CALLED_CODE.has(name.kind)).map((name) => name.text.slice(name.text.lastIndexOf('.') + 1)));
  const field = fieldSaid(text, words, (word) => byText.has(word) || members.has(word));
  if (field !== undefined) planned = rekeyed(planned, planned.map((card) => withField(card, field)));
  const fresh = planned.filter((card) => !seen.has(card.key));
  return { cards: fresh.slice(0, MAX_NAMES), more: fresh.slice(MAX_NAMES) };
};

/** A method a prompt names whose request may land on `route`: one landing there, or one an older index says nothing of. */
const sendsTo = (caller: CardName, route: string): boolean => caller.kind === 'client' && MEMBER.test(caller.text) && (caller.requests === undefined || caller.requests.includes(route));

/**
 * A prompt asking what crosses a boundary (P429): `check_contract`'s answer on
 * it in place of the cards that do not hold a field. A route named gets the
 * comparison with the caller the prompt names, where that caller's request
 * lands on it (`{from: caller, to: route}`, which today's server answers with
 * the body sent against the fields read and the answer against what the
 * caller reads), or the route's own answer (`{to: route}`) where it names
 * none; a caller named with no route, the comparison with the one route its
 * requests land on; a channel or a message type, the answer on it
 * (`{channel}`), its publishers' fields against its handlers' reads. Each in
 * the place of the first card it stands in for, holding those cards to be
 * made where it gives no answer.
 */
const withContractCards = (planned: readonly PlannedCard[], named: readonly CardName[], seen: ReadonlySet<string>): PlannedCard[] => {
  /** The contract card standing first among the cards it stands in for, by their place. */
  const standing = new Map<number, PlannedCard>();
  const covered = new Set<number>();
  const stand = (key: string, args: Record<string, unknown>, places: readonly number[]): void => {
    const at = [...places].sort((a, b) => a - b);
    standing.set(at[0]!, { key, calls: [{ tool: 'check_contract', args }], instead: at.map((index) => planned[index]!).filter((card) => !seen.has(card.key)) });
    for (const index of at) covered.add(index);
  };
  const routes = named.flatMap((name, at) => (name.kind === 'route' ? [at] : []));
  for (const at of routes) {
    const route = named[at]!.id;
    const by = named.findIndex((name, index) => !covered.has(index) && sendsTo(name, route));
    if (by === -1) stand(`contract:${route}`, { to: route }, [at]);
    else stand(`contract:${named[by]!.id}->${route}`, { from: named[by]!.id, to: route }, [at, by]);
  }
  for (const [at, name] of named.entries()) {
    if (covered.has(at)) continue;
    const [lands, ...more] = name.kind === 'client' && MEMBER.test(name.text) ? (name.requests ?? []) : [];
    if (routes.length === 0 && lands !== undefined && more.length === 0) stand(`contract:${name.id}->${lands}`, { from: name.id, to: lands }, [at]);
    // A channel named beside a type on it (R229): the type's comparison is the question, the channel's whole is not.
    else if (name.kind === 'channel' && named.some((other) => other.kind === 'type' && channelOfType(other.id) === name.id)) covered.add(at);
    // A publisher named beside the type or channel it sends (R229): the comparison holds what it sends, and its own card
    // (where its callers come from) is not what a contract question asks.
    else if (name.kind === 'channel' || name.kind === 'type') {
      const publishers = named.flatMap((other, index) =>
        !covered.has(index) && index !== at && (other.sends ?? []).some((sent) => sent === name.id || sent === channelOfType(name.id)) ? [index] : [],
      );
      stand(`contract:${name.id}`, { channel: name.id }, [at, ...publishers]);
    }
  }
  return planned.flatMap((card, at) => standing.get(at) ?? (covered.has(at) ? [] : [card]));
};

/** A call as the answers' own `next` writes one: `who_calls({symbol: "…"})`. */
export const callSaid = (call: CardCall): string =>
  `${call.tool}({${Object.entries(call.args)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join(', ')}})`;

/** How long ago the graph was built, as a person says it. */
export const ageSaid = (builtAt: string, now: number): string => {
  const ms = now - Date.parse(builtAt);
  if (!Number.isFinite(ms) || ms < 60_000) return 'just now';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.floor(hours / 24)} days ago`;
};

export const headerOf = (builtAt: string, now: number): string =>
  `flowatlas, from the graph of every repository (built ${ageSaid(builtAt, now)}): each answer below is what the call above it returns, ` +
  'complete unless it says otherwise. Call a tool only for what this does not say.';

/** The card a prompt gets, and the names it answered for; no text when it names nothing the graph holds. */
export interface PromptCard {
  text?: string;
  /** The names answered for, as `PlannedCard.key`. */
  keys: string[];
  /** Every call made into the card, as written there. */
  calls: string[];
}

/**
 * The card for a prompt, from the index at `cardsPath` and the database
 * beside it. `seen` leaves out names a session was already told about; `now`
 * is when the card is read, for the graph's age.
 */
export const promptCard = async (
  prompt: string,
  cardsPath: string,
  options: { seen?: ReadonlySet<string>; now?: number; index?: CardIndex } = {},
): Promise<PromptCard> => {
  const index = options.index ?? readCardNamesAt(cardsPath);
  if (index === undefined) return { keys: [], calls: [] };
  const { cards, more } = planCards(prompt, index, options.seen);
  if (cards.length === 0) return { keys: [], calls: [] };
  const { renderCards } = await import('./card-render.js');
  const header = headerOf(index.builtAt, options.now ?? Date.now());
  const rendered = await renderCards(join(dirname(cardsPath), 'graph.db'), cards, more, MAX_CARD_CHARS - header.length - 1, MAX_WHOLE_CARD_CHARS - header.length - 1);
  if (rendered.body === undefined) return { keys: [], calls: [] };
  return { text: `${header}\n${rendered.body}`, keys: rendered.keys, calls: rendered.calls };
};

/** The hook's stdout: the card, as Claude Code reads it when a prompt is submitted. */
export const promptHookOutput = (context: string): string =>
  `${JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } })}\n`;

interface SeenFile {
  sessions?: Record<string, { at: number; keys: string[] }>;
}

const readSeen = (path: string): SeenFile => {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as SeenFile;
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
};

/** Remembers what a session was told; only ids, never the prompt. The `SESSIONS_KEPT` latest sessions are kept. */
const recordSeen = (path: string, session: string, keys: readonly string[], now: number): void => {
  const file = readSeen(path);
  const sessions = { ...(file.sessions ?? {}) };
  sessions[session] = { at: now, keys: [...new Set([...(sessions[session]?.keys ?? []), ...keys])] };
  const kept = Object.entries(sessions)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, SESSIONS_KEPT);
  try {
    writeFileSync(path, `${JSON.stringify({ sessions: Object.fromEntries(kept) })}\n`, 'utf8');
  } catch {
    // A directory it cannot write to: names are said again, which is all that is lost.
  }
};

interface PromptCall {
  prompt?: unknown;
  session_id?: unknown;
  cwd?: unknown;
}

/** Where the index is: `--cards <path>`, absolute, or relative to the project the assistant has open. */
const cardsPathOf = (argv: readonly string[], projectDir: string | undefined): string | undefined => {
  const at = argv.indexOf('--cards');
  const given = at === -1 ? undefined : argv[at + 1];
  if (given === undefined) return undefined;
  return isAbsolute(given) ? given : resolve(projectDir ?? process.cwd(), given);
};

/**
 * Runs the hook: reads the prompt from stdin, writes a card or nothing, and
 * resolves once the card is written. Never throws. `stdin`, `write` and
 * `env` are for tests.
 */
export const runPromptHook = async (
  argv: readonly string[],
  io: { stdin?: () => Promise<string>; write?: (text: string) => Promise<void>; env?: NodeJS.ProcessEnv; now?: () => number } = {},
): Promise<void> => {
  try {
    const call = JSON.parse(await (io.stdin ?? readStdin)()) as PromptCall;
    if (typeof call.prompt !== 'string' || call.prompt.trim() === '') return;
    const env = io.env ?? process.env;
    const path = cardsPathOf(argv, env['CLAUDE_PROJECT_DIR'] ?? (typeof call.cwd === 'string' ? call.cwd : undefined));
    if (path === undefined) return;
    const session = typeof call.session_id === 'string' && call.session_id !== '' ? call.session_id : undefined;
    const seenPath = join(dirname(path), CARDS_SEEN_FILE);
    const seen = new Set(session === undefined ? [] : (readSeen(seenPath).sessions?.[session]?.keys ?? []));
    const now = (io.now ?? Date.now)();
    const card = await promptCard(call.prompt, path, { seen, now });
    if (card.text === undefined) return;
    await (io.write ?? writeStdout)(promptHookOutput(card.text));
    if (session !== undefined) recordSeen(seenPath, session, card.keys, now);
  } catch {
    // Silence: a prompt is never held up or refused by a card it could not make.
  }
};

const writeStdout = (text: string): Promise<void> => new Promise((done) => void process.stdout.write(text, () => done()));

const readStdin = (): Promise<string> =>
  new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length;
      // A prompt this large is read no further than its start.
      if (size <= 4 * 1024 * 1024) chunks.push(chunk);
    });
    process.stdin.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => done('{}'));
  });

/** The entry the bundle runs: the hook under its deadline, then exit, whatever the graph server left open. */
export const promptHookMain = async (argv: readonly string[]): Promise<never> => {
  const deadline = setTimeout(() => process.exit(0), PROMPT_DEADLINE_MS);
  deadline.unref();
  await runPromptHook(argv);
  process.exit(0);
};
