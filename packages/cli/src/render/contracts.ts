/**
 * A contract report, drawn three ways.
 *
 * The terminal is for a person scanning it, the document is for a pull request,
 * and the JSON is for whatever reads it next. All three are the same report and
 * none of them decides anything: what is worth saying was already settled by
 * the check, and this only chooses how much of it fits.
 */
import {
  SEVERITY_RANK,
  STRIP_IMPACTS,
  type ContractFinding,
  type ContractReport,
  type Severity,
  type TrafficDiff,
  type TrafficReport,
  type UncheckedEdge,
} from '@flowatlas/contracts';
import { moreRows, renderTable, section } from '../format/table.js';

export interface ContractRenderOptions {
  /** The least severe thing worth printing. Everything worse is printed too. */
  severity?: Severity;
  /** Most findings to print. The file on disk is always complete (I9). */
  maxNodes?: number;
  /** Include the excused findings in their own section. */
  showIgnored?: boolean;
}

const DEFAULTS = { severity: 'info' as Severity, maxNodes: 150, showIgnored: true };

/** The one line that says what was looked at, whatever else is printed. */
export const summaryLine = (report: ContractReport): string => {
  const { summary } = report;
  return (
    `contracts: edges=${summary.edges} shared=${summary.shared} identical=${summary.identical} ` +
    `drift=${summary.hash_differs} unchecked=${summary.unchecked} errors=${summary.errors} ` +
    `warnings=${summary.warnings} infos=${summary.infos} ignored=${summary.ignored}`
  );
};

/**
 * How far up the list a strip belongs, among findings of one severity.
 *
 * A field the receiving handler writes a document for can lose data; a field
 * nothing it writes declares cannot lose much; and an ordinary finding is
 * neither. The first few lines of the command are what gets read, and this is
 * what decides which they are (R30).
 */
const rankOf = (finding: ContractFinding): number => {
  // `STRIP_IMPACTS` is declared worst first, so its own order is the ranking
  // and there is no second copy of it to fall out of step. An ordinary
  // finding, which has no impact, sorts where `unknown` does.
  const found = finding.impact === undefined ? -1 : STRIP_IMPACTS.indexOf(finding.impact);
  return found < 0 ? STRIP_IMPACTS.indexOf('unknown') : found;
};

/** Findings at or above the level asked for, worst first. */
export const shown = (
  findings: readonly ContractFinding[],
  severity: Severity,
): ContractFinding[] =>
  findings
    .filter((finding) => SEVERITY_RANK[finding.severity] <= SEVERITY_RANK[severity])
    .map((finding, index) => ({ finding, index }))
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity] ||
        rankOf(a.finding) - rankOf(b.finding) ||
        a.index - b.index,
    )
    .map((each) => each.finding);

/**
 * Findings a strip cannot lose anything by, counted rather than listed.
 *
 * A handler that reaches no write cannot lose data by dropping a field, and on
 * a real project a large share of the strips were on handlers like that — a
 * preview being sent the caller's whole working object on purpose. Every one
 * of them is still in `--format json` (R30).
 */
export const harmless = (findings: readonly ContractFinding[]): ContractFinding[] =>
  findings.filter((finding) => finding.impact === 'none');

const where = (finding: ContractFinding): string =>
  `${finding.sender.service} → ${finding.receiver.service}`;

const rows = <T>(all: readonly T[], max: number): { rows: T[]; dropped: number } => ({
  rows: all.slice(0, max),
  dropped: Math.max(all.length - max, 0),
});

/** `… 12 more findings; the whole list is in <file>` — never a silent cut (I9). */
export const truncationNote = (dropped: number, file?: string): string =>
  `${moreRows(dropped).replace('rows', 'findings')}${file === undefined ? '' : `; the whole list is in ${file}`}`;

/** One row of the traffic section: a diff, where it was seen, at or above the level asked. */
interface TrafficRow {
  entry: string;
  direction: string;
  diff: TrafficDiff;
}

