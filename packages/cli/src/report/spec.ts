/**
 * The documents `flowatlas spec` writes, the inventory beside them, and the
 * change between two revisions' documents as text and as Markdown (P118).
 *
 * A document is written whole (I9: files complete); a printed table of
 * changes or routes is bounded by `maxRows`, with what was left out counted
 * and the complete file named.
 */
import {
  SPEC_CHANGE_KINDS,
  type InventoryRow,
  type SpecCaller,
  type SpecChange,
  type SpecAgainstReport,
  type SpecDiffReport,
  type WrittenSpec,
} from '@flowatlas/linker';
import YAML from 'yaml';

/** The two ways a document is written to disk. */
export const SPEC_FORMATS = ['yaml', 'json'] as const;
export type SpecFormat = (typeof SPEC_FORMATS)[number];

/** `orders.openapi.yaml`, `orders@admin.openapi.json`, `billing.asyncapi.yaml`. */
export const specFileName = (spec: Pick<WrittenSpec, 'name' | 'kind'>, format: SpecFormat): string => `${spec.name}.${spec.kind}.${format}`;

/** The file's content: key order as written, no folding, so the bytes are the same every run. */
export const renderSpecFile = (spec: WrittenSpec, format: SpecFormat): string =>
  format === 'json' ? `${JSON.stringify(spec.document, null, 2)}\n` : YAML.stringify(spec.document, { lineWidth: 0, aliasDuplicateObjects: false });

const escape = (text: string): string => text.replace(/\|/g, '\\|');
const code = (text: string): string => `\`${escape(text)}\``;
const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;

const more = (dropped: number, what: string, file?: string): string[] =>
  dropped === 0 ? [] : [`… and ${dropped} more ${what}${file === undefined ? '' : `, in ${file}`}.`, ''];

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

const callersSaid = (callers: Record<string, number>): string => {
  const entries = Object.entries(callers);
  return entries.length === 0 ? '—' : entries.map(([service, n]) => `${service} ${n}`).join(', ');
};

/** One table of every route and procedure: the code inventory. */
export const renderInventoryMarkdown = (rows: readonly InventoryRow[], options: { maxRows?: number; file?: string } = {}): string => {
  const max = options.maxRows ?? rows.length;
  const shown = rows.slice(0, max);
  const lines = [
    '## Routes',
    '',
    `${plural(rows.filter((item) => item.kind === 'http').length, 'route')}, ${plural(rows.filter((item) => item.kind === 'procedure').length, 'procedure')}, read from the code; nothing here was run.`,
    '',
    row(['service', 'verb', 'path', 'guarded', 'public', 'callers', 'tables written', 'channels published', 'fails', 'where']),
    row(['---', '---', '---', '---', '---', '---', '---', '---', '---', '---']),
    ...shown.map((item) =>
      row([
        code(item.application === undefined ? item.service : `${item.service}@${item.application}`),
        item.kind === 'procedure' ? 'procedure' : item.verb,
        code(item.path),
        item.guardedProbably === true ? 'probable' : item.guarded ? 'yes' : 'no',
        item.public === undefined ? '—' : escape(item.public),
        callersSaid(item.callers),
        item.tables.length === 0 ? '—' : item.tables.map(code).join(', '),
        item.channels.length === 0 ? '—' : item.channels.map(code).join(', '),
        item.fails.length === 0 ? '—' : item.fails.join(', '),
        item.file === undefined ? '—' : code(`${item.file}${item.line === undefined ? '' : `:${item.line}`}`),
      ]),
    ),
    '',
    ...more(rows.length - shown.length, 'routes', options.file),
  ];
  return `${lines.join('\n')}\n`;
};

export const renderInventoryJson = (rows: readonly InventoryRow[]): string => `${JSON.stringify({ routes: rows }, null, 2)}\n`;

const placeOf = (caller: SpecCaller): string => `${caller.service}${caller.file === undefined ? '' : ` ${caller.file}${caller.line === undefined ? '' : `:${caller.line}`}`}`;

/** At most three callers, then how many more. */
const callersOf = (change: SpecChange, quote: (text: string) => string): string => {
  if (change.callers.length === 0) return change.public === null ? '—' : `none; public: ${change.public}`;
  const named = change.callers.slice(0, 3).map((caller) => quote(placeOf(caller)));
  return `${named.join(', ')}${change.callers.length > 3 ? `, +${change.callers.length - 3} more` : ''}`;
};

/** What the change does to its consumers, with which way it moves the contract (P390). */
const useSaid = (change: SpecChange): string => (change.use === undefined ? '' : `${change.use.verdict} (${change.use.direction}: ${change.use.why})`);

