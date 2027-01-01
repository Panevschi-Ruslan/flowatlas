import { ts, type Type } from 'ts-morph';

/** The keys of a record that are texts of one form, and what is under them. */
export interface PatternKey {
  /** The form as it is written, `` `line_${string}` ``. */
  readonly key: string;
  readonly value: Type;
}

/** What ts-morph has of a type and does not hand out: the checker it is of, and what makes a `Type` of one of the compiler's. */
interface Inner {
  readonly compilerType: { readonly checker: ts.TypeChecker };
  readonly _context: { readonly compilerFactory: { getType(type: ts.Type): Type } };
}

const isOfPattern = ({ keyType }: ts.IndexInfo): boolean => (keyType.flags & (ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping)) !== 0;

/**
 * The keys of `` Record<`line_${string}`, Line> `` (R259). ts-morph asks only
 * for what is under every text and every number, and there is no field either:
 * without this such a record reads as an object with nothing in it.
 */
export const patternKeysOf = (type: Type): PatternKey[] => {
  if (!type.isObject() || type.isArray() || type.isTuple()) return [];
  const { compilerType, _context: context } = type as unknown as Inner;
  const { checker } = compilerType;
  return checker
    .getIndexInfosOfType(type.compilerType)
    .filter(isOfPattern)
    .map(({ keyType, type: value }) => ({ key: checker.typeToString(keyType), value: context.compilerFactory.getType(value) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
};

/** What is under every such key, where that is one type. */
export const valueOfPatterns = (keys: readonly PatternKey[]): Type | undefined => {
  const [first, ...others] = keys;
  return others.every(({ value }) => value.compilerType === first?.value.compilerType) ? first?.value : undefined;
};
