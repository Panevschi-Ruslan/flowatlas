/**
 * What a health check says, and the shape a script may rely on.
 *
 * Two files come out of `doctor` and neither is the graph, so both are versioned
 * apart from it: the graph is rebuilt whenever anybody likes, while a build that
 * reads `doctor.json` breaks silently when a field moves. Bump the format
 * version when a field is removed or changes meaning.
 */
import { ROW_KIND_NAMES, type GuardDoubts, type RowKind } from '@flowatlas/core';
import { contractFindingSchema } from '@flowatlas/contracts';
import type { ContractFinding } from '@flowatlas/contracts';
import { ruleUncheckedSchema, ruleViolationSchema, type RuleNote, type RuleUnchecked, type RuleViolation } from '@flowatlas/linker';
import { z } from 'zod';
import { guardDoubtsSchema } from './guards.js';
import { MARKER_CODES, type MarkerIssue } from './markers.js';
import type { MissingRepoEntry } from './missing.js';

/**
 * Version of `.flowatlas/doctor.json`.
 *
 * 2: `level` gained `nothing`, and `unresolved` a count of the places that
 * carry it. `rows` and `sites` stopped including them.
 */
export const DOCTOR_FORMAT_VERSION = 2;

/**
 * Version of `flowatlas.baseline.json`, which moves independently.
 *
 * 2 (P114) added `rules`: the keys of the rule violations accepted. A
 * baseline of version 1 is still read, as one that accepted no violation.
 */
export const BASELINE_FORMAT_VERSION = 2;

/** The six things `doctor` looks at. Any subset can be asked for. */
export const SECTIONS = ['unresolved', 'markers', 'desync', 'contracts', 'rules', 'baseline'] as const;

export type Section = (typeof SECTIONS)[number];

/** How a section ended up: it ran, it was asked not to, or it could not. */
export const SECTION_STATUSES = ['ok', 'skipped', 'unavailable'] as const;

export type SectionStatus = (typeof SECTION_STATUSES)[number];

/** One place the tool could not read, as it is printed. */
export interface DoctorRow {
  service: string;
  file: string;
  line: number;
  symbol: string | null;
  /**
   * `action` for something to fix, `info` for a limit of static reading,
   * `nothing` for a place where no edge exists to be drawn.
   */
  level: 'action' | 'info' | 'nothing';
  /** How many places this row stands for; more than one only below `action`. */
  sites: number;
  message: string;
  hint: string;
  /**
   * How many ways in of its service reach the place, where the row says so
   * (P89: a loop that runs a query per item). The group is ranked by it.
   */
  waysIn?: number;
}

/** Every row of one reason, with the advice they share. */
export interface ReasonGroup {
  reason: string;
  level: 'action' | 'info' | 'nothing';
  /** What the rows are about (P81): a gap, a note, or a finding about the code. */
  kind: RowKind;
  /** Rows in the list. */
  count: number;
  /**
   * Places those rows stand for. Equal to `count` for anything actionable.
   *
   * Summing this over every group does not give `unresolved.sites`: a group at
   * level `nothing` is counted in `unresolved.nothing` instead, and the two are
   * deliberately never added together.
   */
  sites: number;
  /** False when the catalogue has no advice for this reason. */
  known: boolean;
  /** True when `doctor.ignoreReasons` takes this out of the growth check. */
  excluded: boolean;
  hint: string;
  rows: DoctorRow[];
  /** Rows left out of `rows` by `--max-nodes`. Absent when nothing was cut. */
  truncated?: number;
}

/** A call whose target route is not where it was expected to be. */
export interface DesyncRow {
  /** Id of the `http_out` or `ui_api_call` node. */
  call: string;
  service: string;
  method: string | null;
  path: string | null;
  baseUrlEnv: string | null;
  targetService: string | null;
  /** The procedure a request of kind `rpc` asks for, which stands where a verb and a path would (P256). */
  procedure?: string;
  /** The protocol its link sends it over: `trpc`, `rpc`, `openapi` (P256). */
  protocol?: string;
  reason: string;
  file: string;
  line: number;
  message: string;
  hint: string;
}

