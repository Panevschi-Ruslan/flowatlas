/**
 * Answers that end the question (P403): where an answer settles what its
 * tool is asked, it says so in one short field, `settled`, and names no
 * further call.
 *
 * A pilot's costly sessions took a call the answer itself suggested, or
 * doubted an answer that was right: `who_calls` said where the request lands
 * (`requests: [{route, by}]`) and the agent still ran `get_flow` and a Read to
 * confirm it; `impact` said `complete: true` and the agent ran the channel's
 * impact, `check_contract` and `who_calls`, for what the first held. `complete: true` says no row is missing; `settled` says, in words,
 * what the rows add up to, and a `next` beside it was an invitation to check.
 *
 * Applied where every compact answer is handed on (`tool-listing.ts`), as
 * the compaction is: an answer asked `verbose: true` is as the tool wrote it.
 * Only a whole answer settles: one that says `complete: false`, an error, or
 * a page with more to come never does, and keeps its `next`.
 */

import { calledWith } from './query/next.js';
import { CLASS_TYPES, TABLE_UNREAD } from './query/requests.js';

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain => typeof value === 'object' && value !== null && !Array.isArray(value);

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/**
 * A route's id said aloud: `entry:shop-api:http:GET:/api/x` is
 * `GET /api/x (shop-api)`, any other way in its kind and key.
 */
export const routeAloud = (id: string): string => {
  const parts = /^entry:([^:@]+)(?:@[^:]+)?:([^:]+):(.*)$/.exec(id);
  if (parts === null) return id;
  const [, service, kind, key] = parts;
  const said = kind === 'http' ? key!.replace(':', ' ') : `${kind} ${key}`;
  return `${said} (${service})`;
};

/** The name a symbol's id ends in, `Class.method`, or the id where it names none. */
const nameOf = (id: string): string => {
  const at = id.lastIndexOf(':');
  return id.includes('#') && at > 0 ? id.slice(at + 1) : id;
};

/** Where the requests a method sends land, said in a few words, where every one is joined to a route (P377). */
const landedOf = (requests: unknown): string | undefined => {
  if (!Array.isArray(requests) || requests.length === 0) return undefined;
  const landed: string[] = [];
  for (const request of requests) {
    if (!isPlain(request) || typeof request.route !== 'string') return undefined;
    landed.push(typeof request.by === 'string' ? `${routeAloud(request.route)}, ${nameOf(request.by)}` : routeAloud(request.route));
  }
  return landed.length === 1 ? `its request lands on ${landed[0]}` : `its requests land on ${landed.join('; ')}`;
};

/** The ways in beyond the channels a walk did not cross, as `throughChannels` counts them (P378). */
const throughOf = (answer: Plain): string => {
  // Not summed: one way in beyond two consumers' channels is counted on each row.
  return Array.isArray(answer.throughChannels) && answer.throughChannels.length > 0 ? '; more beyond a channel, counted in throughChannels' : '';
};

/**
 * The components on the way, said beside the ways in (P406): "no way in
 * reaches it" said of a gateway route two screens request, with no router
 * showing them, read as nothing using it.
 */
const componentsSaid = (answer: Plain): string => {
  if (!isPlain(answer.components)) return '';
  const repos = Object.keys(answer.components);
  const files = Object.values(answer.components).reduce<number>((sum, list) => sum + rowsIn(list), 0);
  return files === 0 ? '' : `; ${plural(files, 'component file')} in ${repos.join(', ')} on the way, all listed in components`;
};

/** How many rows a list holds. */
const rowsIn = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

/** impact: every way in that breaks is listed. */
const impactSettled = (answer: Plain): string | undefined => {
  if (!Array.isArray(answer.entries)) return undefined;
  const total = typeof answer.total === 'number' ? answer.total : rowsIn(answer.entries);
  return `${total === 0 ? 'no way in breaks' : `${total === 1 ? '1 way in breaks' : `${total} ways in break`}, all listed`}${throughOf(answer)}${componentsSaid(answer)}`;
};

