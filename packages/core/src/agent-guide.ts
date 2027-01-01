/**
 * When an assistant should ask the graph rather than search the files (P227).
 *
 * Registering the graph server tells an assistant that it exists and nothing
 * about when to choose it, so an assistant in one checkout greps that checkout
 * and answers a cross-repository question from half the project. This is the
 * one list of the questions the graph answers better than a search, with the
 * tool that answers each and the command for an assistant without the server.
 * The files `flowatlas agents install` writes, the server's instructions and
 * the search hook all render it, so they never disagree (the P97 rule).
 *
 * It names tools and commands only: nothing here changes with a build, so a
 * committed file rendered from it is never out of date (D5).
 */

export interface AgentQuestion {
  /** The question, as an assistant would meet it. */
  ask: string;
  /** The same in a few words, for text re-sent on every turn (P366). */
  short: string;
  /** The graph server's call that answers it. */
  tool: string;
  /** The same from a terminal, for an assistant without the server. */
  command: string;
}

export const AGENT_QUESTIONS: readonly AgentQuestion[] = Object.freeze([
  { ask: 'who calls this route, method or handler, in any repository', short: 'who calls this', tool: 'who_calls({symbol})', command: 'flowatlas impact <symbol>' },
  { ask: 'what breaks if I change this, and whose', short: 'what breaks if it changes', tool: 'impact({symbol})', command: 'flowatlas impact <symbol> --entries-only' },
  { ask: 'follow a request end to end, across services', short: 'how a request flows', tool: 'get_flow({entry})', command: 'flowatlas flow "<VERB /path>"' },
  // P422: a client's requests are one find_symbol call, where an agent searched and then walked a flow: each of its methods' `requests` names the route and the code handling it.
  { ask: "which service answers this client's requests: where a class's or method's requests land", short: 'where a request lands', tool: 'find_symbol({query})', command: 'flowatlas explain <Class> --scope class' },
  { ask: 'who publishes or handles this message', short: 'who publishes or handles a message', tool: 'who_emits / who_consumes({channel})', command: 'flowatlas channel <name>' },
  // P382: a field of a body or a message is one call, where agents read every handler for it.
  { ask: "does each side still send what the other reads: a route's body, a message's fields", short: 'does each side send what the other reads', tool: 'check_contract({route} or {channel})', command: 'flowatlas contracts' },
  { ask: 'how does this reach that', short: 'how this reaches that', tool: 'get_flow({entry, to})', command: 'flowatlas path <from> <to>' },
  { ask: 'everything about one name, to hand on', short: 'all about a name', tool: 'describe_for_prompt({id})', command: 'flowatlas explain <name>' },
  // P420: a service's unused ways in are one call, where an agent listed them first and then asked dead.
  { ask: 'is this dead, or what in a service does nothing call', short: 'what is dead', tool: 'dead({service, kind} or {id})', command: 'flowatlas dead --service <name>' },
  { ask: 'why does a flow stop', short: 'why a flow stops', tool: 'cant_follow', command: 'flowatlas doctor --unresolved' },
  { ask: 'is this branch safe to merge', short: 'is a branch safe', tool: 'what_changed({verdict: true})', command: 'flowatlas diff <base>' },
]);

/**
 * What the graph does not answer (P396): text written in code - a constant's
 * value, a log message, a string, a config value - is a grep. The graph holds
 * how code connects; a plain-text question asked of it first answers nothing
 * and the grep follows anyway, one turn more than a grep alone.
 *
 * Said narrowly (P398): "text in code" read as "a literal string" sent an
 * agent asked who handles a message type to grep for the type's name instead
 * of trusting who_consumes. A value is a grep; who sends, handles or calls
 * something - a message type, a route, a method - is the graph's.
 */
export const TEXT_IS_A_GREP = "A constant's value or log line is a grep; who sends, handles or calls is not.";

/**
 * What is unused is one call (P420): `dead` with a `service` and a `kind`
 * answers every row nothing calls, with its totals. Asked which routes of a
 * service nothing calls, an agent listed the service's ways in first and
 * asked `dead` after it, a turn and the list's characters for nothing.
 */
export const DEAD_IS_ONE_CALL = 'Unused, uncalled or dead code is one `dead` call with `service` and `kind`: no list call first.';

