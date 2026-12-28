import { createHash } from 'node:crypto';
import type { FlowatlasConfig } from './config.js';

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

/**
 * Hash of the configuration, over its keys in a fixed order.
 *
 * Another tool rewriting the file with its keys reordered says nothing about
 * the analysis, so it must not force every repository to be read again. One
 * hash for the build's cache and for a comparison (R236), so both say of the
 * same edit that the configuration changed.
 */
export const hashConfig = (config: FlowatlasConfig): string => `sha1:${createHash('sha1').update(canonical(config)).digest('hex')}`;