/** who_calls: every way in that reaches it is listed, and where its requests land. */
const whoCallsSettled = (answer: Plain): string | undefined => {
  if (!Array.isArray(answer.waysIn)) return undefined;
  const ways = rowsIn(answer.waysIn);
  const landed = isPlain(answer.target) ? landedOf(answer.target.requests) : undefined;
  const reached = `${ways === 0 ? 'no way in reaches it' : `${ways === 1 ? '1 way in reaches it' : `${ways} ways in reach it`}, all listed`}${throughOf(answer)}${componentsSaid(answer)}`;
  return landed === undefined ? reached : `${landed}; ${reached}`;
};

/** A field a list's rows say is missing on one side, by the lists check_contract writes. */
const missingOf = (answer: Plain): number =>
  rowsIn(answer.missing) +
  rowsIn(isPlain(answer.answer) ? answer.answer.missing : undefined) +
  rowsIn(isPlain(answer.fields) ? answer.fields.missing : undefined);

/**
 * check_contract: the two ends compared with nothing left unread. A call's
 * edge settles where its types were compared or its fields read; a route on
 * its own does not (what each caller sends is the edge's call), nor several
 * channels at once.
 */
const contractSettled = (answer: Plain): string | undefined => {
  const missing = missingOf(answer);
  if (typeof answer.channel === 'string' && Array.isArray(answer.missing)) {
    return missing === 0 ? 'every field read is sent' : `${plural(missing, 'field')} read and sent by none: missing`;
  }
  if (typeof answer.entry === 'string' && Array.isArray(answer.compared)) return routeSettled(answer, answer.compared);
  if (!isPlain(answer.edge)) return undefined;
  const compared = answer.status === 'identical' || answer.status === 'shared';
  if (!compared && answer.complete !== true) return undefined;
  // A field sent and never read is a difference too (P428), and one field the checker and the fields both name is one.
  const differences = differencesOf(answer, isPlain(answer.answer) ? answer.answer.missing : undefined).length;
  if (differences > 0) return `${plural(differences, 'difference')}, all listed`;
  if (answer.status === 'hash_differs') return undefined;
  if (compared) return 'the two ends agree';
  // Both directions where the body's shape on both ends was read (P428): a whole answer read the reads, and
  // `request.left` is the shape sent. "Every field read is sent" alone left "is every field sent read?" open.
  if (isPlain(answer.request) && typeof answer.request.left === 'string') return BOTH_WAYS;
  return 'every field read is sent';
};

/** A body compared both ways with no difference (P428). */
const BOTH_WAYS = 'every field sent is read under its name, and every field read is sent';

/** The fields a list's rows name, each row's `field`. */
const fieldsIn = (rows: unknown): string[] =>
  (Array.isArray(rows) ? rows : []).flatMap((row) => (isPlain(row) && typeof row.field === 'string' ? [row.field] : []));

/**
 * The differences one comparison holds, each said once by its field (P428):
 * a field sent and not read, read and not sent, a finding of the checker on
 * a field neither names, and a field a client reads that the answer lacks.
 */
const differencesOf = (row: Plain, answerMissing: unknown): string[] => {
  const fields = isPlain(row.fields) ? row.fields : {};
  const said = new Map<string, string>();
  for (const field of fieldsIn(fields.unused)) if (!said.has(field)) said.set(field, `${field} sent, not read`);
  for (const field of fieldsIn(fields.missing)) if (!said.has(field)) said.set(field, `${field} read, not sent`);
  for (const finding of Array.isArray(row.findings) ? row.findings : []) {
    if (!isPlain(finding) || typeof finding.kind !== 'string') continue;
    const field = typeof finding.field === 'string' ? finding.field : '';
    const key = field === '' ? `${finding.kind}|${said.size}` : field;
    if (!said.has(key)) said.set(key, field === '' ? finding.kind : `${finding.kind} ${field}`);
  }
  for (const field of fieldsIn(answerMissing)) if (!said.has(`answer|${field}`)) said.set(`answer|${field}`, `${field} read of the answer, not in it`);
  return [...said.values()];
};

/** The most differences a route's settled line names; the rest are counted. */
const MOST_DIFFERENCES = 4;

/**
 * check_contract on a route that compares its few callers in itself (P428):
 * what the comparisons add up to, across the callers. A caller whose
 * comparison could not settle (`unsettled`) leaves the whole unsettled.
 */