/** Where a change is placed on the head side, when not on its own line. */
const anchorSaid = (change: SpecChange): string | undefined => {
  const anchor = change.use?.anchor;
  if (anchor === undefined || anchor.how === 'same' || anchor.from === undefined) return undefined;
  const was = `${anchor.from.file}${anchor.from.line === undefined ? '' : `:${anchor.from.line}`}`;
  return anchor.how === 'nearest' ? `placed at line ${anchor.line ?? 0}, the nearest that is left (was ${was})` : `no line left on the head side (was ${was}): said here only`;
};

/** The message without the operation it already starts with. */
const said = (change: SpecChange): string =>
  change.message.startsWith(`${change.operation}: `) ? change.message.slice(change.operation.length + 2) : change.message;

/** How many changes of each level, and how many breaking ones nobody calls. */
export const summariseSpecDiff = (report: Pick<SpecDiffReport, 'summary'>): string => {
  const { errors, warnings, infos, breaking, uncalled } = report.summary;
  return `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}, ${infos} info${infos === 1 ? '' : 's'} · ${breaking} breaking by kind, ${uncalled} of them with no caller in this project`;
};

/**
 * The changes as Markdown: one table, loudest first, bounded by `maxRows`.
 * `diff --spec` puts the same lines under "API changes"; `spec diff` under its
 * own heading.
 */
export const specDiffLines = (report: SpecDiffReport, options: { maxRows?: number; file?: string; heading?: string } = {}): string[] => {
  const max = options.maxRows ?? 50;
  const lines = [options.heading ?? '## API changes', '', summariseSpecDiff(report), ''];
  // What the verdicts could see (P390): consumers outside the repositories read are unknown.
  if (report.coverage !== undefined) lines.push(`Judged by use: ${report.coverage.said}.`, '');
  if (report.changes.length === 0) {
    lines.push(`No route or channel end changed between the two sides (${report.documents.base} document(s) before, ${report.documents.head} after).`, '');
    return lines;
  }
  const shown = report.changes.slice(0, max);
  const used = report.changes.some((change) => change.use !== undefined);
  lines.push(
    row(['level', 'change', 'operation', 'field', 'what', ...(used ? ['what its consumers do', 'deploy'] : ['callers on the base side'])]),
    row(['---', '---', '---', '---', '---', ...(used ? ['---', '---'] : ['---'])]),
    ...shown.map((change) =>
      row([
        change.level,
        code(change.kind),
        `${code(change.document)} ${code(change.operation)}`,
        change.field === null ? '—' : code(change.field),
        escape(said(change)),
        ...(used ? [escape(useSaid(change) || '—'), escape(change.use?.deployOrder?.said ?? '—')] : [callersOf(change, code)]),
      ]),
    ),
    '',
    ...more(report.changes.length - shown.length, 'changes', options.file),
  );
  // A change with no line left on the head side is said here, never on a guessed line (P390).
  const unplaced = report.changes.filter((change) => change.use?.anchor?.how === 'summary');
  if (unplaced.length > 0) {
    lines.push('Not on any line of this branch:', '', ...unplaced.map((change) => `- ${change.level} ${code(change.operation)}${change.field === null ? '' : ` ${code(change.field)}`}: ${escape(anchorSaid(change) ?? '')}`), '');
  }
  const kinds = [...new Set(shown.filter((change) => change.level === 'error').map((change) => change.kind))];
  if (kinds.length > 0) lines.push(...kinds.map((kind) => `- ${code(kind)}: ${SPEC_CHANGE_KINDS[kind].help}`), '');
  return lines;
};

export const renderSpecDiffMarkdown = (
  report: SpecDiffReport,
  refs: { base: string | null; head: string | null },
  options: { maxRows?: number; file?: string } = {},
): string => {
  const lines = [
    '## flowatlas spec diff',
    '',
    `\`${refs.base ?? 'working tree'}\` → \`${refs.head ?? 'working tree'}\``,
    '',
    ...specDiffLines(report, { ...options, heading: '### Changes' }),
    ...(options.file === undefined ? [] : [`The complete report is ${code(options.file)}.`, '']),
  ];
  return `${lines.join('\n')}\n`;
};

