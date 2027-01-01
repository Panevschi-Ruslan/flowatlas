/**
 * A health check, drawn three ways.
 *
 * The terminal is for the person who ran it, the JSON for whatever reads it
 * next, and the annotations for a pull request, where the useful place to say
 * "this annotation is a lie" is on the line the annotation is written. All
 * three are the same report; none of them decides anything.
 */
import { resolve } from 'node:path';
import type { ContractFinding } from '@flowatlas/contracts';
import { describeAcceptedProblem, NODE_TYPES } from '@flowatlas/core';
import { lacksInstall, partialReadNotice, readRepoOf, type ReadRepo } from '../partial-read.js';
import { moreRows, renderTable, section } from '../format/table.js';
import { fileIn } from '../shell-path.js';
import type { MarkerIssue } from './markers.js';
import type { DoctorReport, DoctorRow } from './schema.js';
import { guardSection } from './guards.js';
import { findingsSaid } from './hints.js';
import { sayMissing, type MissingSayOptions } from './missing.js';
import { noWayInSentence } from './ways-in.js';
import { confirmedLine } from './traffic.js';

/** `… 12 more rows; the whole list is in <file>` — never a silent cut (I9). */
const more = (dropped: number | undefined, file?: string): string[] =>
  dropped === undefined
    ? []
    : [`  ${moreRows(dropped)}${file === undefined ? '' : `; the whole list is in ${file}`}`];

/**
 * The one line that says everything, for a build log nobody will scroll.
 *
 * Two numbers for unresolved because they answer different questions: how many
 * places a person could act on, which is what fails a build, and how long the
 * list actually is.
 */
export const summaryLine = (report: DoctorReport): string => {
  const { unresolved, markers, desync, contracts, rules, baseline, verdict } = report;
  const against =
    baseline.status === 'ok' || baseline.status === 'grew'
      ? `baseline ${baseline.total.baseline}, ${baseline.total.delta >= 0 ? '+' : ''}${baseline.total.delta}`
      : baseline.status;
  return (
    `unresolved: total=${unresolved.total} (${against}) · ` +
    `markers: errors=${markers.errors} warnings=${markers.warnings} · ` +
    `desync=${desync.rows.length + (desync.truncated ?? 0)} · ` +
    `contracts: errors=${contracts.errorCount} ignored=${contracts.ignored} · ` +
    `rules: errors=${rules.errors} new=${rules.new} · ` +
    `exit=${verdict.exitCode}`
  );
};

const at = (file: string, line: number): string => `${file}:${line === 0 ? '?' : line}`;

/**
 * Where a row is, spelled so a terminal can open it.
 *
 * A row carries the service it belongs to and a path inside that service's
 * repository, which is the right pair to store and the wrong one to print: a
 * reader is at the project root and `orders src/x.ts:12` is not anywhere. Given
 * where the configuration says each repository is, the two join into a path
 * that is. Without that, the service name and the path stay as they were.
 */
export const where = (
  service: string,
  file: string,
  line: number,
  repoDirs: ReadonlyMap<string, string>,
): string => {
  // A row about traffic names no file (P110): its service is where it is.
  if (file === '') return service === '' ? '(no file)' : service;
  const dir = repoDirs.get(service);
  if (dir !== undefined) return at(fileIn(dir, file), line);
  return `${service === '' ? '' : `${service} `}${at(file, line)}`;
};

const NO_REPOS: ReadonlyMap<string, string> = new Map();

/**
 * A symbol on one line, however many the source spread it over.
 *
 * Rows name the expression they gave up on as it is written, and an expression
 * written over four lines would otherwise put four lines into a list whose
 * shape is what makes it scannable.
 */
export const oneLine = (text: string, width = 100): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > width ? `${flat.slice(0, width - 1)}…` : flat;
};

/**
 * Where a contract finding is, worked out from the id of the symbol it names.
 *
 * A finding is about two declarations rather than about a place, so it carries
 * no file of its own. The id of the end that has to change does: it is built
 * from the file the symbol is declared in, which is where a reader is going.
 */
export const placeOf = (symbol: string): { file: string; line: number } | undefined => {
  const hash = symbol.indexOf('#');
  if (hash < 0) return undefined;
  const rest = symbol.slice(hash + 1);
  const colon = rest.indexOf(':');
  if (colon < 0) return undefined;
  const file = rest.slice(0, colon);
  if (!file.includes('/') && !file.includes('.')) return undefined;
  const line = /#L(\d+)$/.exec(symbol);
  return { file, line: line === null ? 0 : Number(line[1]) };
};