const routeSettled = (answer: Plain, compared: unknown[]): string | undefined => {
  const rows = compared.filter(isPlain);
  if (rows.length === 0 || rows.length !== compared.length || rows.some((row) => typeof row.unsettled === 'string')) return undefined;
  const callers = plural(rows.length, 'caller');
  const each = rows.map((row) => differencesOf(row, undefined));
  // What clients read of the answer is the route's, said once for every caller.
  const answerMissing = differencesOf({}, isPlain(answer.answer) ? answer.answer.missing : undefined);
  const all = [...new Set([...each.flat(), ...answerMissing])];
  if (all.length === 0) {
    // Agreed where every half named on both ends is one type, or two of one shape; otherwise what was compared.
    const sides = rows.flatMap((row) => [row.request, row.response]).filter(isPlain);
    if (sides.length > 0 && sides.every((side) => side.status === 'identical' || side.status === 'shared')) return `${callers}, the two ends agree`;
    const sent = rowsIn(answer.reads) > 0 || rows.some((row) => isPlain(row.request) && typeof row.request.left === 'string');
    const answerRead = isPlain(answer.answer) && rowsIn(answer.answer.reads) > 0;
    const parts = [sent && BOTH_WAYS, answerRead && 'every field read of the answer is in it'].filter((part): part is string => typeof part === 'string');
    return parts.length === 0 ? undefined : `${callers}, ${parts.join('; ')}`;
  }
  const differing = each.filter((list) => list.length > 0).length;
  const who = rows.length === 1 || answerMissing.length > 0 ? callers : `${differing} of ${callers} differ`;
  const named = all.length <= MOST_DIFFERENCES ? all.join('; ') : `${all.slice(0, MOST_DIFFERENCES).join('; ')}; +${all.length - MOST_DIFFERENCES} more`;
  return `${who}: ${plural(all.length, 'difference')} (${named}), all listed`;
};

/**
 * who_consumes and who_emits asked of a field (P405): how many ends read (or
 * send) it, and the other channels where code does, as `alsoOn` names them.
 * "no consumer of STEP_READY" said of a type three handlers choose, none of
 * them reading the field, read as no handler at all.
 */
const fieldSettled = (key: 'consumers' | 'producers', answer: Plain, total: number, which: string, field: string): string => {
  const noun = key.slice(0, -1);
  const verb = key === 'consumers' ? 'read' : 'send';
  const here = total === 0 ? `no ${noun}${which} ${verb}s ${field}` : `${plural(total, noun)}${which} ${total === 1 ? `${verb}s` : verb} ${field}, all listed`;
  const elsewhere = (Array.isArray(answer.alsoOn) ? answer.alsoOn : [])
    .filter((row): row is Plain => isPlain(row) && typeof row.channel === 'string' && typeof row.count === 'number' && row.count > 0)
    .map((row) => String(row.channel).replace(/^channel:/, ''));
  return elsewhere.length === 0 ? here : `${here}; on ${elsewhere.join(', ')} code does (alsoOn)`;
};

/** who_consumes and who_emits: every consumer (producer) there is, listed. */
const endsSettled =
  (key: 'consumers' | 'producers') =>
  (answer: Plain): string | undefined => {
    if (!Array.isArray(answer[key])) return undefined;
    const total = typeof answer.total === 'number' ? answer.total : rowsIn(answer[key]);
    const which = typeof answer.type === 'string' ? ` of ${answer.type}` : '';
    // A type nothing selects, sure by where its name is written (P404): that sentence is what settles it.
    if (total === 0 && answer.sureness === 'sure' && typeof answer.unselected === 'string') return answer.unselected;
    // Asked of a field (P405): the rows are the code reading (or sending) it, not every end; another channel's said too.
    if (typeof answer.field === 'string') return fieldSettled(key, answer, total, which, answer.field);
    return total === 0 ? `no ${key.slice(0, -1)}${which}` : `${plural(total, key.slice(0, -1))}${which}, all listed`;
  };

/**
 * get_flow: where every request the walk crossed lands, each joined to a
 * route (P404), with no step it could not follow on a request's way. A cut
 * elsewhere in the tree leaves the flow unsure, not where its requests land:
 * the answer keeps `complete: false` and its `left`. A walk its depth
 * stopped may have more requests past it, and settles nothing.
 */