/**
 * Where a client's requests land is one call (P422): `find_symbol` on the
 * client answers its methods, each with `requests`, the route it lands on
 * and the code handling it there. With no line on every turn naming
 * `find_symbol`, an agent asked which service answers a client searched for
 * it and walked a flow after, a turn and a flow's characters for nothing.
 */
export const REQUESTS_ARE_ONE_CALL = "Which service answers a client's requests is one `find_symbol` on the client.";

/**
 * How to spend as few turns as an answer allows (P366): what every rendering
 * says, the short block read on every turn included. An agent that checks a
 * complete answer row by row, asks for one id at a time or waits for one call
 * before sending another that does not need it spends a turn each time, and a
 * turn costs more than any answer. One that drops a `maybe` row, read as
 * "nothing runs this", answers what could break with half the list (P367).
 * One that edits a route or a payload before asking breaks a caller in a
 * repository it never opened (P382).
 */
export const AGENT_HABITS: readonly string[] = Object.freeze([
  // P422: "body type or message payload" said shorter, for the line on a client's requests.
  'Before changing a route, handler, body or payload: `impact` first.',
  // P403: `settled` says what a whole answer adds up to; a right answer doubted cost a get_flow and a Read.
  'A `settled` or `complete: true` answer is whole: check no row; keep `reach: "maybe"` rows for what breaks.',
  DEAD_IS_ONE_CALL,
  REQUESTS_ARE_ONE_CALL,
  // P420: its own line, where it trailed the keys and read as one more of them; each tool's key is the skill's and the instructions' (P382).
  'Independent calls go in one turn, and several names in one call, under the tool\'s plural key.',
]);

/**
 * The same habits for an assistant that asks the graph in a terminal, with no
 * server (`flowatlas agents install --terminal`, P392): each command prints
 * the server's answer to the same question with `--format json`, so what an
 * answer says (`complete`, `reach`) reads the same, and only how to ask
 * differs.
 */
export const AGENT_TERMINAL_HABITS: readonly string[] = Object.freeze([
  'Before changing a route, handler, body or payload: `flowatlas impact <symbol>` first.',
  // P420: said as the server's guide says it since P403, shorter, to make room for the line on unused code.
  'A `settled` or `complete: true` answer is whole: check no row; keep `reach: "maybe"` rows for what breaks.',
  'Unused or dead code is one `flowatlas dead` (`--service`, `--kind`): no list command first.',
  'Run independent commands in one turn.',
]);

/** The rules the terminal guide states after its habits (P392). */
export const AGENT_TERMINAL_RULES: readonly string[] = Object.freeze([
  // P422: moved from the habits re-sent on every turn, for the question on a client's requests: the skill's description says it on every turn.
  TEXT_IS_A_GREP,
  // P420: moved from the habits re-sent on every turn, for the line on unused code: an answer that shortens a type or a row's facts says so in its `note`.
  'Answers are compact: `--verbose` gives every field.',
  'One command per question: each takes the name as you have it (an id, `Class.method`, a route said aloud) and `--service` picks among same-named ones.',
  'Where an answer says the graph could not read something (`unresolvedOnPath`, `cant_follow`), search those files yourself.',
  'An answer with `stale` was built before the files it cites changed: run `flowatlas build` and ask again.',
]);

/** The rules the full guide states after the habits, loaded when the guide is. */
export const AGENT_RULES: readonly string[] = Object.freeze([
  // P396: a question about text in code went to find_symbol first and then to a grep anyway, a turn for nothing.
  // P422 moved it here from the habits re-sent on every turn: the server's instructions and the skill's description say it there.
  TEXT_IS_A_GREP,
  // P382: each tool's own key, where one `ids` was named for all and who_calls refused it. P420 moved it here from the habits.
  'Several names in one call: who_calls and impact `symbols`, dead `ids`, find_symbol and search `queries`, get_type `types`.',
  // P382: one call per question, where "find the id first" taught a find_symbol call before the question's own tool.
  'One call per question: each tool takes the name as you have it (an id, `Class.method`, a route said aloud) and `service` picks among same-named ones; `start_here` is for a project you do not know.',
  // P368: a question about a field of a message or a body is one call, not a read of every handler.
  'Who reads or sends a field of a message or a body is one call: who_consumes or who_emits with `field`, or check_contract on a `route` or a `channel`.',
  'Where an answer says the graph could not read something (`unresolvedOnPath`, `cant_follow`), search those files yourself.',
  'An answer with `stale` was built before the files it cites changed: run `flowatlas build` and ask again.',
  // P420: moved from the habits re-sent on every turn: the server's instructions say it on every turn, and an answer that shortens a type or a row's facts says so in its `note`.
  'Answers are compact: `verbose: true` gives every field.',
]);

