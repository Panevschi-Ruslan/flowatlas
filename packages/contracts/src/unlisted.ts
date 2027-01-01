/**
 * Which findings are about a type nothing in the configuration has read (R256).
 *
 * The types of the repository's own packages used to be a name alone until
 * `sharedPackages` listed the package. A project that never did so has findings
 * it did not have before, all of them true, and is told which those are.
 */
import { formatTypeRef, INDEX_META, parseTypeRef, readingFor, wholeEntry, type TypeEntry, type TypeRefAst } from '@flowatlas/core';
import { writtenWhole } from './check.js';
import { ANY_KEY, segmentsOf } from './field-path.js';
import { recordValueOf } from './stated.js';
import type { ContractFinding, GraphLookup } from './types.js';

export interface UnlistedFindings {
  readonly findings: readonly ContractFinding[];
  /** The packages, sorted. */
  readonly packages: readonly string[];
}

const parsed = (ref: string): TypeRefAst => {
  try {
    return parseTypeRef(ref);
  } catch {
    return { kind: 'primitive', name: ref };
  }
};

/** How many names for a choice may be inside one another. */
const CHOICES = 4;

/** The types that stand at a path of a reference, and on the way to it. */
const typesAlong = (lookup: GraphLookup, service: string, ref: string, path: readonly string[]): TypeEntry[] => {
  const found = new Set<TypeEntry>();
  const shapesOf = (ast: TypeRefAst, depth: number): Array<{ name: string; type: TypeRefAst }> => {
    if (ast.kind === 'array') return shapesOf(ast.element, depth);
    if (ast.kind === 'object') return ast.fields;
    if (depth === 0) return [];
    if (ast.kind === 'union' || ast.kind === 'intersection') return ast.members.flatMap((member) => shapesOf(member, depth - 1));
    const value = recordValueOf(ast);
    if (value !== undefined) return [{ name: ANY_KEY, type: value }];
    if (ast.kind !== 'id') return [];
    const read = readingFor(lookup.type(formatTypeRef(ast)) ?? lookup.type(ast.id), service);
    if (read === undefined) return [];
    found.add(read);
    const { kind, fields = [], members = [], meta } = wholeEntry(read);
    const index = meta?.[INDEX_META];
    return [
      ...fields.map(({ name, type }) => ({ name, type: parsed(type) })),
      ...(kind === 'enum' ? [] : members.flatMap((member) => shapesOf(parsed(member), depth - 1))),
      ...(typeof index === 'string' ? [{ name: ANY_KEY, type: parsed(index) }] : []),
    ];
  };
  let shapes = shapesOf(parsed(ref), CHOICES);
  for (const segment of path) {
    const named = shapes.filter(({ name }) => name === segment);
    shapes = (named.length > 0 ? named : shapes.filter(({ name }) => name === ANY_KEY)).flatMap(({ type }) => shapesOf(type, CHOICES));
  }
  return [...found];
};

const packageOf = (entry: TypeEntry): string | undefined => {
  const from = entry.meta?.['sharedPackage'];
  return typeof from === 'string' ? from : undefined;
};

/** Of some findings, those on a type of a package that is read though `listed` (`sharedPackages`) does not name it. */
export const unlistedFindings = (lookup: GraphLookup, findings: readonly ContractFinding[], listed: readonly string[]): UnlistedFindings => {
  const packages = new Set<string>();
  const on = findings.filter((finding) => {
    const path = segmentsOf(finding.field);
    const from = (['sender', 'receiver'] as const).flatMap((end) => {
      const { service, typeId } = finding[end];
      return typeof typeId === 'string' ? typesAlong(lookup, service, writtenWhole(lookup, finding, end, typeId).ref, path).flatMap((entry) => packageOf(entry) ?? []) : [];
    });
    const unlisted = from.filter((name) => !listed.includes(name));
    for (const name of unlisted) packages.add(name);
    return unlisted.length > 0;
  });
  return { findings: on, packages: [...packages].sort() };
};