const flowSettled = (answer: Plain): string | undefined => {
  const landed = landedOf(answer.requests);
  if (landed === undefined) return undefined;
  const left = Array.isArray(answer.left) ? answer.left.filter((item): item is string => typeof item === 'string') : [];
  if (left.some((item) => (item.startsWith('unread:') && item.includes("on a request's way")) || /^[^:]*\bdepth\b[^:]*:/.test(item))) return undefined;
  return landed.replace(/^its request/, 'the request').replace(/^its requests/, 'the requests');
};

/*
 * A list whose rows say a fact on some of them (P425): `writes`, `requests`,
 * `lands`. A pilot's agent was handed a class's 7 rows, 4 with
 * `writes: ["catalog_collections"]` and `complete: true`, read the other 3 as
 * unknown, and read the class's source to check. The list says once what its
 * rows add up to, and what a row without the fact means: nothing the graph
 * reads. A row the graph could not read (`unread`) is counted unsure, never
 * as writing nothing.
 */

/** A symbol's id, `<repo>#<file>:<name>`: the name, `Class.member` for a method. */
const SYMBOL_ID = /^[^#:|@\s]+#[^:]*:(.+)$/;

/** The most names one group of a settled list line says, and the most groups; the rest are counted. */
const MOST_NAMES = 4;
const MOST_GROUPS = 3;

/** Where a request goes that is joined to no route, as a group of a settled list line. */
const NO_ROUTE = 'no route';

/** What a list's row is to its facts: code (a method or function) or a class; undefined for any other row. */
const rowKindOf = (row: Plain): { kind: 'method' | 'function' | 'class'; name: string } | undefined => {
  if (typeof row.id !== 'string') return undefined;
  const name = SYMBOL_ID.exec(row.id)?.[1];
  if (name === undefined) return undefined;
  // A compact row of a method says no `type`: its id's `Class.member` says it (`compact.ts`).
  const type = typeof row.type === 'string' ? row.type : name.includes('.') ? 'method' : undefined;
  if (type === 'method' || type === 'function') return { kind: type, name };
  return type !== undefined && CLASS_TYPES.has(type) ? { kind: 'class', name } : undefined;
};

/** The rows of a list answer facts are said on: find_symbol's `matches`; search's kinds' rows and `best`, each id once. */
const listRowsOf = (answer: Plain): Plain[] => {
  const lists: unknown[] = [answer.matches, answer.best, ...(isPlain(answer.results) ? Object.values(answer.results) : [])];
  const seen = new Set<string>();
  const rows: Plain[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      if (!isPlain(row) || typeof row.id !== 'string' || seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }
  return rows;
};

/** Where a code row's requests go, by service, or `no route`: from `requests` (find_symbol) or `lands` (search). */
const requestPlacesOf = (row: Plain): string[] => {
  const places = new Set<string>();
  if (Array.isArray(row.requests)) {
    for (const request of row.requests) {
      if (!isPlain(request)) continue;
      if (typeof request.route === 'string') places.add(/^entry:([^:@]+)/.exec(request.route)?.[1] ?? request.route);
      else if (typeof request.unjoined === 'string') places.add(NO_ROUTE);
    }
  }
  if (Array.isArray(row.lands)) {
    for (const said of row.lands) {
      if (typeof said !== 'string' || /^\+\d+ more/.test(said)) continue;
      const service = /\(([^()]+)\)$/.exec(said)?.[1];
      if (service === 'joined to no route' || / joined to no route$/.test(said)) places.add(NO_ROUTE);
      else places.add(service ?? said);
    }
  }
  return [...places];
};



/** Names said in a group: the first few, and how many more. */
const namesSaid = (names: readonly string[]): string =>
  names.length <= MOST_NAMES ? names.join(', ') : `${names.slice(0, MOST_NAMES).join(', ')}, +${names.length - MOST_NAMES} more`;

/** The groups said last: a write whose table, a request whose route, the graph could not name. */
const UNNAMED: ReadonlySet<string> = new Set([TABLE_UNREAD, NO_ROUTE]);

/**
 * Groups said, the one with most rows first and an unnamed one last, each its
 * place and its rows' names: `orders (create, remove)`; past the most, how
 * many more.
 */
const groupsSaid = (groups: ReadonlyMap<string, string[]>, place: (key: string) => string): string => {
  const ordered = [...groups].sort(
    ([a, left], [b, right]) => Number(UNNAMED.has(a)) - Number(UNNAMED.has(b)) || right.length - left.length || (a < b ? -1 : a > b ? 1 : 0),
  );
  const said = ordered.slice(0, MOST_GROUPS).map(([key, names]) => `${place(key)} (${namesSaid([...names].sort())})`);
  return groups.size > MOST_GROUPS ? `${said.join(', ')}, +${groups.size - MOST_GROUPS} more` : said.join(', ');
};

interface FactRow {
  name: string;
  places: string[];
  unsure: boolean;
}

/**
 * One fact said of the rows it applies to: how many show it and where, the
 * ones the graph could not read, and what the others mean.
 */
const factSaid = (rows: readonly FactRow[], noun: string, verb: [string, string], place: (key: string) => string, none: [string, string]): string | undefined => {
  const showing = rows.filter((row) => row.places.length > 0);
  if (rows.length < 2 || showing.length === 0) return undefined;
  const groups = new Map<string, string[]>();
  for (const row of showing) for (const key of row.places) groups.set(key, [...(groups.get(key) ?? []), row.name]);
  const unsure = rows.filter((row) => row.places.length === 0 && row.unsure);
  const others = rows.length - showing.length - unsure.length;
  const head = `${showing.length === rows.length ? `all ${rows.length}` : `${showing.length} of ${rows.length}`} ${noun} ${showing.length === 1 ? verb[0] : verb[1]} ${groupsSaid(groups, place)}`;
  const doubt = unsure.length === 0 ? '' : `; ${unsure.length} unsure, past a place not read: ${namesSaid(unsure.map((row) => row.name).sort())} (see unread)`;
  const rest = others === 0 ? '' : `; the other ${others} ${others === 1 ? none[0] : none[1]}`;
  return `${head}${doubt}${rest}`;
};

/** The noun a list's code rows are: methods, functions, or both. */
const codeNoun = (kinds: ReadonlySet<string>): string => (kinds.size > 1 ? 'methods and functions' : kinds.has('function') ? 'functions' : 'methods');

/**
 * find_symbol and search: what the rows' `writes`, `requests` and `lands` add
 * up to, and that a row without one has none the graph reads (P425). Said
 * only where a list of two or more such rows shows the fact on one at least:
 * a list where no row shows it says nothing new.
 */
const listFactsSettled = (answer: Plain): string | undefined => {
  const code: Array<{ name: string; kind: string; row: Plain }> = [];
  const classes: Array<{ name: string; row: Plain }> = [];
  for (const row of listRowsOf(answer)) {
    const kind = rowKindOf(row);
    if (kind === undefined) continue;
    if (kind.kind === 'class') classes.push({ name: kind.name, row });
    else code.push({ name: kind.name, kind: kind.kind, row });
  }
  // One class's methods are said by their own names, `create`; across classes, `Orders.create`.
  const owners = new Set(code.map((each) => (each.name.includes('.') ? each.name.slice(0, each.name.indexOf('.')) : '')));
  const short = owners.size === 1 && !owners.has('');
  const named = (name: string): string => (short ? name.slice(name.indexOf('.') + 1) : name);
  const noun = codeNoun(new Set(code.map((each) => each.kind)));
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
  const parts = [
    factSaid(
      code.map((each) => ({ name: named(each.name), places: strings(each.row.writes), unsure: typeof each.row.unread === 'string' })),
      noun,
      ['writes', 'write'],
      (table) => table,
      ['writes nothing the graph reads', 'write nothing the graph reads'],
    ),
    factSaid(
      code.map((each) => ({ name: named(each.name), places: requestPlacesOf(each.row), unsure: false })),
      noun,
      ['sends requests', 'send requests'],
      (service) => (service === NO_ROUTE ? 'joined to no route' : `to ${service}`),
      ['sends none the graph reads', 'send none the graph reads'],
    ),
    factSaid(
      classes.map((each) => ({ name: each.name, places: requestPlacesOf(each.row), unsure: false })),
      'classes',
      ["has requests", "have requests"],
      (service) => (service === NO_ROUTE ? 'joined to no route' : `landing on ${service}`),
      ['has none the graph reads', 'have none the graph reads'],
    ),
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : parts.join('; ');
};

/** The tools a half answer may settle the part of: a flow's requests, whatever else was cut. */
const SETTLES_A_PART: ReadonlySet<string> = new Set(['get_flow']);

/** What settles each tool's answer, by tool: a tool not named here never says `settled`. */
const SETTLES: Readonly<Record<string, (answer: Plain) => string | undefined>> = {
  impact: impactSettled,
  who_calls: whoCallsSettled,
  check_contract: contractSettled,
  who_consumes: endsSettled('consumers'),
  who_emits: endsSettled('producers'),
  get_flow: flowSettled,
  find_symbol: listFactsSettled,
  search: listFactsSettled,
};

/**
 * The tools asked several things at once whose every whole answer settles on
 * its own (P425): each of `answers` says its `settled`, and the call's `next`
 * goes only where every one does.
 */
const SETTLES_EACH: ReadonlySet<string> = new Set(['find_symbol', 'search']);

/** Whether an answer is whole: not cut, no error, no page to come. */
const isWhole = (answer: Plain): boolean => answer.complete !== false && !('error' in answer) && typeof answer.nextOffset !== 'number';

/** Each whole answer of several with its `settled`, where it settles; the call's `next` gone where every one does. */
const settledEach = (settles: (answer: Plain) => string | undefined, answer: Plain & { answers: unknown[] }): Plain => {
  let all = true;
  const answers = answer.answers.map((each) => {
    const settled = isPlain(each) && isWhole(each) ? settles(each) : undefined;
    if (settled === undefined || !isPlain(each)) {
      all = false;
      return each;
    }
    const { asked, ...rest } = each;
    return { ...(asked === undefined ? {} : { asked }), settled, ...rest };
  });
  if (answers.every((each, at) => each === answer.answers[at])) return answer;
  const { next: _next, ...rest } = answer;
  return { ...(all ? rest : answer), answers };
};

/** The tools an answer may settle. */
export const SETTLING_TOOLS: ReadonlySet<string> = new Set(Object.keys(SETTLES));

/**
 * The answer with `settled` first and no `next`, where it settles what its
 * tool is asked; as it was otherwise.
 */
export const settledAnswer = <T>(tool: string, answer: T): T => {
  const settles = SETTLES[tool];
  if (settles === undefined || !isPlain(answer)) return answer;
  if (SETTLES_EACH.has(tool) && Array.isArray(answer.answers)) return settledEach(settles, answer as Plain & { answers: unknown[] }) as T;
  const part = SETTLES_A_PART.has(tool) && answer.complete === false;
  if ((answer.complete === false && !part) || 'error' in answer || typeof answer.nextOffset === 'number') return answer;
  const settled = settles(answer);
  if (settled === undefined) return answer;
  // What is settled is said first and names no further call; what was cut keeps `complete: false` and its `left`.
  const { next: _next, ...rest } = answer;
  // Said once: `unselected` is the sentence `settled` already holds (P404).
  if (settled === rest.unselected) {
    delete rest.unselected;
    delete rest.sureness;
  }
  return { settled, ...rest } as T;
};

/**
 * `next` without a call that repeats what the answer, or another call in it,
 * already gives (P403): `describe_for_prompt` on the flow `get_flow` just
 * drew or names, the same steps written as a prompt for a person to paste.
 * Audited over every question of the answer budget: the rest add rows the
 * answer does not hold (a field's other end, the code of a dead row, the
 * callers' side of a contract). Applied before the compaction keeps two, so
 * a call that adds something takes the place.
 */
export const nextWithoutRepeats = <T>(tool: string, answer: T): T => {
  if (!isPlain(answer) || !Array.isArray(answer.next)) return answer;
  const hints = answer.next.filter((hint): hint is string => typeof hint === 'string');
  const flows = new Set<string>();
  // The flow drawn: its root, a tree row (`{node, children}`) before the compaction flattens it.
  const root = isPlain(answer.root) && isPlain(answer.root.node) ? answer.root.node : answer.root;
  if (tool === 'get_flow' && isPlain(root) && typeof root.id === 'string') flows.add(root.id);
  for (const hint of hints) {
    const call = calledWith(hint);
    if (call?.tool === 'get_flow') flows.add(call.value);
  }
  const next = hints.filter((hint) => {
    const call = calledWith(hint);
    return !(call?.tool === 'describe_for_prompt' && flows.has(call.value));
  });
  return next.length === answer.next.length ? answer : ({ ...answer, next } as T);
};
