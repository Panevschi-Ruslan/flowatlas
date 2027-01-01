import { unlistedFindings, type ContractFinding, type GraphLookup } from '@flowatlas/contracts';

/**
 * The line that says how many findings are on types read with no word of them
 * in the configuration (R256), or nothing. Earlier versions compared none of
 * them, so whoever updates sees where the new ones come from.
 */
export const unlistedLine = (lookup: GraphLookup, findings: readonly ContractFinding[], listed: readonly string[]): string | undefined => {
  const { findings: on, packages } = unlistedFindings(lookup, findings, listed);
  if (on.length === 0) return undefined;
  const names = packages.length <= 3 ? packages.join(', ') : `${packages.slice(0, 3).join(', ')} and ${packages.length - 3} more`;
  return `${on.length} of these ${on.length === 1 ? 'is' : 'are'} on types of ${names}, which sharedPackages does not list: the types of the repository's own packages are read without that now, and "types": { "localPackages": false } leaves them unread.`;
};
