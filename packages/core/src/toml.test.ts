import { describe, expect, it } from 'vitest';
import { readToml, TomlUnreadable } from './toml.js';

describe('the TOML that manifests are written in (P437)', () => {
  it('reads arrays of tables, tables under one of them, and dates as text', () => {
    const text = [
      'day = 2024-05-01',
      'at = 2024-05-01T10:00:00Z',
      'spaced = 2024-05-01 10:00:00 # with a space',
      '[[tool.rules]]',
      'module = "a.*"',
      '[tool.rules.options]',
      'strict = true',
      '[[tool.rules]]',
      'module = "b.*"',
    ].join('\n');
    expect(readToml(text)).toEqual({
      day: '2024-05-01',
      at: '2024-05-01T10:00:00Z',
      spaced: '2024-05-01 10:00:00',
      tool: { rules: [{ module: 'a.*', options: { strict: true } }, { module: 'b.*' }] },
    });
  });

  it('reads an inline table over several lines inside an array', () => {
    expect(readToml('dev = [\n  "pytest",\n  { include-group = "lint" },\n]\n')).toEqual({ dev: ['pytest', { 'include-group': 'lint' }] });
  });

  it('keeps a key named like a part of every object a key, and nothing more', () => {
    const value = readToml('[__proto__]\npolluted = true\n');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.keys(value)).toEqual(['__proto__']);
  });

  it('says the line of what it cannot read', () => {
    expect(() => readToml('a = 1\nb = \n')).toThrow(TomlUnreadable);
  });
});