/** The traffic section's rows (P113), request first then by status, at or above `severity`. */
const trafficRows = (traffic: TrafficReport | undefined, severity: Severity): TrafficRow[] =>
  (traffic?.entries ?? []).flatMap((comparison) => [
    ...(comparison.request?.diffs ?? []).map((diff) => ({ entry: comparison.entry, direction: 'request', diff })),
    ...Object.entries(comparison.responses ?? {}).flatMap(([status, side]) =>
      side.diffs.map((diff) => ({ entry: comparison.entry, direction: `response ${status}`, diff })),
    ),
  ]).filter((row) => SEVERITY_RANK[row.diff.severity] <= SEVERITY_RANK[severity]);

/** What the section is over, said once: the window and that it never fails anything. */
const trafficSaid = (traffic: TrafficReport): string => {
  const routes = traffic.entries.length;
  const differing = traffic.entries.filter((comparison) => comparison.differs > 0).length;
  const over = traffic.window.from === null ? 'no hour' : `${traffic.window.from} to ${traffic.window.to}`;
  return `traffic over ${over}: bodies of ${routes} route(s) read for their shape, ${differing} differing from the code; never an error on its own`;
};

/** Most crossings compared in part that are printed; the rest are counted. */
const MOST_UNSETTLED = 10;

/** The rules that kept a field from being a finding, for want of knowing (R239, P438), a type not read or cut off further down among them (R244, R259), or one read in two states (R262). */
const UNSETTLED = /^(two-states|open-shape|presence-unread|type-parameter-skip|unreadable-type|type-missing):(.*)$/;

interface Unsettled {
  readonly edge: ContractReport['edges'][number];
  readonly at: readonly string[];
  /** The places that are so for being read in two states, and whether there is another. */
  readonly inTwoStates: readonly string[];
  readonly isUnread: boolean;
}

/** The crossings where a field could not be compared, with where in the shape. */
const unsettledCrossings = (report: ContractReport): Unsettled[] =>
  report.edges.flatMap((edge) => {
    const all = edge.rulesApplied.flatMap((applied) => {
      const [, rule, path] = UNSETTLED.exec(applied) ?? [];
      return path === undefined ? [] : [{ isState: rule === 'two-states', at: path === '.' ? '(whole type)' : path }];
    });
    const states = all.filter(({ isState }) => isState);
    return all.length === 0 ? [] : [{ edge, at: [...new Set(all.map(({ at }) => at))], inTwoStates: states.map(({ at }) => at), isUnread: states.length < all.length }];
  });

/** What to do where two services read a type in two states, said for each two of them. */
const statesSaid = (unsettled: readonly Unsettled[]): string[] => {
  const pairs = new Map<string, Set<string>>();
  for (const { edge, inTwoStates } of unsettled) {
    if (inTwoStates.length === 0) continue;
    const pair = [...new Set([edge.sender.service, edge.receiver.service])].sort().join(' and ');
    pairs.set(pair, new Set([...(pairs.get(pair) ?? []), ...inTwoStates]));
  }
  return [...pairs].map(([pair, at]) => `  ${pair} read a type at ${[...at].join(', ')} in two states of its file: build ${pair} again, from one commit, to compare it`);
};