/** The changes as lines for a terminal: the change, then why it matters and who it breaks. */
export const renderSpecDiffText = (
  report: SpecDiffReport,
  refs: { base: string | null; head: string | null },
  options: { maxRows?: number; file?: string } = {},
): string => {
  const max = options.maxRows ?? 50;
  const shown = report.changes.slice(0, max);
  const lines = [`spec diff ${refs.base ?? 'working tree'} -> ${refs.head ?? 'working tree'}`, ''];
  if (report.changes.length === 0) lines.push('no route or channel end changed', '');
  for (const change of shown) {
    lines.push(`${change.level.padEnd(7)} ${change.kind}  ${change.document}  ${change.operation}${change.field === null ? '' : `  ${change.field}`}`);
    lines.push(`        ${said(change)}`);
    // An addition breaks nobody, so whom it would break is not said.
    if (change.level !== 'info' || (change.use !== undefined && change.use.among > 0)) lines.push(`        callers: ${callersOf(change, (text) => text)} (${change.confidence})`);
    if (change.use !== undefined) {
      lines.push(`        use: ${useSaid(change)}`);
      if (change.use.deployOrder !== undefined) lines.push(`        deploy ${change.use.deployOrder.said}`);
      const anchor = anchorSaid(change);
      if (anchor !== undefined) lines.push(`        ${anchor}`);
    }
  }
  if (report.changes.length > shown.length) lines.push(`... and ${report.changes.length - shown.length} more changes${options.file === undefined ? '' : `, in ${options.file}`}`);
  if (shown.length > 0) lines.push('');
  lines.push(summariseSpecDiff(report));
  if (report.coverage !== undefined) lines.push(`judged by use: ${report.coverage.said}`);
  return `${lines.join('\n')}\n`;
};

/* ── a committed document against the code (P195) ── */

/** What a comparison with a document never looks at, said under every answer. */
export const AGAINST_NOT_COMPARED_SAID = 'not compared: descriptions, guards and formats (a document names them in words of its own)';

/** Where a change is: the document's line for a promise, the code's for what the code does. */
const againstPlace = (change: SpecChange): string =>
  change.place === null ? '' : `${change.place.side === 'base' ? 'document' : 'code'} ${change.place.file}${change.place.line === undefined ? '' : `:${change.place.line}`}`;

const documentSaid = (document: SpecAgainstReport['documents'][number]): string =>
  `${document.kind} ${document.service} ${document.file}: ${plural(document.declared, 'operation')} declared, ${document.written} in the code`;

/** The comparison for a terminal: each document, then each change with where it is and who calls it. */
export const renderSpecAgainstText = (report: SpecAgainstReport, options: { maxRows?: number; file?: string } = {}): string => {
  const max = options.maxRows ?? 50;
  const shown = report.changes.slice(0, max);
  const lines = ['spec against the code', ...report.documents.map((document) => `  ${documentSaid(document)}`), ''];
  if (report.changes.length === 0) lines.push('every document describes the code', '');
  for (const change of shown) {
    lines.push(`${change.level.padEnd(7)} ${change.kind}  ${change.document}  ${change.operation}${change.field === null ? '' : `  ${change.field}`}`);
    lines.push(`        ${said(change)}`);
    const place = againstPlace(change);
    if (place !== '') lines.push(`        at ${place}`);
    if (change.callers.length > 0) lines.push(`        callers: ${callersOf(change, (text) => text)} (${change.confidence})`);
  }
  if (report.changes.length > shown.length) lines.push(`... and ${report.changes.length - shown.length} more changes${options.file === undefined ? '' : `, in ${options.file}`}`);
  if (shown.length > 0) lines.push('');
  lines.push(summariseSpecDiff(report), AGAINST_NOT_COMPARED_SAID);
  return `${lines.join('\n')}\n`;
};

/** The comparison as Markdown lines, under a heading of the caller's: `spec --against` and `contracts` both draw it. */
export const specAgainstLines = (report: SpecAgainstReport, options: { maxRows?: number; file?: string; heading?: string } = {}): string[] => {
  const max = options.maxRows ?? 50;
  const lines = [options.heading ?? '## Committed API documents', '', ...report.documents.map((document) => `- ${escape(documentSaid(document))}`), '', summariseSpecDiff(report), ''];
  if (report.changes.length === 0) return [...lines, 'Every document describes the code.', '', `_${AGAINST_NOT_COMPARED_SAID}._`, ''];
  const shown = report.changes.slice(0, max);
  lines.push(
    row(['level', 'change', 'operation', 'field', 'what', 'where', 'callers']),
    row(['---', '---', '---', '---', '---', '---', '---']),
    ...shown.map((change) =>
      row([
        change.level,
        code(change.kind),
        `${code(change.document)} ${code(change.operation)}`,
        change.field === null ? '—' : code(change.field),
        escape(said(change)),
        againstPlace(change) === '' ? '—' : code(againstPlace(change)),
        change.callers.length === 0 ? '—' : callersOf(change, code),
      ]),
    ),
    '',
    ...more(report.changes.length - shown.length, 'changes', options.file),
    `_${AGAINST_NOT_COMPARED_SAID}._`,
    '',
  );
  return lines;
};

export const renderSpecAgainstMarkdown = (report: SpecAgainstReport, options: { maxRows?: number; file?: string } = {}): string => {
  const lines = [
    ...specAgainstLines(report, { ...options, heading: '## flowatlas spec --against' }),
    ...(options.file === undefined ? [] : [`The complete report is ${code(options.file)}.`, '']),
  ];
  return `${lines.join('\n')}\n`;
};
