/**
 * The reports a command leaves in the output directory and a build does not
 * write again, by name, with the field each says its format in.
 *
 * One list, because whoever touches these files afterwards (`leftovers.ts`)
 * may touch nothing else: the output directory can be the project's own, and
 * a file in it that no name here says is somebody's.
 */
import { OBSERVED_FILE } from '@flowatlas/core';
import { DOCS_FILE, RULES_FILE, SPEC_AGAINST_FILE, SPEC_DIFF_FILE } from '@flowatlas/linker';
import { PULLED_COPY } from '../team/stand-in.js';

/** The file every run of `doctor` leaves behind, whatever it printed. */
export const DOCTOR_FILE = 'doctor.json';
/** The file every run of `contracts` leaves behind, whatever it printed. */
export const CONTRACTS_FILE = 'contracts.json';
/** The file every run of `diff` leaves behind, whatever it printed. */
export const DIFF_FILE = 'diff.json';
/** The document each environment's run of `check` leaves behind, whatever it printed. */
export const checkFileOf = (environment: string): string => `check.${environment}.json`;
const CHECK_FILE = /^check\..+\.json$/;

/** Each report with its version field. `accepted.json` is a person's, and none of these. */
const VERSION_FIELDS: ReadonlyMap<string, string> = new Map([
  [DOCTOR_FILE, 'doctorFormatVersion'],
  [CONTRACTS_FILE, 'contractsFormatVersion'],
  [DIFF_FILE, 'diffFormatVersion'],
  [RULES_FILE, 'rulesFormatVersion'],
  [DOCS_FILE, 'docsFormatVersion'],
  [SPEC_DIFF_FILE, 'specDiffFormatVersion'],
  [SPEC_AGAINST_FILE, 'specAgainstFormatVersion'],
  [OBSERVED_FILE, 'observedFormatVersion'],
]);

/** The graphs in a service's folder: the one read here, and the copy of the team's. */
export const SERVICE_GRAPHS: readonly string[] = ['graph.json', PULLED_COPY];

/** The field a report of this name says its format in, or nothing for a name that is no report's. */
export const versionFieldOf = (name: string): string | undefined => VERSION_FIELDS.get(name) ?? (CHECK_FILE.test(name) ? 'checkFormatVersion' : undefined);
