import { posix } from 'node:path';

/** A service's file from where its folder is counted; one outside the folder by the way there, and not in and out again (R235). */
export const fileIn = (dir: string, file: string): string => (file.startsWith('../') ? posix.normalize(`${dir}/${file}`) : `${dir}/${file}`);

/** Paths in the commands flowatlas prints (R233): the core prints them too, in the rows a build writes. */
export { oneLine, shellPath } from '@flowatlas/core';