/**
 * Whether a row's symbol is the id of a node rather than text from the source.
 *
 * The two forms the identifier grammar in `@flowatlas/core` gives a node a row
 * can be about: a typed id, `producer:orders#src/x.ts:71:5` or
 * `entry:billing:workflow:refunds`, and a symbol id, `<repo>#<file>:<symbol>`,
 * whose file ends in an extension. Source text has a space or a parenthesis
 * where an id has neither, so `this.#cache.get(key)` is not taken for one.
 */
const TYPED_ID = new RegExp(`^(?:${NODE_TYPES.join('|')}):[^\\s:]`);
const SYMBOL_ID = /^[^\s#]+#[^\s:#]+\.\w+:\S/;
const isNodeId = (symbol: string): boolean => TYPED_ID.test(symbol) || SYMBOL_ID.test(symbol);

/**
 * What a row is about, in words a person can find at its place.
 *
 * A row names the node it is about by the node's id, so a walk through that
 * node counts it and a baseline keys it (R173, R177). An id is not what anybody
 * reads in the file the line already points at: it says the place a second
 * time and the thing not at all. The row's message says the thing - the body
 * and the expression of a publish whose name could not be read, the rule or
 * the subscription a deployment declares - so where the symbol is an id, the
 * message is what is printed. Whole, because a sentence cut short says less
 * than it should; the id stays in `doctor.json` and in the baseline key.
 */
const shownAs = (row: DoctorRow, reason: string): string | undefined => {
  // A row with no file is said by its message, which is all it has to point with.
  if (row.file === '') return oneLine(row.message, Infinity);
  if (row.symbol === null) return undefined;
  if (isNodeId(row.symbol) && row.message !== reason) return oneLine(row.message, Infinity);
  return oneLine(row.symbol);
};

/** What a group of one level is marked with, where it is not the ordinary case. */
const LEVEL_TAG = {
  action: '',
  info: ' (info)',
  nothing: ' (nothing to join)',
} as const;

/**
 * What a group of one kind is marked with (P81). Said instead of the level: a
 * note or a finding is not a limit of reading, which is what `(info)` means.
 */
const KIND_TAG = {
  gap: '',
  note: ' (note)',
  finding: ' (finding)',
} as const;

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** How many groups the report's head names before pointing at `doctor --missing` for the rest. */
const MISSING_SAID = 3;

/**
 * The repositories probably missing (P122), where the evidence is worth
 * saying: an address or a deployment nobody answers, two kinds that agree, or
 * a directory that looks like it. A lone package or channel waits for
 * `doctor --missing`, which lists every group with every place.
 */
const missingLines = (report: DoctorReport, options: MissingSayOptions): string[] => {
  const said = (report.unresolved.missingRepos ?? []).filter((entry) => !entry.weak);
  const lines = said.slice(0, MISSING_SAID).flatMap((entry) => sayMissing(entry, { ...options, indent: '  ' }));
  if (said.length > MISSING_SAID) lines.push(`  … ${said.length - MISSING_SAID} more: flowatlas doctor --missing`);
  return lines;
};

const unresolvedSection = (
  report: DoctorReport,
  repoDirs: ReadonlyMap<string, string>,
  file?: string,
  missing: MissingSayOptions = {},
): string[] => {
  const { unresolved } = report;
  if (unresolved.status === 'skipped') return [];
  const probably = missingLines(report, missing);
  // In the words the build summary uses, and only where it says something: a
  // project whose every body was read has no gap to size.
  const { found, read } = unresolved.waysIn;
  const ways =
    read === found
      ? []
      : [`  ways in: ${found} found, ${read} with a handler that was read, ${found - read} without`];
  const acceptedLine =
    unresolved.accepted === undefined
      ? []
      : unresolved.accepted.problem !== undefined
        ? [`  warning: ${describeAcceptedProblem(unresolved.accepted.problem)}; every gap is counted as new`]
        : [
            `  ${unresolved.accepted.rows} accepted gap${unresolved.accepted.rows === 1 ? '' : 's'} left out (accepted.json; flowatlas accept --list)`,
          ];
  if (unresolved.byReason.length === 0) return ['unresolved: none', ...probably, ...ways, ...acceptedLine];

  // The build summary's three figures (P81), after the one `--strict` compares:
  // what was missed, how joins were made, and what the code does.
  const { rows, sites, notes, findings, info } = unresolved;
  const lines: string[] = [
    `unresolved: ${unresolved.total} to act on · missed: ${rows}${sites === rows ? '' : ` over ${sites} sites`}` +
      ` · notes: ${notes} · findings: ${findings}`,
    ...(info.rows === 0
      ? []
      : [`  ${plural(info.sites, 'missed place')} static reading cannot see, folded into ${plural(info.rows, 'row')}`]),
    // Its own line, with what each is: these are what a reviewer acts on, and a
    // count alone says nothing about which.
    ...(findings === 0
      ? []
      : [`  ${plural(findings, 'finding')}: ${findingsSaid(unresolved.byReason.filter((group) => group.kind === 'finding'))}`]),
    // Before the rows (P122): the one fix that may close several of them.
    ...probably,
    ...ways,
    ...acceptedLine,
    ...[confirmedLine(report.traffic)].flatMap((line) => (line === undefined ? [] : [`  ${line}`])),
  ];
  // Said on a line of its own, in the words the build summary uses: these are
  // sites where nothing joins, not sites where something was missed.
  if (unresolved.nothing.rows > 0) {
    lines.push(
      `  ${unresolved.nothing.sites} site${unresolved.nothing.sites === 1 ? '' : 's'} with nothing to join, folded into ${unresolved.nothing.rows} row${unresolved.nothing.rows === 1 ? '' : 's'}, counted in none of the above`,
    );
  }
  for (const group of unresolved.byReason) {
    const tag = KIND_TAG[group.kind] || LEVEL_TAG[group.level] || (group.excluded ? ' (not counted)' : '');
    const folded = group.sites === group.count ? '' : ` over ${group.sites} places`;
    lines.push(
      `  ${group.reason}${tag}: ${group.count} row${group.count === 1 ? '' : 's'}${folded}`,
      `    ${group.hint}`,
    );
    for (const row of group.rows) {
      const place = where(row.service, row.file, row.line, repoDirs);
      const what = shownAs(row, group.reason);
      const ways = row.waysIn === undefined ? '' : `  (${row.waysIn} way${row.waysIn === 1 ? '' : 's'} in)`;
      lines.push(`      ${place}${what === undefined ? '' : `  ${what}`}${ways}`);
      // The heading says what the kind means; this says what this place is.
      // Marked, because an unmarked sentence between two sites is read as
      // belonging to the one below it (R35), and indentation alone was not
      // enough to stop that.
      if (row.hint !== group.hint) lines.push(`        ↳ ${row.hint}`);
    }
    lines.push(...more(group.truncated, file));
  }
  if (unresolved.unknownReasons.length > 0) {
    lines.push(
      `  doctor: unknown reasons — ${unresolved.unknownReasons.join(', ')}`,
      '    Register them in packages/cli/src/doctor/hints.ts so each row can say what to do.',
    );
  }
  return lines;
};

const markerSection = (report: DoctorReport, file?: string): string[] => {
  const { markers } = report;
  if (markers.status === 'skipped') return [];
  const note = markers.note === null ? [] : [`  note: ${markers.note}`];
  if (markers.issues.length === 0) {
    return [`markers: none${markers.note === null ? '' : ''}`, ...note];
  }
  return [
    ...section(
      `markers: ${markers.errors} error${markers.errors === 1 ? '' : 's'}, ${markers.warnings} warning${markers.warnings === 1 ? '' : 's'}`,
      renderTable(markers.issues, [
        { header: 'severity', value: (issue) => issue.severity },
        { header: 'code', value: (issue) => issue.code },
        { header: 'where', value: (issue) => `${issue.service} ${at(issue.file, issue.line)}` },
        { header: 'what', value: (issue) => issue.message },
        { header: 'to do', value: (issue) => issue.hint },
      ]),
    ),
    ...note,
    ...more(markers.truncated, file),
  ];
};

const desyncSection = (report: DoctorReport, file?: string): string[] => {
  const { desync } = report;
  if (desync.status === 'skipped') return [];
  if (desync.rows.length === 0) return ['desync: none'];
  return [
    ...section(
      `desync: ${desync.rows.length + (desync.truncated ?? 0)}`,
      renderTable(desync.rows, [
        { header: 'reason', value: (row) => row.reason },
        { header: 'where', value: (row) => `${row.service} ${at(row.file, row.line)}` },
        {
          header: 'call',
          // A procedure request names its procedure where a route call has a verb and a path (P256).
          value: (row) =>
            row.procedure !== undefined ? `${row.protocol ?? 'rpc'} ${row.procedure}` : `${row.method ?? '?'} ${row.path ?? '?'}`,
        },
        { header: 'target', value: (row) => row.targetService ?? row.baseUrlEnv ?? '?' },
        { header: 'to do', value: (row) => row.hint },
      ]),
    ),
    ...more(desync.truncated, file),
  ];
};

const between = (finding: ContractFinding): string =>
  `${finding.sender.service} → ${finding.receiver.service}`;

const contractSection = (report: DoctorReport, file?: string): string[] => {
  const { contracts } = report;
  if (contracts.status === 'skipped') return [];
  if (contracts.status === 'unavailable') {
    return ['contracts: not checked', `  ${contracts.note ?? ''}`];
  }
  const tail = `, ${contracts.ignored} excused, ${contracts.unchecked} boundary directions nothing could be compared on`;
  if (contracts.errors.length === 0) return [`contracts: no errors${tail}`];
  return [
    ...section(
      `contracts: ${contracts.errorCount} error${contracts.errorCount === 1 ? '' : 's'}${tail}`,
      renderTable(contracts.errors, [
        { header: 'kind', value: (finding) => finding.kind },
        { header: 'between', value: between },
        { header: 'direction', value: (finding) => finding.direction },
        { header: 'field', value: (finding) => finding.field || '(whole type)' },
        { header: 'what', value: (finding) => finding.message },
      ]),
    ),
    ...more(contracts.truncated, file),
    ...(contracts.note === null ? [] : [`  ${contracts.note}`]),
  ];
};

/** Where a rule violation crosses, as a terminal can open it. */
const rulePlace = (violation: { at?: { service: string; file: string; line?: number } }, repoDirs: ReadonlyMap<string, string>): string =>
  violation.at === undefined ? 'no place in a file' : where(violation.at.service, violation.at.file, violation.at.line ?? 0, repoDirs);

/**
 * The architecture rules (P114): each violation nothing excused, marked new
 * when the baseline does not hold it, with where it crosses and the rule's note.
 */
const rulesSection = (report: DoctorReport, repoDirs: ReadonlyMap<string, string>, file?: string): string[] => {
  const { rules } = report;
  if (rules.status === 'skipped') return [];
  const counts = `${rules.errors} error${rules.errors === 1 ? '' : 's'}, ${rules.warnings} warning${rules.warnings === 1 ? '' : 's'}, ${rules.infos} info`;
  const tail = `${rules.new} new · ${rules.excused} excused${rules.heuristic === 0 ? '' : ` · ${rules.heuristic} along a guessed edge`}`;
  const heading = `rules: ${rules.configured} configured · ${counts} · ${tail}`;
  if (rules.violations.length === 0 && rules.unchecked.length === 0 && rules.notes.length === 0) return [heading];
  return [
    heading,
    ...rules.unchecked.map((item) => `  ${item.new ? 'new  ' : ''}${item.rule} (${item.severity}): ${item.message} (${item.reason})`),
    ...rules.notes.map((item) => `  ${item.rule}: ${item.message} (${item.reason})`),
    ...rules.violations.flatMap((item) => [
      `  ${item.new ? 'new  ' : ''}${item.rule} (${item.severity}${item.heuristic ? ', a guess' : ''}): ${item.message}`,
      `    at ${rulePlace(item, repoDirs)}${item.note === undefined ? '' : `  · why: ${item.note}`}`,
    ]),
    ...more(rules.truncated, file),
  ];
};

const baselineSection = (report: DoctorReport): string[] => {
  const { baseline } = report;
  if (baseline.status === 'skipped') return [];
  const head = `baseline: ${baseline.status} (${baseline.total.baseline} accepted, ${baseline.total.current} now, ${baseline.total.delta >= 0 ? '+' : ''}${baseline.total.delta})`;
  const lines = [head];
  if (baseline.note !== null) lines.push(`  ${baseline.note}`);
  for (const row of baseline.byReason.filter((entry) => entry.delta !== 0)) {
    lines.push(
      `  ${row.reason}: ${row.baseline} → ${row.current} (${row.delta >= 0 ? '+' : ''}${row.delta})`,
    );
  }
  if (baseline.newKeys.length > 0) {
    lines.push(`  new (${baseline.newKeys.length}):`);
    for (const key of baseline.newKeys.slice(0, 20)) lines.push(`    ${key}`);
    if (baseline.newKeys.length > 20) lines.push(`    ${moreRows(baseline.newKeys.length - 20)}`);
  }
  if (baseline.otherVersion !== undefined) lines.push(`  ${baseline.otherVersion}`);
  if (baseline.goneKeys.length > 0) {
    lines.push(`  gone (${baseline.goneKeys.length}):`);
    for (const key of baseline.goneKeys.slice(0, 20)) lines.push(`    ${key}`);
    if (baseline.goneKeys.length > 20) lines.push(`    ${moreRows(baseline.goneKeys.length - 20)}`);
  }
  return lines;
};

/**
 * Types this run could not resolve, from the folded report (R129).
 *
 * The group is the only place the count survives folding, and it is the count of
 * *sites* rather than of rows, because a row here may stand for four hundred
 * places and the number worth saying is how much of the source went unread.
 */
const unresolvedTypes = (report: DoctorReport): number =>
  report.unresolved.status === 'skipped'
    ? 0
    : (report.unresolved.byReason.find((group) => group.reason === 'type-unresolved')?.sites ?? 0);

/**
 * What the report says above its first line, about how its services were read.
 *
 * One rule per kind of read that went wrong, most telling first. A service is
 * spoken for by the first rule that takes it, and no later rule names it again:
 * a service with no way in is told so, and is not then told to install its
 * dependencies as if that were what it lacked (R170).
 */
interface HeadRule {
  /** The services, of those no earlier rule took, that this rule speaks for. */
  takes(report: DoctorReport, repos: readonly ReadRepo[]): readonly string[];
  /** What it says about the services it took, a paragraph each. */
  says(report: DoctorReport, repos: readonly ReadRepo[]): string[];
}

/**
 * A service that has no way in, named before anything about its dependencies,
 * because installing them would not give it one; where they are not installed
 * either, it says so in the same breath.
 */
const NOT_INSTALLED_EITHER = '; its dependencies are not installed either, and installing them would not give it one';

const noWayInHead: HeadRule = {
  takes: (report) => (report.unresolved.withoutWaysIn ?? []).map(({ service }) => service),
  says: (report, repos) =>
    (report.unresolved.withoutWaysIn ?? []).map((service) => {
      const repo = repos.find((each) => each.name === service.service);
      const uninstalled = repo !== undefined && lacksInstall(repo);
      return `${noWayInSentence(service)}${uninstalled ? NOT_INSTALLED_EITHER : ''}.`;
    }),
};

/**
 * The one sentence about dependencies that are not installed (R129).
 *
 * At the head rather than beside the rows, and once rather than per row, because
 * hundreds of `type-unresolved` rows already imply it and a reader either infers
 * a partial read from them or does not. By the time somebody reaches the rows
 * they have already read the summary line as a measurement.
 *
 * `rootDir` is what makes it possible to answer honestly: `repoDirs` is spelled
 * relative to the project so a row can be printed as a path somebody can open,
 * and resolving it is the difference between establishing that nothing is
 * installed and assuming it. Without a root, nothing is claimed.
 */
const partialReadHead: HeadRule = {
  takes: (_report, repos) => repos.map((repo) => repo.name),
  says: (report, repos) => {
    const notice = partialReadNotice(repos, unresolvedTypes(report));
    return notice === undefined ? [] : [notice];
  },
};

const HEAD_RULES: readonly HeadRule[] = Object.freeze([noWayInHead, partialReadHead]);

const headOf = (
  report: DoctorReport,
  repoDirs: ReadonlyMap<string, string>,
  rootDir: string | undefined,
  types: ReadonlyMap<string, string> = NO_REPOS,
): string[] => {
  let left: readonly ReadRepo[] =
    rootDir === undefined
      ? []
      : [...repoDirs.entries()].map(([name, dir]) => readRepoOf(name, resolve(rootDir, dir), types.get(name)));
  const said: string[] = [];
  for (const rule of HEAD_RULES) {
    const taken = new Set(rule.takes(report, left));
    if (taken.size === 0) continue;
    said.push(...rule.says(report, left.filter((repo) => taken.has(repo.name))));
    left = left.filter((repo) => !taken.has(repo.name));
  }
  return said.flatMap((paragraph) => [paragraph, '']);
};

export interface DoctorTextOptions {
  file?: string;
  /** Each service's type, by its name (P437): one whose reader needs no install is never told to run one. */
  types?: ReadonlyMap<string, string>;
  repoDirs?: ReadonlyMap<string, string>;
  rootDir?: string;
  /** The configuration file, for the `flowatlas link` command a missing repository is added with (P122). */
  configPath?: string;
  /** Where the command runs, which that command's path is written relative to. */
  cwd?: string;
}

/** What a missing repository's lines need to write a command that works from here. */
export const missingSayOf = (options: DoctorTextOptions): MissingSayOptions => ({
  ...(options.rootDir === undefined ? {} : { configDir: options.rootDir }),
  ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
  ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  ...(options.types === undefined ? {} : { taken: [...options.types.keys()] }),
  placeSaid: (place) => where(place.service ?? '', place.file ?? '', place.line ?? 0, options.repoDirs ?? NO_REPOS),
});

export const renderDoctorText = (report: DoctorReport, options: DoctorTextOptions = {}): string => {
  const blocks = [
    unresolvedSection(report, options.repoDirs ?? NO_REPOS, options.file, missingSayOf(options)),
    guardSection(report.unresolved.guards, (service, file, line) => where(service, file, line ?? 0, options.repoDirs ?? NO_REPOS)),
    markerSection(report, options.file),
    desyncSection(report, options.file),
    contractSection(report, options.file),
    rulesSection(report, options.repoDirs ?? NO_REPOS, options.file),
    baselineSection(report),
  ].filter((block) => block.length > 0);

  const verdict =
    report.verdict.reasons.length === 0
      ? report.strict
        ? ['verdict: nothing that fails a strict run']
        : []
      : ['verdict:', ...report.verdict.reasons.map((reason) => `  ${reason}`)];

  return `${[
    ...headOf(report, options.repoDirs ?? NO_REPOS, options.rootDir, options.types),
    summaryLine(report),
    '',
    ...blocks.flatMap((block) => [...block, '']),
    ...verdict,
  ]
    .join('\n')
    .replace(/\n+$/, '')}\n`;
};

export const renderDoctorJson = (report: DoctorReport): string =>
  `${JSON.stringify(report, null, 2)}\n`;

/**
 * The two escapes a workflow command needs, which are not the same escape.
 *
 * A message only has to survive being one line: a per cent sign and the two
 * line endings. A property value additionally sits inside a comma-separated
 * list of `key=value`, so a comma or a colon in one would end it early — which
 * is how a title carrying `POST /orders: renamed` truncates its own annotation.
 */
const escapeData = (value: string): string =>
  value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

const escapeProperty = (value: string): string =>
  escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');

export interface GithubOptions {
  /** Where the complete report was written, named in every truncation note. */
  file?: string;
  /**
   * Where each service's repository sits, relative to the checkout.
   *
   * A row's file is relative to the repository it was read from, and an
   * annotation's is relative to wherever the workflow is running. In a project
   * whose repositories are checked out side by side those are one prefix apart,
   * and without it every annotation lands on a path that does not exist.
   */
  repoDir?: (service: string) => string | undefined;
  /**
   * Where a service is written in the configuration, for a finding about the
   * service as a whole rather than a line of its code: a service with no way
   * in (R173).
   */
  serviceAt?: (service: string) => { file: string; line: number } | undefined;
  /** The configuration file, relative to the checkout: where a probably missing repository is noted (P122). */
  configAt?: { file: string; line: number };
}

const annotation = (
  level: 'error' | 'warning' | 'notice',
  place: { file: string; line: number } | undefined,
  title: string,
  message: string,
): string => {
  const where =
    place === undefined || place.file === ''
      ? ''
      : `file=${escapeProperty(place.file)}${place.line > 0 ? `,line=${place.line}` : ''},`;
  return `::${level} ${where}title=${escapeProperty(title)}::${escapeData(message)}`;
};

/** A row's file as the checkout sees it, when the configuration says where. */
const inRepo = (
  file: string,
  service: string,
  repoDir: GithubOptions['repoDir'],
): string => {
  const dir = repoDir?.(service);
  return dir === undefined || dir === '' ? file : fileIn(dir, file);
};

/**
 * The report as workflow commands, so a pull request is annotated in place.
 *
 * The text report goes out too: an annotation is attached to a line and a
 * person reading the log still wants the numbers. A row whose file cannot be
 * placed is annotated without one rather than dropped — GitHub attaches it to
 * the job, which is worse than the right line and much better than silence.
 */
export const renderDoctorGithub = (report: DoctorReport, options: GithubOptions = {}): string => {
  const lines: string[] = [];
  const at = (file: string, line: number, service: string): { file: string; line: number } => ({
    file: inRepo(file, service, options.repoDir),
    line,
  });

  // First, as the verdict says it first (R170): a warning, as it decides no exit.
  for (const service of report.unresolved.withoutWaysIn ?? []) {
    lines.push(
      annotation('warning', options.serviceAt?.(service.service), `${service.service}: no way in`, `${noWayInSentence(service)}.`),
    );
  }
  // A repository probably missing is a notice at the configuration (P122): a
  // guess, said as one, which the configuration is where to act on.
  for (const entry of (report.unresolved.missingRepos ?? []).filter((each) => !each.weak)) {
    const [first, ...others] = entry.candidates;
    const where =
      first === undefined
        ? 'Nothing next to the configured repositories looks like it.'
        : others.length === 0
          ? `${first.path} looks like it: flowatlas link ${first.path}`
          : `${entry.candidates.map((candidate) => candidate.path).join(', ')} look like it; link the one it is.`;
    lines.push(
      annotation(
        'notice',
        options.configAt,
        `Probably missing: a repository for ${entry.token}`,
        `${entry.signals.map((signal) => signal.says).join('; ')}. ${where}`,
      ),
    );
  }
  // A file of accepted gaps that could not be read decides no exit either, and
  // is said before the rows it would have hidden (P80).
  const problem = report.unresolved.accepted?.problem;
  if (problem !== undefined) {
    lines.push(annotation('warning', undefined, 'accepted.json cannot be read', `${describeAcceptedProblem(problem)}.`));
  }
  if (report.baseline.otherVersion !== undefined) {
    lines.push(annotation('notice', undefined, 'The baseline is of another version', `${report.baseline.otherVersion}.`));
  }
  for (const issue of report.markers.issues) {
    lines.push(
      annotation(
        issue.severity,
        at(issue.file, issue.line, issue.service),
        `${issue.service}: ${issue.code}`,
        `${issue.message}. ${issue.hint}`,
      ),
    );
  }
  for (const row of report.desync.rows) {
    lines.push(
      annotation(
        'error',
        at(row.file, row.line, row.service),
        `${row.service}: ${row.reason}`,
        `${row.message}. ${row.hint}`,
      ),
    );
  }
  for (const finding of report.contracts.errors) {
    // Whichever end has to change is the end to annotate, and that is the
    // sender: the receiver is declaring what it needs, which is its right.
    const ends = [
      { place: placeOf(finding.sender.symbol), service: finding.sender.service },
      { place: placeOf(finding.receiver.symbol), service: finding.receiver.service },
    ];
    const end = ends.find((candidate) => candidate.place !== undefined);
    lines.push(
      annotation(
        'error',
        end === undefined
          ? undefined
          : at(
              (end.place as { file: string; line: number }).file,
              (end.place as { file: string; line: number }).line,
              end.service,
            ),
        `${between(finding)}: ${finding.kind}`,
        finding.message,
      ),
    );
  }
  // A rule violation at the crossing hop, where the fix goes (P114): an error
  // only when it is new and fails a strict run, a warning otherwise.
  for (const item of report.rules.violations) {
    const fails = item.new && item.severity === 'error';
    lines.push(
      annotation(
        fails ? 'error' : 'warning',
        item.at === undefined ? undefined : at(item.at.file, item.at.line ?? 0, item.at.service),
        `rule ${item.rule}`,
        `${item.message}.${item.note === undefined ? '' : ` ${item.note}`}`,
      ),
    );
  }
  for (const item of report.rules.unchecked) {
    lines.push(annotation(item.new && item.severity === 'error' ? 'error' : 'warning', undefined, `rule ${item.rule}: ${item.reason}`, item.message));
  }
  if (report.baseline.status === 'grew') {
    lines.push(
      annotation(
        'error',
        undefined,
        'unresolved grew',
        `${report.baseline.total.baseline} places were accepted and there are now ${report.baseline.total.current}. Run flowatlas doctor to see which, or flowatlas doctor --accept to accept them.`,
      ),
    );
  }
  return `${lines.join('\n')}${lines.length === 0 ? '' : '\n'}${renderDoctorText(report, options)}`;
};
