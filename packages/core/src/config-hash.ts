import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { builtInShapesFor, packageSourcesFor, type FlowatlasConfig, type ServiceConfig } from './config.js';
import { DEFAULT_NOTE_TAGS } from './notes.js';

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

/**
 * Hash of the configuration, over its keys in a fixed order.
 *
 * Another tool rewriting the file with its keys reordered says nothing about
 * the analysis, so it must not force every repository to be read again. One
 * hash for the build's cache and for a comparison (R236), so both say of the
 * same edit that the configuration changed.
 */
export const hashConfig = (config: FlowatlasConfig): string => `sha1:${createHash('sha1').update(canonical(config)).digest('hex')}`;

/** `./shop/`, `shop` and `x/../shop` are one folder, as the path is resolved. */
const folderOf = (repo: string): string => posix.normalize(repo).replace(/(?<=.)\/$/, '');

/** The settings with no default of their own that, empty, say what is said without them. By name: another may mean something by an empty list. */
const EMPTY_IS_NONE = {
  whole: ['shapes', 'patterns'],
  settingFiles: ['overlays', 'chartValues'],
  service: ['aliases', 'apiBaseEnv', 'apiTarget', 'baseUrlAt', 'baseUrlEnv', 'hosts', 'patterns', 'readTestDirectories', 'shapes', 'submodules'],
} as const satisfies { whole: ReadonlyArray<keyof FlowatlasConfig>; settingFiles: ReadonlyArray<keyof FlowatlasConfig['settingFiles']>; service: ReadonlyArray<keyof ServiceConfig> };

const withoutEmpty = <T extends object>(settings: T, names: ReadonlyArray<keyof T>): Partial<T> =>
  Object.fromEntries(Object.entries(settings).filter(([name, value]) => !(names as readonly string[]).includes(name) || Object.keys((value ?? {}) as object).length > 0)) as Partial<T>;

const isDefaultTags = (tags: readonly string[]): boolean => tags.length === DEFAULT_NOTE_TAGS.length && tags.every((tag, at) => tag === DEFAULT_NOTE_TAGS[at]);

/**
 * Hash of what a graph is read and joined under (R261), so that a graph of
 * another configuration is known from one whose configuration differs in
 * nothing a reading asks: where it is written and fetched from, the rules and
 * what a comparison ignores, both asked of the graph there is, and what is
 * said of a service beside its code. Left out by name, so a setting that is new
 * counts until it is known not to. In one form are the folder of a service, and
 * the two settings the schema gives no default since a service's own comes
 * before the whole's: what holds for the service is what counts. A setting
 * written out as what holds without it says nothing either.
 */
export const hashReading = (config: FlowatlasConfig): string => {
  const { output: _output, contracts: _contracts, deployed: _deployed, rules: _rules, rulesSettings: _rulesSettings, mcp: _mcp, remote: _remote, log: _log, dead: _dead, docs, doctor, services, settingFiles, ...asked } = config;
  const { baseline: _baseline, ignoreReasons: _ignored, markers: _markers, ...audited } = doctor;
  const tags = docs?.commentTags;
  return hashConfig({
    ...withoutEmpty(asked, EMPTY_IS_NONE.whole),
    // On unless `false`, and said by nothing where it is not written (R256).
    types: asked.types?.localPackages === true ? { ...asked.types, localPackages: undefined } : asked.types,
    settingFiles: withoutEmpty(settingFiles, EMPTY_IS_NONE.settingFiles),
    commentTags: tags === undefined || isDefaultTags(tags) ? undefined : tags,
    doctor: audited,
    // Asked for a repository outside the services too, by the whole's own.
    builtInShapes: builtInShapesFor(config, undefined),
    packageSources: packageSourcesFor(config, undefined),
    services: services.map(({ tags: _tags, catalog: _catalog, apiDocuments: _documents, ...service }) => ({
      ...withoutEmpty(service, EMPTY_IS_NONE.service),
      repo: folderOf(service.repo),
      builtInShapes: builtInShapesFor(config, service),
      packageSources: packageSourcesFor(config, service),
    })),
  } as unknown as FlowatlasConfig);
};
