import type { Unresolved } from '@flowatlas/core';

/**
 * Receivers a service's broker reader read by the package the source names,
 * on values a client handed back with the package not installed (R206).
 */
export interface HandedBackReceivers {
  service: string;
  /** Each package, with the calls that handed its values back. */
  packages: ReadonlyArray<{ readonly name: string; readonly calls: number; readonly handedBy: readonly string[] }>;
}

/**
 * The services whose rows hold a `receiver-handed-back` note, said by the build
 * once per service the way arm's length is (R123, R205): the reading is made
 * on the package the source names, never the class, and a reader of the
 * summary learns that installing the dependencies reads them by their types.
 */
export const handedBackOf = (
  extracted: ReadonlyArray<{ readonly service: { readonly name: string }; readonly graph?: { readonly unresolved: readonly Unresolved[] } }>,
): HandedBackReceivers[] =>
  extracted.flatMap(({ service, graph }) => {
    const notes = (graph?.unresolved ?? []).filter((row) => row.reason === 'receiver-handed-back');
    if (notes.length === 0) return [];
    const packages = notes.map((row) => ({
      name: typeof row.meta?.['package'] === 'string' ? row.meta['package'] : (row.symbol ?? '?'),
      calls: row.sites ?? 1,
      handedBy: Array.isArray(row.meta?.['handedBy']) ? (row.meta['handedBy'] as string[]) : [],
    }));
    return [{ service: service.name, packages }];
  });

/** One line per service, for the build's summary. */
export const handedBackLine = (found: HandedBackReceivers): string =>
  `${found.service} read receivers a client handed back by the package named in source, as it is not installed: ` +
  found.packages
    .map((each) => `${each.name} (${each.calls} ${each.calls === 1 ? 'call' : 'calls'}${each.handedBy.length === 0 ? '' : `, from ${each.handedBy.join(', ')}`})`)
    .join('; ');
