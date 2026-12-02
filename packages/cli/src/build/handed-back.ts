import type { Unresolved } from '@flowatlas/core';

/**
 * Receivers a service's broker reader read by the package the source names,
 * on values a client handed back with the package not installed (R206), and
 * on receivers whose declaration writes a class of such a package (R210).
 */
export interface HandedBackReceivers {
  service: string;
  /** Each package, with the calls that handed its values back. */
  packages: ReadonlyArray<{ readonly name: string; readonly calls: number; readonly handedBy: readonly string[] }>;
  /** Each package, with the classes and the receivers declared with them (R210). */
  declared?: ReadonlyArray<{ readonly name: string; readonly calls: number; readonly classes: readonly string[]; readonly holders: readonly string[] }>;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []);

/**
 * The services whose rows hold a `receiver-handed-back` or a
 * `receiver-type-stated` note, said by the build once per service the way
 * arm's length is (R123, R205): the reading is made on what the source names,
 * never on what a compiler checked, and a reader of the summary learns that
 * installing the dependencies reads them by their types.
 */
export const handedBackOf = (
  extracted: ReadonlyArray<{ readonly service: { readonly name: string }; readonly graph?: { readonly unresolved: readonly Unresolved[] } }>,
): HandedBackReceivers[] =>
  extracted.flatMap(({ service, graph }) => {
    const rows = graph?.unresolved ?? [];
    const notes = rows.filter((row) => row.reason === 'receiver-handed-back');
    const stated = rows.filter((row) => row.reason === 'receiver-type-stated');
    if (notes.length === 0 && stated.length === 0) return [];
    const packageOf = (row: Unresolved): string => (typeof row.meta?.['package'] === 'string' ? row.meta['package'] : (row.symbol ?? '?'));
    const packages = notes.map((row) => ({ name: packageOf(row), calls: row.sites ?? 1, handedBy: strings(row.meta?.['handedBy']) }));
    const declared = stated.map((row) => ({ name: packageOf(row), calls: row.sites ?? 1, classes: strings(row.meta?.['classes']), holders: strings(row.meta?.['holders']) }));
    return [{ service: service.name, packages, ...(declared.length === 0 ? {} : { declared }) }];
  });

const calls = (count: number): string => `${count} ${count === 1 ? 'call' : 'calls'}`;

/** The lines for one service, for the build's summary: one per kind of reading it made. */
export const handedBackLines = (found: HandedBackReceivers): string[] => {
  const lines: string[] = [];
  if (found.packages.length > 0) {
    lines.push(
      `${found.service} read receivers a client handed back by the package named in source, as it is not installed: ` +
        found.packages
          .map((each) => `${each.name} (${calls(each.calls)}${each.handedBy.length === 0 ? '' : `, from ${each.handedBy.join(', ')}`})`)
          .join('; '),
    );
  }
  if (found.declared !== undefined && found.declared.length > 0) {
    lines.push(
      `${found.service} read receivers by the class their declaration names, as its package is not installed: ` +
        found.declared
          .map((each) => {
            const classes = each.classes.length === 0 ? '' : `, ${each.classes.join(' or ')}`;
            const holders = each.holders.length === 0 ? '' : ` in ${each.holders.join(', ')}`;
            return `${each.name} (${calls(each.calls)}${classes}${holders})`;
          })
          .join('; '),
    );
  }
  return lines;
};
