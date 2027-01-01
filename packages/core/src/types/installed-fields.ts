/**
 * The fields a type of the repository's own package has from installed ones (R256).
 *
 * The props of a component extend what an element takes, which is some 260
 * fields of an installed package in each of them. Written out they are nearly all of
 * the graph, and nobody of the repository wrote one of them. So a type with
 * more than so many has its own fields, and says of the rest which package they
 * are of. One with fewer, as of a base class that is installed, has them all.
 */
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { Node as TsNode, Symbol as TsSymbol, Type } from 'ts-morph';
import { ts } from 'ts-morph';
import type { TypeEntry } from '../model/types.js';
import { parseTypeRef, type TypeRef } from './type-ref.js';
import { unreadPartsOf } from './structural-hash.js';

/** Most fields declared in installed packages that are written in one type of a local package `sharedPackages` does not list. */
export const MOST_INSTALLED_FIELDS = 64;

/** Installed fields of one package that are not written. */
export interface InstalledFields {
  readonly package: string;
  readonly names: ReadonlySet<string>;
  /** What the part stands under: another for other fields, so that a change among them is seen. */
  readonly name: string;
}

const LEFT_OUT = /#fields_[0-9a-f]{12}$/;
const WORD =/[\w$]+|\S/g;
const IMPORT_QUALIFIER = /import\("[^"]*"\)\./g;
/** A module as a type, `typeof import("…")`: up to its package it is a path of this machine. */
const MODULE_PATH = /import\("(?:[^"]*\/node_modules\/)?([^"]*)"\)/g;
const TEXTS = new WeakMap<object, string>();

/** The words of a type in no order: the checker gives the members of a union in the order it met them. */
const textOf = (type: Type): string => {
  const known = TEXTS.get(type.compilerType);
  if (known !== undefined) return known;
  const portable = type.getText().replace(IMPORT_QUALIFIER, '').replace(MODULE_PATH, (_, module: string) => (isAbsolute(module) ? 'import' : `import ${module}`));
  const text = (portable.match(WORD) ?? []).sort().join(' ');
  TEXTS.set(type.compilerType, text);
  return text;
};

const partOf = (name: string, fields: readonly TsSymbol[], site: TsNode): InstalledFields => {
  const texts = fields.map((field) => `${field.getName()}${field.hasFlags(ts.SymbolFlags.Optional) ? '?' : ''}:${textOf(field.getTypeAtLocation(field.getDeclarations()[0] ?? site))}`);
  const digest = createHash('sha256').update(texts.sort().join('\n')).digest('hex').slice(0, 12);
  return { package: name, names: new Set(fields.map((field) => field.getName())), name: `fields_${digest}` };
};

/**
 * What is not written of a type for being of installed packages: nothing where
 * that is no more than {@link MOST_INSTALLED_FIELDS}. A field is counted by
 * where it is declared, however the type came to it; one the repository
 * declares as well is its own.
 */
export const installedFieldsOf = (properties: readonly TsSymbol[], site: TsNode, installedOf: (declaration: TsNode) => string | undefined): InstalledFields[] => {
  if (properties.length <= MOST_INSTALLED_FIELDS) return [];
  const found = new Map<string, TsSymbol[]>();
  let count = 0;
  for (const property of properties) {
    const declarations = property.getDeclarations();
    const packages = declarations.map(installedOf);
    const first = packages[0];
    if (first === undefined || packages.includes(undefined)) continue;
    const others = found.get(first);
    if (others === undefined) found.set(first, [property]);
    else others.push(property);
    count += 1;
  }
  if (count <= MOST_INSTALLED_FIELDS) return [];
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, fields]) => partOf(name, fields, site));
};

/** The type a part is, less its arguments. */
const idOf = (part: TypeRef): string | undefined => {
  try {
    const ast = parseTypeRef(part);
    return ast.kind === 'id' ? ast.id : undefined;
  } catch {
    return undefined;
  }
};

/** Of whose package a type has fields that were not read, and which one `sharedPackages` has to list to have them read. */
export const unreadPackagesOf = (entry: TypeEntry | undefined): { packages: string[]; list: string[] } | undefined => {
  const ids = unreadPartsOf(entry).flatMap((part) => idOf(part) ?? []);
  if (entry === undefined || ids.length === 0) return undefined;
  const packages = [...new Set(ids.map((id) => id.slice('type:'.length, id.indexOf('#'))))];
  // Left out for how many they are, which the package of the type itself being listed ends.
  return { packages, list: ids.some((id) => LEFT_OUT.test(id)) ? [entry.declaredIn] : packages };
};
