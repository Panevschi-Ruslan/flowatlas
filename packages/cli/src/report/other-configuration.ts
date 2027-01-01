/**
 * A base read under another configuration than the one here, whole or in some
 * services (R261): the team's pulled graph, or services a build of others left
 * as they were. As with another version (`other-version.ts`), what differs may
 * be neither side's code, and one such service is enough. Unlike there, a
 * finding only one side has may be the configuration's as well as the change's,
 * so the verdict is not `unsafe` on it either.
 */
import { hashConfig, hashReading, type FlowatlasConfig, type Freshness } from '@flowatlas/core';
import type { DiffSource, DiffWarning } from '@flowatlas/linker';
import { cachePathFor, loadBuildCache } from '../build/cache.js';
import { listed } from './other-version.js';

/** Whether a service was read under another configuration, or nothing says. */
type OtherConfiguration = NonNullable<DiffSource['configuration']>;

/** What a configuration's reading hashes to, as a graph packed here or elsewhere says it; null where it does not. */
export const readHashSaid = (said: { readHash?: string | null; configHash?: string }, config: FlowatlasConfig): string | null => {
  if (said.readHash !== undefined) return said.readHash;
  // A bundle from before that hash: of the same configuration, or of one that may differ in what no reading asks.
  return said.configHash === hashConfig(config) ? hashReading(config) : null;
};

/**
 * What the graph in `outputDir`, built at `builtAt`, was built under, by the
 * cache of that same build: the configuration may be another by now, or a
 * later build have failed and left it there.
 */
export const readHashOfGraph = (outputDir: string, builtAt: string | undefined, config: FlowatlasConfig): string | null => {
  const read = loadBuildCache(cachePathFor(outputDir));
  if (read === null || 'problem' in read) return null;
  if (read.cache.earlierGraph !== undefined) return read.cache.earlierGraph.readHash;
  return read.cache.builtAt === builtAt ? readHashSaid(read.cache, config) : null;
};

/** What each service of a graph was read under: what the build wrote of it, or as the whole was. */
export const readHashesIn =
  (freshness: Freshness | undefined, whole: string | null): ((service: string) => string | null) =>
  (service) => {
    const own = (freshness?.pulled?.[service] ?? freshness?.services[service])?.readUnder;
    return own === undefined ? whole : own;
  };

/** What a source says of such a hash: nothing where it is this configuration's, or none is given. */
export const configurationOf = (readUnder: string | null | undefined, config: FlowatlasConfig): Pick<DiffSource, 'configuration'> => {
  if (readUnder === undefined || readUnder === hashReading(config)) return {};
  return { configuration: readUnder === null ? 'unknown' : 'another' };
};

/** The services of what is compared that were not read under this configuration; undefined where all were. */
export const otherConfigurationsIn = (...sides: ReadonlyArray<{ sources: Record<string, DiffSource> }>): ReadonlyMap<string, OtherConfiguration> | undefined => {
  const services = new Map(
    sides.flatMap(({ sources }) => Object.entries(sources).flatMap(([name, { configuration }]) => (configuration === undefined ? [] : [[name, configuration] as const]))),
  );
  return services.size === 0 ? undefined : services;
};

/** `catalog and orders were read under another configuration than the one here`. */
export const underAnotherSaid = (services: ReadonlyMap<string, OtherConfiguration>, than = 'the one here'): string => {
  const [another, unknown] = (['another', 'unknown'] as const).map((kind) => [...services].flatMap(([name, each]) => (each === kind ? [name] : []))) as [string[], string[]];
  const was = (names: readonly string[]): string => (names.length === 1 ? 'was' : 'were');
  return [
    ...(another.length === 0 ? [] : [`${listed(another)} ${was(another)} read under another configuration than ${than}`]),
    ...(unknown.length === 0 ? [] : [`nothing says under which configuration ${listed(unknown)} ${was(unknown)} read`]),
  ].join(', and ');
};

/** How the team's graph comes to be of this configuration; what takes it from there is the reader's to add. */
export const TEAM_CONFIGURES = "flowatlas build and flowatlas publish with this configuration where the team's graph is built, then flowatlas pull here";

/**
 * For a change that edits the configuration, which the team's graph cannot have been read under yet. A service that is
 * not checked out comes from that graph in a comparison of refs as well, so it is asked for first.
 */
export const pulledConfigures = (absent: readonly string[]): string =>
  `${absent.length === 0 ? '' : `check out ${listed(absent)}, then `}flowatlas diff <base-ref>, which reads both sides here with this configuration; or, where the team's configuration is to be this one, ${TEAM_CONFIGURES}`;

/** In a comparison of refs, where only what is not checked out comes from the team's graph. */
export const refConfigures = (absent: readonly string[]): string => `check out ${listed(absent)}, then ask again; or ${TEAM_CONFIGURES}`;

/** The one line every answer says it in: the services, and how to compare without the difference. */
export const otherConfigurationWarning = (services: ReadonlyMap<string, OtherConfiguration>, again: string): DiffWarning => ({
  reason: 'base-of-another-configuration',
  service: null,
  message:
    `in the base, ${underAnotherSaid(services)}, so what differs may be what each configuration has read and not the code, ` +
    `and what the base alone has is not compared rather than fixed; to compare without that: ${again}`,
  hint: '',
});