/** How the project compares with what was accepted. */
export interface BaselineDelta {
  status: 'ok' | 'grew' | 'missing' | 'invalid' | 'skipped';
  /** Why, when the status is `invalid` or `missing`. */
  note: string | null;
  total: { baseline: number; current: number; delta: number };
  byReason: Array<{ reason: string; baseline: number; current: number; delta: number }>;
  /** Keys present now and not in the baseline. */
  newKeys: string[];
  /** Keys in the baseline and not present now. */
  goneKeys: string[];
  /** Said beside new rows where another version accepted the baseline (R242): they may be new to this version alone. */
  otherVersion?: string;
  truncated?: number;
}

export interface DoctorVerdict {
  exitCode: 0 | 1 | 2;
  /**
   * One sentence per thing the verdict says, in the order its rules say them;
   * empty when nothing applies. Not every sentence decides the code: a service
   * with no way in is said first and decides nothing (R170).
   */
  reasons: string[];
}

export interface DoctorReport {
  doctorFormatVersion: number;
  schemaVersion: number;
  flowatlasVersion: string;
  /** ISO-8601. Replaced with a fixed value before a snapshot is compared. */
  generatedAt: string;
  strict: boolean;
  /** Where the baseline was looked for, or null when none was. */
  baselinePath: string | null;
  /** Sections this run was asked for. */
  sections: Section[];
  /** Set when the rows were read from the database rather than the graph file. */
  note: string | null;
  unresolved: {
    status: SectionStatus;
    /**
     * What `--strict` compares: places a person can act on.
     *
     * The sum of `sites` over actionable rows, less any reason
     * `doctor.ignoreReasons` names. Informational rows are counted in `info`
     * and never here — no edit to the repository would remove one, so a build
     * that failed on them would be asking for the impossible.
     */
    total: number;
    /**
     * Rows that say something was not read - gaps, by `countsOf` (P81):
     * actionable and informational alike, and never the ones where there was
     * nothing to read, nor notes or findings.
     */
    rows: number;
    /** Places those rows stand for. */
    sites: number;
    /** Rows saying how a join or a reading was made, with nothing missed (P81). */
    notes: number;
    /**
     * Rows saying something about the code itself (P81): a likely N+1, a route
     * with no guard. An actionable one is still in `total`, so a baseline keeps
     * its verdict.
     */
    findings: number;
    /** Gap rows at `info`: places static reading cannot see. */
    info: { rows: number; sites: number };
    /** Places where nothing joins. Reported, never added to anything. */
    nothing: { rows: number; sites: number };
    excluded: { reasons: string[]; sites: number };
    /**
     * Gaps `accepted.json` names (P72): out of every count above, present only
     * when there are some or the file could not be read. `problem` says why it
     * accepted nothing (P80): every row is then counted as new.
     */
    accepted?: {
      rows: number;
      sites: number;
      problem?: { path: string; kind: 'unparseable' | 'invalid' | 'newer-version' | 'unknown-version'; detail: string };
    };
    byReason: ReasonGroup[];
    /** Reasons the catalogue has never heard of, each named once. */
    unknownReasons: string[];
    /**
     * Ways in found, and those with a handler whose body was read — the figure
     * `build` prints. Where most of one service's are unread it is a verdict
     * reason as well (R94); anywhere else it is the size of the gap the
     * `route-handler-unread` rows name.
     */
    waysIn: { found: number; read: number };
    /**
     * Services a server reader read, that hold code and have no way in at all,
     * each with what its repository looks like (R170). Absent when there is
     * none. The first thing the verdict names, and the first line of the text
     * report, because it is what a reader of that service needs to hear first:
     * nothing reaches its code, and installing its dependencies would not change
     * that.
     */
    withoutWaysIn?: Array<{ service: string; looksLike: string }>;
    /**
     * The repositories that are probably missing from the project (P122),
     * likeliest first, each with the evidence for it and the directories on
     * disk that look like it. A guess, said as one: it decides no exit code
     * and changes no join. Absent when nothing points at one.
     */
    missingRepos?: MissingRepoEntry[];
    /**
     * The checks in front of ways in that are only probable, and what stands
     * there and was not read, by service (P437). Absent when there is neither.
     */
    guards?: GuardDoubts[];
  };
  markers: {
    status: SectionStatus;
    note: string | null;
    errors: number;
    warnings: number;
    issues: MarkerIssue[];
    truncated?: number;
  };
  desync: {
    status: SectionStatus;
    rows: DesyncRow[];
    truncated?: number;
  };
  contracts: {
    status: SectionStatus;
    note: string | null;
    errors: ContractFinding[];
    errorCount: number;
    ignored: number;
    unchecked: number;
    truncated?: number;
  };
  /**
   * The architecture rules (P114): violations nothing excused, each marked
   * `new` when the baseline does not hold its key. `--strict` fails on a new
   * one at `error` (a guessed one only with `rulesSettings.failOnHeuristic`)
   * and on a rule at `error` that could not be checked.
   */
  rules: {
    status: SectionStatus;
    note: string | null;
    /** Rules the configuration declares. */
    configured: number;
    errors: number;
    warnings: number;
    infos: number;
    /** Violations and unchecked rules the baseline does not hold. */
    new: number;
    /** Of those, the ones that fail a strict run. */
    failing: number;
    heuristic: number;
    excused: number;
    violations: Array<RuleViolation & { new: boolean }>;
    unchecked: Array<RuleUnchecked & { new: boolean }>;
    notes: RuleNote[];
    truncated?: number;
  };
  baseline: BaselineDelta;
  verdict: DoctorVerdict;
  /**
   * What traffic said of the best guesses (P110), present only with an
   * observed file beside the database: how many `heuristic` joins the graph
   * has, how many of them the window went through, and how many rows
   * explaining a guess were left out because of it. Read beside the graph,
   * never written into it.
   */
  traffic?: { window: string; bestGuesses: number; confirmed: number; withdrawn: number };
}

