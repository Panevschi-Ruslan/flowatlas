/*
 * The shortest ways from one node to another (P229).
 *
 * Plain JavaScript, like prompt-text.js, because the page runs it as it is:
 * the page's path finder, `flowatlas path` and `get_flow` with `to` all ask
 * this one function, so a path found in one is the path found in the others.
 * It knows nothing about a graph's storage. The caller says how to move from a
 * node (`moves`) and how two nodes are ordered for a person (`named`); a node
 * and an edge are whatever keys the caller uses, an index on the page and an
 * id in a database.
 */

/** Depths a search may be asked to look along, the next tried when the last found nothing. */
export const PATH_DEPTHS = Object.freeze([6, 12, 24]);

/** How far a search looks when nobody says. */
export const DEFAULT_PATH_DEPTH = 12;

/** How many nodes on a shortest path are kept when nobody says. */
export const DEFAULT_PATH_CAP = 60;

/** A node in the middle of a path that not every way in may leave by every way out. */
class Passage {
  constructor(at, barred) {
    this.at = at;
    this.barred = barred;
  }
}

const nodeOf = (key) => (key instanceof Passage ? key.at : key);

/**
 * `moves` where a channel's ends do not all reach each other (R254).
 *
 * `barred(edge)` lists the nodes a step along `edge` may not go on to from
 * where it arrives. Such an arrival is a `Passage` of its own beside the plain
 * node, one for each different list, so a search that visits each key once
 * still goes on to everything some way in reaches. The ends of the search are
 * always the plain nodes: there everything may start and arrive.
 */
const movesThrough = ({ from, to, moves, barred }) => {
  const passages = new Map();
  const isEnd = (v) => v === from || v === to;
  const passageOf = (v, edge) => {
    const list = isEnd(v) ? [] : barred(edge);
    if (list.length === 0) return v;
    if (!passages.has(v)) passages.set(v, new Map());
    const known = passages.get(v);
    const name = list.map(String).join('\n');
    if (!known.has(name)) known.set(name, new Passage(v, new Set(list)));
    return known.get(name);
  };
  return (key, forward) => {
    const u = nodeOf(key);
    const next = [...moves(u, forward)];
    if (forward) {
      const open = key instanceof Passage ? next.filter(([v]) => !key.barred.has(v)) : next;
      return open.map(([v, edge]) => [passageOf(v, edge), edge]);
    }
    const arrived = isEnd(u) ? next : next.filter(([, edge]) => passageOf(u, edge) === key);
    return arrived.flatMap(([v, edge]) => {
      if (isEnd(v)) return [[v, edge]];
      const ways = new Set([...moves(v, false)].map(([, into]) => passageOf(v, into)));
      if (ways.size === 0) ways.add(v);
      return [...ways].filter((way) => !(way instanceof Passage && way.barred.has(u))).map((way) => [way, edge]);
    });
  };
};

/**
 * The steps of a search with passages in it, between rows: a node is one row
 * for all the ways into it that go on alike, and one for each where they do
 * not. Read from the far end, so rows alike in all that follows are one.
 */
const turnsOf = (ways) => {
  const following = new Map(ways.kept.map((key) => [key, []]));
  for (const step of ways.steps) following.get(step.from).push(step);
  const rowOf = new Map();
  const rows = new Map();
  const ordered = [...ways.kept].sort((a, b) => ways.layer.get(b) - ways.layer.get(a));
  for (const key of ordered) {
    const at = nodeOf(key);
    const goesOn = following.get(key).map((step) => ({ to: rowOf.get(step.to), edge: step.edge }));
    const alike = (row) => row.goesOn.length === goesOn.length && goesOn.every(({ to, edge }) => row.goesOn.some((other) => other.to === to && other.edge === edge));
    if (!rows.has(at)) rows.set(at, []);
    const known = rows.get(at);
    let found = known.find(({ row }) => alike(row));
    if (found === undefined) {
      found = { row: { at, goesOn } };
      known.push(found);
    }
    rowOf.set(key, found.row);
  }
  const turns = new Map();
  for (const step of ways.steps) {
    const from = rowOf.get(step.from);
    const to = rowOf.get(step.to);
    if (!turns.has(from)) turns.set(from, new Map());
    turns.get(from).set(step.edge, { from, to, edge: step.edge });
  }
  return [...turns.values()].flatMap((byEdge) => [...byEdge.values()]);
};

/** The turns the kept steps seem to make and no way takes: into a node by one step and out of it by another. */
const notThroughOf = (turns, steps) => {
  const taken = new Map();
  for (const { to, edge } of turns) {
    if (!taken.has(edge)) taken.set(edge, new Set());
    for (const on of to.goesOn) taken.get(edge).add(on.edge);
  }
  const missing = new Map();
  for (const into of steps) {
    for (const on of steps) {
      if (on.from !== into.to || taken.get(into.edge).has(on.edge)) continue;
      const known = missing.get(into.from) || [];
      if (!known.some(({ at, to }) => at === into.to && to === on.to)) missing.set(into.from, [...known, { from: into.from, at: into.to, to: on.to }]);
    }
  }
  return [...missing.values()].flat();
};