/**
 * The questions as one line, each with the call that answers it, for the
 * graph server's instructions (P382): a question is one call, so the line
 * says which, where it named the questions and left the tools to chains.
 */
export const agentQuestionsLine = (): string => `${AGENT_QUESTIONS.map((question) => `${question.short}: ${question.tool}`).join('; ')}.`;

/**
 * How the review skill asks the graph (P431), one set of calls for the graph
 * server and one for a terminal, so one text serves both and names only what
 * its reader has.
 */
export interface ReviewCalls {
  /** The working tree against the built graph. */
  workingTree: string;
  /** The same against the last commit, where the graph was already built from the edits. */
  sinceCommit: string;
  /** What a branch changed, after `flowatlas diff <base>` compared it. */
  branch: string;
  /** The ways in that reach a symbol. */
  impact: string;
  /** How several symbols are asked for. */
  several: string;
  /** Who takes a message. */
  receivers: string;
  /** What the graph could not follow. */
  gaps: string;
  /** How the rest of a cut list is read. */
  rest: string;
}

export const REVIEW_TOOL_CALLS: ReviewCalls = Object.freeze({
  workingTree: '`check_change({})`',
  sinceCommit: '`check_change({base: "HEAD"})`',
  branch: 'run `flowatlas diff <base>`, then `what_changed({verdict: true})`, which the server lists once there is a diff',
  impact: '`impact({symbol})`',
  several: 'several at once under `symbols`',
  receivers: '`who_consumes({channel})`',
  gaps: '`cant_follow({service})`',
  rest: 'An answer with `nextOffset` has more: ask again with it as `offset`, to the end.',
});

export const REVIEW_TERMINAL_CALLS: ReviewCalls = Object.freeze({
  workingTree: '`flowatlas check-change`',
  sinceCommit: '`flowatlas check-change --base HEAD`',
  branch: '`flowatlas diff <base>`, and `flowatlas check-change --base <base>` for the verdict',
  impact: '`flowatlas impact <symbol>`',
  several: 'one command each, in one turn',
  receivers: '`flowatlas channel <name>`',
  gaps: '`flowatlas doctor --unresolved`',
  rest: 'An answer with `nextOffset` has more: `flowatlas impact` takes it as `--offset`, `flowatlas check-change` a higher `--max-nodes`.',
});

/** The graph server's tools the review skill names, for the one ToolSearch call that loads them. */
export const REVIEW_TOOLS: readonly string[] = Object.freeze(['check_change', 'what_changed', 'impact', 'who_consumes', 'cant_follow']);

export interface ReviewStep {
  title: string;
  /** The step's lines, as Markdown. */
  says: (calls: ReviewCalls) => readonly string[];
}

/** What the review is for, said before its steps. */
export const REVIEW_PURPOSE =
  "The graph says where a change reaches. This review says what happens at each of those places, and which one fact the change is safe because of. The graph's `safe` means that none of its rules fired: a changed default, order or rounding, or an error now swallowed, fires none.";

/**
 * The review's steps in their order (P431): the graph's answer, then what it
 * does not hold. The fact comes before the worries, so a review cannot end in
 * a list of doubts with nothing said about what the change rests on.
 *
 * Two things the first step says were found by trying it: a method edited
 * with its calls unchanged is in no list of the working tree's answer, so
 * `impact` is asked for each; and a build made before that answer leaves
 * nothing to compare, since the graph then holds the edits.
 */
