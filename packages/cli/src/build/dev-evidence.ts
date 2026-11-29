import { readResolvedPackageJson, type FlowatlasConfig, type ServiceConfig } from '@flowatlas/core';
import { brokerAdapters, devEvidenceOf } from '@flowatlas/adapters-broker';

/** A transport a service has, or has not, only through a package declared for its build (R205). */
export interface DevOnlyTransport {
  service: string;
  adapter: string;
  /** The packages, only in `devDependencies`, that switch it on. */
  packages: readonly string[];
  /** The source file that imports one of them, which is why it is read; absent when none does and it is not. */
  importer?: string;
}

/**
 * The transports each service has only through `devDependencies` (R205), said
 * the way arm's length is said (R123): detection decides, and the build names
 * where the decision came from. A bundled worker declares its broker client
 * for the build, and is read because its source imports it; a client only a
 * test or a tool's configuration imports is not read, and that is said too,
 * never left silent. Nothing is said where the configuration chooses the
 * transports itself (`adapters.force.broker`, or `adapters.auto: false`).
 */
export const devOnlyTransportsOf = (
  config: FlowatlasConfig,
  repoDirOf: (service: ServiceConfig) => string,
  services: readonly ServiceConfig[],
): DevOnlyTransport[] => {
  if (!config.adapters.auto || config.adapters.force.broker !== undefined) return [];
  return services.flatMap((service) => {
    const repoDir = repoDirOf(service);
    const pkg = readResolvedPackageJson(repoDir);
    if (pkg === undefined) return [];
    return brokerAdapters.flatMap((spec) => {
      const evidence = devEvidenceOf(spec, pkg, config, repoDir);
      if (evidence === undefined) return [];
      return [
        {
          service: service.name,
          adapter: spec.name,
          packages: evidence.packages,
          ...(evidence.importer === undefined ? {} : { importer: evidence.importer }),
        },
      ];
    });
  });
};

/** One line per transport, for the build's summary. */
export const devOnlyTransportLine = (found: DevOnlyTransport): string =>
  found.importer === undefined
    ? `${found.service} not read with ${found.adapter}: ${found.packages.join(', ')} only in devDependencies, and none of its source files imports it (tests and tool configuration aside)`
    : `${found.service} read with ${found.adapter} from devDependencies: ${found.packages.join(', ')}, imported by ${found.importer}`;
