/**
 * The submodules below a directory that `init` is pointed at, or looks at (R260).
 *
 * The root of a superproject names its own. A plain folder inside one names
 * nothing, but the `.gitmodules` around it says which repositories are below it,
 * however deep, as exactly as it does for the root.
 */
import { checkoutTopOf, isBelowDir, submodulesOf, type Submodule } from '@flowatlas/core';

/** The repository whose `.gitmodules` speaks for a directory: its own, or the checkout it is a folder of. */
export const repositoryAround = (dir: string): string => (submodulesOf(dir).length > 0 ? dir : (checkoutTopOf(dir) ?? dir));

export const submodulesUnder = (dir: string): Submodule[] => submodulesOf(repositoryAround(dir)).filter((submodule) => isBelowDir(submodule.dir, dir));
