import {
  devOnlyDependencies,
  sourceImportersOf,
  withoutDevDependencies,
  type FlowatlasConfig,
  type PackageJson,
} from '@flowatlas/core';
import type { BrokerSpec } from './adapters/index.js';

/**
 * A broker client declared only in `devDependencies`, and the file that says
 * the service uses it (R205).
 *
 * A bundled worker keeps its broker client among its development tools, the
 * bundler inlining it, so the section is no reason to leave the transport
 * unread. Nor is the declaration alone a reason to read it: a client a test
 * harness starts, or one a tool's configuration names, is no transport of the
 * service's. So a description that applies only through `devDependencies`
 * applies where the service's own source - tests and configuration aside -
 * imports one of the packages that switch it on, and the file is named.
 */
export interface DevEvidence {
  /** The packages, declared only for the build, that switch the description on. */
  readonly packages: readonly string[];
  /** The first source file of the service importing one of them, relative and POSIX; absent when none does. */
  readonly importer?: string;
}

/**
 * How a description applies through `devDependencies` alone, if it does:
 * `undefined` where it does not apply at all, or applies without them.
 * Without a directory to read, nothing can be said and the manifest answers.
 */
export const devEvidenceOf = (
  spec: Pick<BrokerSpec, 'detect'>,
  pkg: PackageJson,
  config?: FlowatlasConfig,
  repoDir?: string,
): DevEvidence | undefined => {
  if (repoDir === undefined || !spec.detect(pkg, config, repoDir)) return undefined;
  const dev = devOnlyDependencies(pkg);
  if (dev.length === 0 || spec.detect(withoutDevDependencies(pkg, dev), config, repoDir)) return undefined;
  // The ones that switch it on each alone; where only several together do,
  // the manifest's answer stands, as it did.
  const packages = dev.filter((name) => spec.detect({ devDependencies: { [name]: pkg.devDependencies?.[name] ?? '*' } }));
  if (packages.length === 0) return undefined;
  const importers = sourceImportersOf(repoDir, packages);
  const importer = packages.map((name) => importers.get(name)).find((file) => file !== undefined);
  return { packages, ...(importer === undefined ? {} : { importer }) };
};

/**
 * The description, detected as {@link devEvidenceOf} says: one switched on
 * only by a package declared for the build applies where the service's source
 * imports it.
 */
export const withSourceEvidence = (spec: BrokerSpec): BrokerSpec => ({
  ...spec,
  detect: (pkg, config, repoDir) => {
    if (!spec.detect(pkg, config, repoDir)) return false;
    const evidence = devEvidenceOf(spec, pkg, config, repoDir);
    return evidence === undefined || evidence.importer !== undefined;
  },
});