export const REVIEW_STEPS: readonly ReviewStep[] = Object.freeze<ReviewStep[]>([
  {
    title: 'Take the subject',
    says: (calls) => [
      `- No subject: the working tree, ${calls.workingTree}. Where it read nothing again and git shows edits, the graph was built from them: ${calls.sinceCommit}.`,
      `- A git ref (\`git rev-parse --verify\` takes it) is the base to compare with: ${calls.branch}.`,
      `- Anything else is a symbol: ${calls.impact}, and the edits to it. With no edit made or described, ask which change is meant.`,
      `- Then ${calls.impact} for every method and route the diff touches (${calls.several}): one whose calls stayed the same is in none of the lists above. For a message the changed code publishes: ${calls.receivers}.`,
      `- ${calls.rest}`,
      '- An answer with `stale`: `flowatlas build`, and ask again. Not before the comparison above has answered and you have asked about what the change takes out: after a build the graph holds the edits.',
      '- Count the places: each way in, caller, receiver, lost join, contract break, new gap and API change. One in two lists is one place, and so are a removed route and the caller it loses.',
    ],
  },
  {
    title: 'Say what the change does',
    says: () => [
      'Read the diff and the code around it. Say what is now different for whoever calls it, and include what the diff does not spell out: a default, an order, a rounding, an error swallowed, a retry, when it runs.',
    ],
  },
  {
    title: 'Find the one fact it is safe because of',
    says: () => [
      'Before any list of worries, write one sentence about this code that could be false: "every reader of the message copes without the field", not "the tests pass". If it already looks false, the change is not safe: say so and go on.',
    ],
  },
  {
    title: 'Read each affected place',
    says: () => [
      'Open each file at its line, in its own repository, and give the place one word, with file, line and reason:',
      '',
      '- `breaks`: it fails or does the wrong thing after the change, or breaks an architecture rule set to `error`;',
      '- `check`: it may; say what would settle it. A contract error of the graph that has no effect today is one;',
      '- `cleared`: you read it, and this line shows why the change does not reach it or does no harm there.',
      '',
      "The three counts add up to the places counted. Never `cleared`: a place you did not read, a repository not checked out here. Such a place is `breaks` where the graph's answer shows the break, otherwise `check`, and is listed under Not read too. A gap you read may be `cleared` with the line that settles it, otherwise it is `check`; it is counted either way. A verdict of `safe`, or `reach: \"dead\"` (nothing in this project calls it), clears nothing.",
      'With more places than you can read, read those in other repositories first.',
    ],
  },
  {
    title: 'Look where the graph does not',
    says: (calls) => [
      `- What it could not follow: ${calls.gaps}, and the new gaps in the comparison. Read those files.`,
      '- Constants, configuration keys and feature flags the change touches: search every repository for each.',
      "- A library whose behaviour the change relies on: the version the lockfile pins, and that version's source.",
      '',
      'Report each as a search: what you searched for, where, and what it found, nothing included.',
    ],
  },
  {
    title: 'Prove the fact',
    says: () => [
      'Write the smallest test or script that calls the real code, not a mock of it, and fails when the fact is false. Run it, and see it fail once too: on the code before the change, or on a copy with the fact broken. Where it needs a package the repository does not have, say where that came from. Then the fact is:',
      '',
      '- `proved`: code was run; give the command and its output;',
      '- `read`: not run, but these lines show it;',
      '- `false`: a run or these lines show it does not hold, so the change is not safe;',
      '- `unproven`: neither. Say why it could not be run. It is a valid result; a made-up proof is not.',
    ],
  },
  {
    title: 'Report',
    says: () => [
      'In this order, an empty part as "nothing" on one line:',
      '',
      '1. **What it does.**',
      '2. **Safe because**: the fact, and `proved`, `read`, `false` or `unproven` with what shows it.',
      '3. **Breaks**: each place, with how likely and how bad.',
      '4. **Check**: each place, with what would settle it.',
      '5. **Cleared**: each place, with why. Then the count: places = breaks + check + cleared.',
      '6. **Not read**: places, gaps and repositories, with why; and the searches made.',
      '7. **Before merging**: the cheapest test to run.',
    ],
  },
]);

/** What a review never does (P431). */
export const REVIEW_LIMITS: readonly string[] = Object.freeze([
  'Change no source file. A proof goes in a temporary directory; offer it as a test, do not add it.',
  'A proof touches no deployed service, shared database or real account.',
  'Start no subagents and ask no other model.',
  'Never make up a caller, a file or an output.',
]);