export const renderContractsText = (
  report: ContractReport,
  options: ContractRenderOptions & { file?: string } = {},
): string => {
  const settings = { ...DEFAULTS, ...options };
  const everything = shown(report.findings, settings.severity);
  const folded = harmless(everything);
  const found = rows(
    everything.filter((finding) => finding.impact !== 'none'),
    settings.maxNodes,
  );
  const lines: string[] = [summaryLine(report), ''];

  // A project where nothing reaches another service has no contract to check,
  // which is an answer rather than a failure — and a different answer from
  // "everything agrees", which is what an empty table would read as. A
  // finding with no typed boundary beside it - a GraphQL selection compared
  // with a schema (P232, P241) - is still a finding, and is shown.
  if (report.summary.edges === 0 && report.summary.unchecked === 0 && report.findings.length === 0) {
    lines.push(
      'no boundary between services in this graph: nothing calls another service, and no channel has both a publisher and a handler',
      'See flowatlas link --report for why nothing was joined.',
    );
    return `${lines.join('\n')}\n`;
  }

  lines.push(
    ...section(
      'findings',
      renderTable(found.rows, [
        { header: 'severity', value: (finding) => finding.severity },
        { header: 'kind', value: (finding) => finding.kind },
        { header: 'between', value: where },
        { header: 'direction', value: (finding) => finding.direction },
        { header: 'field', value: (finding) => finding.field || '(whole type)' },
        { header: 'what', value: (finding) => finding.message },
      ]),
    ),
    ...(found.dropped > 0 ? [`  ${truncationNote(found.dropped, options.file)}`] : []),
    ...(folded.length === 0
      ? []
      : [
          `  and ${folded.length} field${folded.length === 1 ? '' : 's'} a receiver strips on a route no write was found under, which nothing here can lose` +
            `${options.file === undefined ? '' : `; they are in ${options.file}`}`,
        ]),
  );

  if (settings.showIgnored && report.ignored.length > 0) {
    const excused = rows(report.ignored, settings.maxNodes);
    lines.push(
      ...section(
        'ignored',
        renderTable(excused.rows, [
          { header: 'kind', value: (finding) => finding.kind },
          { header: 'between', value: where },
          { header: 'field', value: (finding) => finding.field || '(whole type)' },
          { header: 'by', value: (finding) => finding.ignoredBy ?? '' },
        ]),
      ),
      ...(excused.dropped > 0 ? [`  ${truncationNote(excused.dropped, options.file)}`] : []),
    );
  }

  if (report.unchecked.length > 0) {
    const rest = rows(byReason(report.unchecked), settings.maxNodes);
    lines.push(
      ...section(
        'unchecked',
        renderTable(rest.rows, [
          { header: 'reason', value: (row) => row.reason },
          { header: 'places', value: (row) => String(row.count), align: 'right' },
          { header: 'first', value: (row) => row.first.edgeKey.split('|')[0] ?? '' },
          { header: 'what to do', value: (row) => row.first.hint },
        ]),
      ),
      ...(rest.dropped > 0 ? [`  ${truncationNote(rest.dropped, options.file)}`] : []),
    );
  }

  const unsettled = unsettledCrossings(report);
  if (unsettled.length > 0) {
    const open = rows(unsettled, Math.min(MOST_UNSETTLED, settings.maxNodes));
    lines.push(
      ...section(
        'compared in part',
        renderTable(open.rows, [
          { header: 'between', value: (row) => `${row.edge.sender.service} → ${row.edge.receiver.service}` },
          { header: 'direction', value: (row) => row.edge.direction },
          { header: 'where', value: (row) => row.edge.edge.to },
          { header: 'at', value: (row) => row.at.join(', ') },
        ]),
      ),
      ...(unsettled.some(({ isUnread }) => isUnread)
        ? ['  a shape there may have more fields than were read, or nothing told whether one may be left out, or what a type parameter stands for, or a type there was not read, or only so far down: that could not be compared']
        : []),
      ...statesSaid(unsettled),
      ...(open.dropped > 0 ? [`  … ${open.dropped} more of these${options.file === undefined ? '' : `; the whole list is in ${options.file}, under rulesApplied`}`] : []),
    );
  }

  if (report.traffic !== undefined) {
    const traffic = rows(trafficRows(report.traffic, settings.severity), settings.maxNodes);
    lines.push(
      ...section(
        'traffic',
        renderTable(traffic.rows, [
          { header: 'severity', value: (row) => row.diff.severity },
          { header: 'kind', value: (row) => row.diff.kind },
          { header: 'route', value: (row) => row.entry },
          { header: 'direction', value: (row) => row.direction },
          { header: 'field', value: (row) => row.diff.path || '(whole body)' },
          { header: 'seen', value: (row) => `${row.diff.seenIn}/${row.diff.of}`, align: 'right' },
          { header: 'what', value: (row) => row.diff.message },
        ]),
      ),
      `  ${trafficSaid(report.traffic)}`,
      ...(traffic.dropped > 0 ? [`  ${truncationNote(traffic.dropped, options.file)}`] : []),
    );
  }
  return `${lines.join('\n')}\n`;
};

interface UncheckedGroup {
  reason: string;
  count: number;
  first: UncheckedEdge;
}

