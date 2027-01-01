/**
 * The API documents of two built sides, written in memory and compared
 * (P118): what `spec diff` reports and what `diff --spec` puts in `diff.json`.
 */
import { lookupOf } from '@flowatlas/contracts';
import type { LoadedConfig, ProjectGraph } from '@flowatlas/core';
import { diffSpecs, specOptionsOf, writeSpecs, type SpecDiffReport, type WrittenSpec } from '@flowatlas/linker';
import { coverageOf, usageOf, type UseGraphs } from './api-use.js';
import { behindEnds } from './behind-ends.js';
import { newUseOf } from './new-use.js';
import { notSaidOf, oncePerPlace } from './open-contracts.js';

/** Every document of the services named (all of them by default) on one side. */
export const specsOfGraph = (
  loaded: LoadedConfig,
  graph: ProjectGraph,
  options: { services?: readonly string[]; depth?: number; isCompared?: boolean } = {},
): WrittenSpec[] =>
  writeSpecs(
    lookupOf(graph),
    options.services ?? loaded.config.services.map((service) => service.name),
    specOptionsOf(loaded.config, { ...(options.depth === undefined ? {} : { depth: options.depth }), ...(options.isCompared === true ? { isCompared: true } : {}) }),
  );

/**
 * The change from the base side's documents to the head side's, callers read
 * off the base side. With both sides' graphs open (`use`), each change carries
 * what it does to the code that uses it and the report its coverage (P390).
 *
 * With no depth asked for, every type is followed to its end, and where its
 * reading ends the report says so of what changed behind it (R259).
 * `isEarlier`: an earlier flowatlas read the base side.
 */
export const specBetween = (
  loaded: LoadedConfig,
  base: ProjectGraph,
  head: ProjectGraph,
  options: { services?: readonly string[]; depth?: number; use?: UseGraphs; isEarlier?: boolean } = {},
): SpecDiffReport => {
  const repositories = loaded.config.services.length;
  const isCompared = options.depth === undefined;
  const [was, now] = [specsOfGraph(loaded, base, { ...options, isCompared }), specsOfGraph(loaded, head, { ...options, isCompared })];
  const { ignoreEdges, rules } = loaded.config.contracts;
  const ends = isCompared ? behindEnds(base, head, { ignoreEdges, disableRules: rules.disable }, options.isEarlier) : undefined;
  const report = diffSpecs(was, now, {
    ...(options.depth === undefined ? { isWhole: true } : { depth: options.depth }),
    ...(options.isEarlier === true ? { isEarlier: true } : {}),
    ...(ends === undefined ? {} : { isAgreed: ends.isAgreed }),
    ...(options.use === undefined ? {} : { useOf: usageOf(options.use, repositories), newUseOf: newUseOf(options.use) }),
  });
  const { uncompared: said = [] } = report;
  const uncompared = oncePerPlace([...said, ...notSaidOf(said, ends?.changed(now.flatMap(({ operations }) => operations)) ?? [])]);
  const whole: SpecDiffReport = uncompared.length === 0 ? report : { ...report, uncompared };
  return options.use === undefined ? whole : { ...whole, coverage: coverageOf(whole, repositories) };
};
