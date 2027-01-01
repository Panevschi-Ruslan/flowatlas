import { formatTypeRef, parseTypeRef } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { field } from '../test-graph.js';
import { urlString } from './url-string.js';
import { compareField, rulesFor } from './wire-case.js';

describe('an address arrives as text', () => {
  it('says nothing when one side has the URL and the other the string', () => {
    const pair = { sent: field('link', 'URL'), expected: field('link', 'string') };
    expect(compareField(pair)).toEqual([]);
    expect(rulesFor(pair)).toContain('url-string:link');
  });

  it('leaves the arguments of a named type as they were written, by which it is looked up', () => {
    const type = 'type:web#Box<URL>';
    const view = { name: 'link', declaredName: 'link', type: parseTypeRef(type), declared: type, optional: false, dropped: false, opaque: false, meta: {}, rules: [] };
    expect(formatTypeRef(urlString.normalise(view, 'sender').type)).toBe(type);
  });

  it('does not hide one declared as a number', () => {
    expect(compareField({ sent: field('link', 'URL'), expected: field('link', 'number') })).toHaveLength(1);
  });

  it('reports the pair it excuses once the rule is switched off', () => {
    expect(compareField({ sent: field('link', 'URL'), expected: field('link', 'string'), disableRules: ['url-string'] })).toHaveLength(1);
  });
});