/**
 * The unchecked list folded to one row per reason and remedy.
 *
 * Three hundred rows saying "this call declares no body type" teach a reader to
 * stop reading the list, and the three hundredth says nothing the first did
 * not. The count is kept beside the reason so nothing is hidden, and the whole
 * list is in the file.
 *
 * Folded by the remedy as well as the reason, because one reason can have two:
 * a request with no type wants a typed argument and a response with no type
 * wants a return type, and a row standing for both would send half its sites to
 * the wrong file.
 */
export const byReason = (unchecked: readonly UncheckedEdge[]): UncheckedGroup[] => {
  const found = new Map<string, UncheckedGroup>();
  for (const row of unchecked) {
    const key = `${row.reason}\0${row.hint}`;
    const group = found.get(key);
    if (group === undefined) found.set(key, { reason: row.reason, count: 1, first: row });
    else group.count += 1;
  }
  return [...found.values()].sort(
    (a, b) => b.count - a.count || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0),
  );
};

const escape = (text: string): string => text.replace(/\|/g, '\\|');

/** One row of a document table, with the bars a reader's renderer expects. */
const markdownRow = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;

export const renderContractsMarkdown = (
  report: ContractReport,
  options: ContractRenderOptions & { file?: string } = {},
): string => {
  const settings = { ...DEFAULTS, ...options };
  const found = rows(shown(report.findings, settings.severity), settings.maxNodes);
  const lines: string[] = ['## Contracts', '', summaryLine(report), ''];

  if (found.rows.length === 0) {
    lines.push('Nothing at or above this level.', '');
  } else {
    lines.push(
      '| severity | kind | between | direction | field | what |',
      '|---|---|---|---|---|---|',
      ...found.rows.map((finding) =>
        markdownRow([
          finding.severity,
          finding.kind,
          escape(where(finding)),
          finding.direction,
          escape(finding.field || '(whole type)'),
          escape(finding.message),
        ]),
      ),
    );
    lines.push('');
    if (found.dropped > 0) lines.push(truncationNote(found.dropped, options.file), '');
  }

  if (settings.showIgnored && report.ignored.length > 0) {
    lines.push('### Ignored', '', '| kind | between | field | by |', '|---|---|---|---|');
    for (const finding of report.ignored.slice(0, settings.maxNodes)) {
      lines.push(
        markdownRow([
          finding.kind,
          escape(where(finding)),
          escape(finding.field || '(whole type)'),
          escape(finding.ignoredBy ?? ''),
        ]),
      );
    }
    lines.push('');
  }

  if (report.unchecked.length > 0) {
    lines.push('### Unchecked', '', '| reason | places | what to do |', '|---|---|---|');
    for (const group of byReason(report.unchecked)) {
      lines.push(markdownRow([group.reason, String(group.count), escape(group.first.hint)]));
    }
    lines.push('');
  }

  if (report.traffic !== undefined) {
    lines.push('### Traffic', '', trafficSaid(report.traffic), '');
    const traffic = trafficRows(report.traffic, settings.severity).slice(0, settings.maxNodes);
    if (traffic.length > 0) {
      lines.push('| severity | kind | route | direction | field | seen | what |', '|---|---|---|---|---|---|---|');
      for (const row of traffic) {
        lines.push(
          markdownRow([
            row.diff.severity,
            row.diff.kind,
            escape(row.entry),
            row.direction,
            escape(row.diff.path || '(whole body)'),
            `${row.diff.seenIn}/${row.diff.of}`,
            escape(row.diff.message),
          ]),
        );
      }
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
};

/**
 * The report as data.
 *
 * Filtered the same way the other two are, so a script asking for errors gets
 * the errors it would have read on screen. The file written beside the graph is
 * the unfiltered one, and the command says so.
 */
export const renderContractsJson = (
  report: ContractReport,
  options: ContractRenderOptions = {},
): string => {
  const settings = { ...DEFAULTS, ...options };
  return `${JSON.stringify(
    {
      ...report,
      findings: shown(report.findings, settings.severity),
    },
    null,
    2,
  )}\n`;
};