const level = z.enum(['action', 'info', 'nothing']);
const status = z.enum(SECTION_STATUSES);
const truncated = z.number().int().positive().optional();

export const doctorRowSchema = z.object({
  service: z.string(),
  file: z.string(),
  line: z.number().int().nonnegative(),
  symbol: z.string().nullable(),
  level,
  sites: z.number().int().positive(),
  message: z.string(),
  hint: z.string().min(1),
});

export const markerIssueSchema = z.object({
  code: z.enum(MARKER_CODES),
  severity: z.enum(['error', 'warning']),
  marker: z.string(),
  argument: z.string().nullable(),
  symbol: z.string(),
  service: z.string(),
  file: z.string(),
  line: z.number().int().nonnegative(),
  message: z.string(),
  hint: z.string().min(1),
});

export const desyncRowSchema = z.object({
  call: z.string(),
  service: z.string(),
  method: z.string().nullable(),
  path: z.string().nullable(),
  baseUrlEnv: z.string().nullable(),
  targetService: z.string().nullable(),
  procedure: z.string().optional(),
  protocol: z.string().optional(),
  reason: z.string(),
  file: z.string(),
  line: z.number().int().nonnegative(),
  message: z.string(),
  hint: z.string().min(1),
});

export const doctorReportSchema = z.object({
  doctorFormatVersion: z.literal(DOCTOR_FORMAT_VERSION),
  schemaVersion: z.number().int().nonnegative(),
  flowatlasVersion: z.string(),
  generatedAt: z.string(),
  strict: z.boolean(),
  baselinePath: z.string().nullable(),
  sections: z.array(z.enum(SECTIONS)),
  note: z.string().nullable(),
  unresolved: z.object({
    status,
    total: z.number().int().nonnegative(),
    rows: z.number().int().nonnegative(),
    sites: z.number().int().nonnegative(),
    notes: z.number().int().nonnegative(),
    findings: z.number().int().nonnegative(),
    info: z.object({
      rows: z.number().int().nonnegative(),
      sites: z.number().int().nonnegative(),
    }),
    nothing: z.object({
      rows: z.number().int().nonnegative(),
      sites: z.number().int().nonnegative(),
    }),
    excluded: z.object({
      reasons: z.array(z.string()),
      sites: z.number().int().nonnegative(),
    }),
    accepted: z
      .object({
        rows: z.number().int().nonnegative(),
        sites: z.number().int().nonnegative(),
        problem: z
          .object({
            path: z.string(),
            kind: z.enum(['unparseable', 'invalid', 'newer-version', 'unknown-version']),
            detail: z.string(),
          })
          .optional(),
      })
      .optional(),
    byReason: z.array(
      z.object({
        reason: z.string(),
        level,
        kind: z.enum(ROW_KIND_NAMES),
        count: z.number().int().nonnegative(),
        sites: z.number().int().nonnegative(),
        known: z.boolean(),
        excluded: z.boolean(),
        hint: z.string().min(1),
        rows: z.array(doctorRowSchema),
        truncated,
      }),
    ),
    unknownReasons: z.array(z.string()),
    waysIn: z.object({
      found: z.number().int().nonnegative(),
      read: z.number().int().nonnegative(),
    }),
    withoutWaysIn: z.array(z.object({ service: z.string(), looksLike: z.string() })).optional(),
    missingRepos: z
      .array(
        z.object({
          token: z.string(),
          score: z.number().int().positive(),
          places: z.number().int().nonnegative(),
          kinds: z.array(z.string()),
          weak: z.boolean(),
          signals: z.array(
            z.object({
              kind: z.string(),
              name: z.string(),
              says: z.string(),
              places: z.array(
                z.object({
                  service: z.string().optional(),
                  file: z.string().optional(),
                  line: z.number().int().positive().optional(),
                  gapId: z.string().optional(),
                  // A place of traffic (P144): one blind-spot group of a service nobody configured.
                  seen: z
                    .object({
                      kind: z.string(),
                      places: z.number().int().nonnegative(),
                      count: z.number().int().nonnegative(),
                      names: z.array(z.string()),
                      window: z.string(),
                      // The place's service called the name by its peer.service (P146).
                      called: z.literal(true).optional(),
                    })
                    .optional(),
                }),
              ),
            }),
          ),
          candidates: z.array(
            z.object({
              path: z.string(),
              name: z.string().optional(),
              manifest: z.string().optional(),
              unread: z.string().optional(),
              matchedBy: z.array(z.string()),
            }),
          ),
        }),
      )
      .optional(),
    guards: guardDoubtsSchema.optional(),
  }),
  markers: z.object({
    status,
    note: z.string().nullable(),
    errors: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
    issues: z.array(markerIssueSchema),
    truncated,
  }),
  desync: z.object({ status, rows: z.array(desyncRowSchema), truncated }),
  contracts: z.object({
    status,
    note: z.string().nullable(),
    errors: z.array(contractFindingSchema),
    errorCount: z.number().int().nonnegative(),
    ignored: z.number().int().nonnegative(),
    unchecked: z.number().int().nonnegative(),
    truncated,
  }),
  rules: z.object({
    status,
    note: z.string().nullable(),
    configured: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
    infos: z.number().int().nonnegative(),
    new: z.number().int().nonnegative(),
    failing: z.number().int().nonnegative(),
    heuristic: z.number().int().nonnegative(),
    excused: z.number().int().nonnegative(),
    violations: z.array(ruleViolationSchema.extend({ new: z.boolean() })),
    unchecked: z.array(ruleUncheckedSchema.extend({ new: z.boolean() })),
    notes: z.array(z.object({ rule: z.string(), reason: z.string(), service: z.string(), message: z.string() })),
    truncated,
  }),
  baseline: z.object({
    status: z.enum(['ok', 'grew', 'missing', 'invalid', 'skipped']),
    note: z.string().nullable(),
    total: z.object({
      baseline: z.number().int().nonnegative(),
      current: z.number().int().nonnegative(),
      delta: z.number().int(),
    }),
    byReason: z.array(
      z.object({
        reason: z.string(),
        baseline: z.number().int().nonnegative(),
        current: z.number().int().nonnegative(),
        delta: z.number().int(),
      }),
    ),
    newKeys: z.array(z.string()),
    goneKeys: z.array(z.string()),
    otherVersion: z.string().optional(),
    truncated,
  }),
  traffic: z
    .object({
      window: z.string(),
      bestGuesses: z.number().int().nonnegative(),
      confirmed: z.number().int().nonnegative(),
      withdrawn: z.number().int().nonnegative(),
    })
    .optional(),
  verdict: z.object({
    exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    reasons: z.array(z.string()),
  }),
});

/** Reads a report back, or says which field is wrong. */
export const parseDoctorReport = (value: unknown): DoctorReport =>
  doctorReportSchema.parse(value) as DoctorReport;
