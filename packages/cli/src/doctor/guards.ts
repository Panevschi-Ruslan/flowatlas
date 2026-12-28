/**
 * What `doctor` says about the checks in front of ways in that are only
 * probable, and about what stands there and was not read (P437).
 *
 * Absent from the report where every check is certain: a project whose
 * readers draw no doubt sees nothing new.
 */
import { guardDoubts, type GuardDoubts } from '@flowatlas/core';
import type { GraphDb } from '@flowatlas/linker';
import { z } from 'zod';

const reason = { why: z.string(), file: z.string().optional(), line: z.number().int().positive().optional() };

/** As `doctor.json` holds it, under `unresolved.guards`. */
export const guardDoubtsSchema = z.array(
  z.object({
    service: z.string(),
    probable: z.array(z.object({ id: z.string(), name: z.string(), why: z.array(z.string()), entries: z.array(z.string()) })),
    unread: z.array(z.object({ what: z.string(), ...reason, entries: z.array(z.string()) })),
  }),
);

/** The doubts of a graph, for one service where one is asked about. */
export const guardDoubtsOf = (db: GraphDb, service?: string): { guards?: GuardDoubts[] } => {
  const guards = guardDoubts({
    entries: db.nodesByType('entry').filter((entry) => service === undefined || entry.repo === service),
    guardsOf: (id) => db.edgesFrom(id, ['guarded_by']),
    labelOf: (id) => db.node(id)?.label,
  });
  return guards.length === 0 ? {} : { guards };
};

/** How many of each a service's lines name, and how many ways in each line does. */
const MOST_LINES = 5;
const MOST_ENTRIES = 3;

/** `entry:orders:http:GET:/orders` as a person says it. */
const entrySaid = (id: string): string => id.replace(/^entry:[^:]+:http:([A-Z]+):/, '$1 ');

const waysSaid = (entries: readonly string[]): string => {
  const named = entries.slice(0, MOST_ENTRIES).map(entrySaid).join(', ');
  const more = entries.length - MOST_ENTRIES;
  return more > 0 ? `${named} and ${more} more` : named;
};

const bounded = <T>(items: readonly T[], say: (item: T) => string): string[] => [
  ...items.slice(0, MOST_LINES).map(say),
  ...(items.length > MOST_LINES ? [`    … ${items.length - MOST_LINES} more, in doctor.json`] : []),
];

/** The section of the text report; empty where there is no doubt to say. */
export const guardSection = (guards: readonly GuardDoubts[] | undefined, placeOf: (service: string, file: string, line?: number) => string): string[] => {
  if (guards === undefined || guards.length === 0) return [];
  const probable = guards.reduce((sum, each) => sum + each.probable.length, 0);
  const unread = guards.reduce((sum, each) => sum + each.unread.length, 0);
  return [
    `guards: ${probable} only probable, ${unread} thing${unread === 1 ? '' : 's'} in front of a way in not read`,
    ...guards.flatMap((each) => [
      `  ${each.service}`,
      ...bounded(each.probable, ({ name, why, entries }) => `    probable: ${name}, in front of ${waysSaid(entries)}: ${why.join('; ')}`),
      ...bounded(
        each.unread,
        ({ what, why, file, line, entries }) =>
          `    not read: ${what}${file === undefined ? '' : ` at ${placeOf(each.service, file, line)}`}, in front of ${waysSaid(entries)}: ${why}`,
      ),
    ]),
  ];
};
