/**
 * The commands a report names, written so that they work as they stand (R240).
 *
 * A report is read by somebody who did not start the run: a command without
 * its base ref, its environment or its configuration fails when it is pasted,
 * or answers about something else.
 */
import { shellPath } from '../shell-path.js';

/** The part of a run's arguments that says what was compared. */
export interface ComparedAs {
  config?: string;
  base?: string;
  head?: string | null;
  env?: string;
  pulled?: boolean;
  service?: readonly string[];
  pin?: readonly string[];
  pins?: string;
}

export interface PrintedCommands {
  /** The same comparison, with each API change listed. */
  spec: string;
  /** The two that read the built graph build it first: a graph of before the branch says nothing is stale. */
  docsCheck: string;
  docsWrite: string;
  dead: string;
}

const flag = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [name, shellPath(value)]);

/**
 * The `--pin` flags that say what a run read, those it had from
 * `FLOWATLAS_PIN_*` among them: whoever pastes the command has no such
 * variables.
 */
export const pinsSaid = (given: readonly string[] | undefined, read: ReadonlyArray<{ service: string; ref: string; from: string }>): string[] => [
  ...(given ?? []),
  ...read.filter((pin) => pin.from === 'env').map((pin) => `${pin.service}=${pin.ref}`),
];

export const printedCommands = (run: ComparedAs): PrintedCommands => {
  const config = flag('--config', run.config);
  const line = (...words: string[]): string => ['flowatlas', ...words, ...config].join(' ');
  const side = run.env !== undefined ? flag('--env', run.env) : run.pulled === true ? ['--pulled'] : [shellPath(run.base ?? 'HEAD')];
  return {
    spec: line(
      'diff',
      ...side,
      ...(run.head === undefined || run.head === null ? [] : [shellPath(run.head)]),
      '--spec',
      ...(run.service ?? []).flatMap((name) => flag('--service', name)),
      ...(run.pin ?? []).flatMap((pin) => flag('--pin', pin)),
      ...flag('--pins', run.pins),
    ),
    docsCheck: `${line('build')} && ${line('docs', '--check')}`,
    docsWrite: `${line('build')} && ${line('docs', '--write')}`,
    dead: line('dead'),
  };
};