/** What a search found with passages in it, said of the nodes they are of. */
const withoutPassages = (ways) => {
  const turns = turnsOf(ways);
  const once = (keys) => [...new Set(keys.map(nodeOf))];
  const steps = [...new Map(ways.steps.map((step) => [step.edge, { from: nodeOf(step.from), to: nodeOf(step.to), edge: step.edge }])).values()];
  const firsts = (entries, valueOf) => {
    const out = new Map();
    for (const [key, value] of entries) if (!out.has(nodeOf(key))) out.set(nodeOf(key), valueOf(value));
    return out;
  };
  const onPath = once(ways.onPath);
  const kept = once(ways.kept);
  return { ...ways, onPath, kept, steps, turns, notThrough: notThroughOf(turns, steps), layer: firsts(ways.layer, (d) => d), parent: firsts(ways.parent, nodeOf), left: onPath.length - kept.length };
};

/**
 * The shortest ways from `from` to `to`.
 *
 * `moves(u, forward)` lists `[v, edge]` for the nodes one step from `u`:
 * forward along the edges the way they run, or backward against them. An
 * undirected search is the caller's `moves` answering both ways for either.
 * Breadth first from `from`, at most `depth` steps; then back from `to`, so
 * the nodes on some shortest path are exactly those whose distances from both
 * ends add up to its length.
 *
 * Every node on some shortest path is kept, nearest `from` first and then by
 * `named`, up to `cap`. Past the cap one whole path is kept first - the first
 * by `named` at every step - so a cut never leaves a gap. `paths` counts the
 * shortest paths there are, `left` the nodes on them that were not kept.
 *
 * With none within `depth` steps, `found` is false and `searched` says how
 * many nodes were reached looking, so "no path" reads as "none within what
 * was searched".
 *
 * `barred(edge)`, where given, lists the nodes a step along `edge` may not go
 * on to: a channel's ends that no message passes between (R254). Two ways may
 * then meet in a node and part again, and its steps alone would read as four
 * ways where there are two: `turns` keeps them apart, and `notThrough` lists
 * what a drawing of the plain steps shows and no way takes.
 */
export const shortestWays = (options) =>
  options.barred === undefined
    ? searchWays(options)
    : withoutPassages(searchWays({ ...options, moves: movesThrough(options), named: (a, b) => options.named(nodeOf(a), nodeOf(b)) }));

const searchWays = (options) => {
  const from = options.from;
  const to = options.to;
  const moves = options.moves;
  const named = options.named;
  const depth = options.depth === undefined ? DEFAULT_PATH_DEPTH : options.depth;
  const cap = options.cap === undefined ? DEFAULT_PATH_CAP : options.cap;

  const spread = (start, forward, limit, stopAt, hasStop) => {
    const dist = new Map([[start, 0]]);
    let frontier = [start];
    for (let d = 1; d <= limit && frontier.length > 0 && !(hasStop && dist.has(stopAt)); d += 1) {
      const next = [];
      for (const u of frontier) {
        for (const [v] of moves(u, forward)) {
          if (dist.has(v)) continue;
          dist.set(v, d);
          next.push(v);
        }
      }
      frontier = next;
    }
    return dist;
  };

  const ahead = spread(from, true, depth, to, true);
  if (!ahead.has(to)) {
    return {
      found: false,
      length: null,
      paths: 0,
      searched: ahead.size,
      depth,
      onPath: [],
      kept: [],
      layer: new Map(),
      edges: [],
      steps: [],
      parent: new Map(),
      left: 0,
    };
  }

  const length = ahead.get(to);
  const behind = spread(to, false, length, undefined, false);
  const on = (v) => ahead.has(v) && behind.has(v) && ahead.get(v) + behind.get(v) === length;
  const onPath = [...ahead.keys()].filter(on).sort((a, b) => ahead.get(a) - ahead.get(b) || named(a, b));

  // The steps along a shortest path, and the next nodes each node leads to.
  const steps = [];
  const next = new Map(onPath.map((v) => [v, new Set()]));
  for (const u of onPath) {
    for (const [v, edge] of moves(u, true)) {
      if (on(v) && ahead.get(v) === ahead.get(u) + 1) {
        steps.push({ from: u, to: v, edge });
        next.get(u).add(v);
      }
    }
  }
  const ways = new Map([[from, 1]]);
  for (const u of onPath) for (const v of next.get(u)) ways.set(v, (ways.get(v) || 0) + (ways.get(u) || 0));

  const kept = [];
  if (onPath.length > cap) {
    // One whole path first, the first by name at every step.
    for (let u = from; u !== undefined; u = [...next.get(u)].sort(named)[0]) kept.push(u);
  }
  const placed = new Set(kept);
  for (const v of onPath) {
    if (kept.length >= cap) break;
    if (!placed.has(v)) {
      placed.add(v);
      kept.push(v);
    }
  }
  // Each kept node was reached from the first kept node, by name, a step
  // before it, so one whole way back to the start can always be read off.
  const parent = new Map();
  for (const u of kept) {
    for (const v of next.get(u)) {
      if (placed.has(v) && (!parent.has(v) || named(u, parent.get(v)) < 0)) parent.set(v, u);
    }
  }
  const keptSteps = steps.filter((step) => placed.has(step.from) && placed.has(step.to));
  return {
    found: true,
    length,
    paths: from === to ? 1 : ways.get(to) || 0,
    searched: ahead.size,
    depth,
    onPath,
    kept,
    layer: new Map(kept.map((v) => [v, ahead.get(v)])),
    edges: [...new Set(keptSteps.map((step) => step.edge))],
    steps: keptSteps,
    parent,
    left: onPath.length - kept.length,
  };
};
