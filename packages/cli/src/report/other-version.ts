/**
 * A base another version of flowatlas built, or read a service of (R242): the
 * team's pulled graph, or the last build after an upgrade. A build of some
 * services takes the others as an earlier version read them, so the version of
 * the whole does not answer for each.
 *
 * Two versions may read the same code differently, so what differs between the
 * sides may be neither side's code. A finding has two ends, and what stands
 * between them may be in a third service: where one service was read by another
 * version, nothing the base alone has was seen to be fixed, and no verdict is
 * `safe` past it. A service read at a ref is always read by the version that runs.
 */
import type { Freshness } from '@flowatlas/core';
import { openGraphDb, type DiffSource, type DiffWarning } from '@flowatlas/linker';
import { VERSION } from '../version.js';

/** The version that built a graph, null where nothing says which; undefined where it is this one. */
export type OtherVersion = string | null | undefined;

/** The version among those that name it which is not this one: a graph is packed by one and may have been built by another. */
export const otherVersionOf = (...said: ReadonlyArray<string | undefined>): OtherVersion => {
  const known = said.filter((each) => each !== undefined);
  return known.length === 0 ? null : known.find((each) => each !== VERSION);
};

/** The version a database says wrote it. */
export const builderOfDatabase = (path: string): string | undefined => {
  const db = openGraphDb(path, { readonly: true });
  try {
    return db.flowatlasVersion();
  } finally {
    db.close();
  }
};

/**
 * Which version read each service of a graph, where it is not this one: what
 * the build wrote of it, or the version of the whole. A graph of this version
 * with nothing beside it does not say what it was put together from.
 */
export const readerIn = (freshness: Freshness | undefined, builtBy: OtherVersion): ((service: string) => OtherVersion) => {
  const whole = builtBy === undefined && freshness === undefined ? null : builtBy;
  return (service) => {
    const readBy = (freshness?.pulled?.[service] ?? freshness?.services[service])?.readBy;
    if (readBy === undefined) return whole;
    return readBy === VERSION ? undefined : readBy;
  };
};

/** `0.8.1`, as every sentence about it names it. */
export const builderSaid = (other: string | null): string => (other === null ? 'a flowatlas that did not say its version' : `flowatlas ${other}`);

export interface OtherVersions {
  /** What built the whole base, where that is another version. */
  builtBy: OtherVersion;
  /** The services another version read, each with it. */
  services: ReadonlyMap<string, string | null>;
}

interface Side {
  otherVersion?: string | null;
  sources: Record<string, DiffSource>;
}

/** Who else read any of what is compared; undefined where this version read all of it. */
export const otherVersionsIn = (base: Side, head: Side): OtherVersions | undefined => {
  const services = new Map(
    [base, head].flatMap(({ sources }) =>
      Object.entries(sources).flatMap(([name, { flowatlasVersion }]) => (flowatlasVersion === undefined ? [] : [[name, flowatlasVersion] as const])),
    ),
  );
  return base.otherVersion === undefined && services.size === 0 ? undefined : { builtBy: base.otherVersion, services };
};

/** How the team's graph is built again; what takes it from there is the reader's to add. */
export const TEAM_BUILDS = `flowatlas build and flowatlas publish with ${VERSION} where the team's graph is built, then flowatlas pull here`;

/** `catalog, orders and stores`. */
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] as string}`);

/** `catalog and orders were read by flowatlas 0.8.0 and stores by flowatlas 0.7.0`. */
const readersSaid = (services: ReadonlyMap<string, string | null>): string => {
  const by = new Map<string | null, string[]>();
  for (const [name, version] of [...services].sort(([a], [b]) => (a < b ? -1 : 1))) by.set(version, [...(by.get(version) ?? []), name]);
  return listed([...by].map(([version, names], at) => `${listed(names)}${at > 0 ? '' : names.length === 1 ? ' was read' : ' were read'} by ${builderSaid(version)}`));
};

/** The one line every answer says it in: the versions, the services where they were not all read by one, and how to compare without the difference. */
export const otherVersionWarning = ({ builtBy, services }: OtherVersions, again: string): DiffWarning => {
  const apart = new Map([...services].filter(([, version]) => version !== builtBy));
  const readers = apart.size === 0 ? '' : `in the base, ${readersSaid(apart)}`;
  const who = builtBy === undefined ? readers : `the base was built by ${builderSaid(builtBy)}${readers === '' ? '' : `, ${readers}`}`;
  return {
    reason: 'base-of-another-version',
    service: null,
    message:
      `${who} and this is ${VERSION}, so what differs may be what each version reads and not the code, ` +
      `and what the base alone has is not compared rather than fixed; to compare without that, ${again}`,
    hint: '',
  };
};
