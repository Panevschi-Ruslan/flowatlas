import { submodulesFoundApart, submoduleStartsBelow, type FileSelection, type FlowatlasConfig, type ServiceConfig, type SourceRootOptions } from '@flowatlas/core';
import { sourceRootOptionsOf } from './extractor.js';

/**
 * How a service's files are chosen, as a build writes it down (P413), and as a
 * comparison with that build asks it again (R254). `roots` where they were asked
 * for already.
 */
export const fileSelectionOf = (
  service: ServiceConfig,
  repoDir: string,
  config: FlowatlasConfig,
  configDir: string | undefined,
  roots: SourceRootOptions = sourceRootOptionsOf(service, repoDir, config, configDir),
): FileSelection => {
  const apart = submodulesFoundApart(repoDir);
  const starts = apart === undefined ? undefined : submoduleStartsBelow(repoDir);
  return {
    ...(roots.tsconfig === undefined ? {} : { tsconfig: roots.tsconfig }),
    ...(roots.deployed === undefined ? {} : { deployed: [...roots.deployed] }),
    ...(roots.fallback === undefined ? {} : { fallback: roots.fallback }),
    ...(roots.companions === undefined ? {} : { companions: [...roots.companions] }),
    ...(roots.excluded === undefined ? {} : { excluded: [...roots.excluded] }),
    ...(apart === undefined ? {} : { apart }),
    ...(starts === undefined ? {} : { starts }),
    ...(roots.extensions === undefined ? {} : { extensions: [...roots.extensions] }),
    ...(roots.skipDirectories === undefined ? {} : { skipDirectories: [...roots.skipDirectories] }),
    ...(roots.testFiles === undefined ? {} : { testFiles: [...roots.testFiles] }),
    ...(service.readTestDirectories === undefined ? {} : { readTestDirectories: [...service.readTestDirectories] }),
  };
};
