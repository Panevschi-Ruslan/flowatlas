import type { ContractReport } from '@flowatlas/contracts';
import { describe, expect, it } from 'vitest';
import { renderContractsText } from './contracts.js';

/** A report in which nothing is wrong, of crossings that had these rules applied. */
const reportOf = (applied: string[][]): ContractReport =>
  ({
    summary: { edges: applied.length, shared: 0, identical: 0, hash_differs: applied.length, unchecked: 0, errors: 0, warnings: 0, infos: 0, ignored: 0 },
    edges: applied.map((rulesApplied, index) => ({
      edge: { from: `call-${index}`, to: `route-${index}`, type: 'hits' },
      direction: 'request',
      sender: { service: 'web' },
      receiver: { service: 'desk' },
      findings: [],
      rulesApplied,
    })),
    findings: [],
    ignored: [],
    unchecked: [],
  }) as unknown as ContractReport;

const lines = (applied: string[][]): string[] => renderContractsText(reportOf(applied), { file: 'contracts.json' }).split('\n');

describe('a crossing that was compared in part (R239)', () => {
  it('is one line, however many places are open', () => {
    const said = lines([['open-shape:.', 'open-shape:item', 'any-unknown-skip:name']]).filter((line) => line.includes('route-0'));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/web → desk +request +route-0 +\(whole type\), item$/);
  });

  it('says why', () => {
    expect(lines([['presence-unread:count']]).join('\n')).toContain('that could not be compared');
  });

  it('is said of a type parameter nothing was put in for', () => {
    expect(lines([['type-parameter-skip:item']]).filter((line) => line.includes('route-0'))[0]).toMatch(/route-0 +item$/);
  });

  it.each([
    ['a type that was read only so far', 'unreadable-type'],
    ['a type of a package that was not read', 'type-missing'],
  ])('is said of %s, of two ends that are identical too', (_name, rule) => {
    const same = reportOf([[`${rule}:item`]]);
    const said = renderContractsText({ ...same, summary: { ...same.summary, identical: 1, hash_differs: 0 } }).split('\n');
    expect(said.filter((line) => line.includes('route-0'))[0]).toMatch(/route-0 +item$/);
    expect(said.join('\n')).toContain('a type there was not read, or only so far down:');
  });

  it('says of a type two services read in two states what to do, on a line of its own (R262)', () => {
    const TO_DO = '  desk and web read a type at (whole type), due in two states of its file: build desk and web again, from one commit, to compare it';
    const alone = lines([['two-states:.', 'two-states:due'], ['two-states:due']]);
    expect(alone.filter((line) => line === TO_DO)).toHaveLength(1);
    expect(alone.join('\n')).not.toContain('may have more fields than were read');
    const both = lines([['two-states:.', 'two-states:due', 'open-shape:item']]);
    expect(both).toContain(TO_DO);
    expect(both.join('\n')).toContain('may have more fields than were read');
  });

  it('is counted past the tenth', () => {
    const said = lines(Array.from({ length: 13 }, () => ['open-shape:.']));
    expect(said.filter((line) => line.includes('route-'))).toHaveLength(10);
    expect(said.join('\n')).toContain('3 more of these; the whole list is in contracts.json');
  });

  it('is not said of one that was compared whole', () => {
    expect(lines([['date-string:at', 'any-unknown-skip:name']]).join('\n')).not.toContain('compared in part');
  });
});
