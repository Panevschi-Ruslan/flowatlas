import type { ContractFinding } from '@flowatlas/contracts';
import { describe, expect, it } from 'vitest';
import { checkFindings } from './check.js';
import { contractFindings } from './contracts.js';
import { diffFindings } from './diff.js';
import { doctorFindings } from './doctor.js';
import { FINGERPRINT_VERSION, GITHUB_FINGERPRINT } from './fingerprints.js';
import { ruleFindings } from './rules.js';
import { contractError, emptyDoctor, LOOKUP, PATHS, violation } from './test-inputs.js';
import type { SarifFinding } from './types.js';
import { toSarif } from './write.js';

const fingerprints = (findings: readonly SarifFinding[]): Array<Record<string, string>> =>
  toSarif({ command: 'doctor', version: '0.0.0', findings, paths: PATHS }).runs[0]?.results.map((result) => result.partialFingerprints) ?? [];

const doctorWith = (line: number, symbol = 'this.http.post(url)') => {
  const report = emptyDoctor();
  report.unresolved.byReason = [
    {
      reason: 'dynamic-http-url',
      level: 'action',
      kind: 'gap',
      count: 1,
      sites: 1,
      known: true,
      excluded: false,
      hint: 'Annotate the call.',
      rows: [{ service: 'shop', file: 'src/cart.client.ts', line, symbol, level: 'action', sites: 1, message: 'built at run time', hint: 'Annotate the call.' }],
    },
  ];
  return doctorFindings(report);
};

describe('fingerprints (P115, D2)', () => {
  it('carry the flowatlas key under its own version and the one code scanning matches on', () => {
    const [print] = fingerprints(doctorWith(14));
    expect(Object.keys(print ?? {}).sort()).toEqual([FINGERPRINT_VERSION, GITHUB_FINGERPRINT].sort());
    expect(print?.[GITHUB_FINGERPRINT]).toBe(`${print?.[FINGERPRINT_VERSION]?.slice(0, 16)}:1`);
  });

  it('stay the same when a row moves down a line, and change when it is about something else', () => {
    expect(fingerprints(doctorWith(15))).toEqual(fingerprints(doctorWith(14)));
    expect(fingerprints(doctorWith(14, 'this.http.put(url)'))).not.toEqual(fingerprints(doctorWith(14)));
  });

  it('say nothing of a value a row leaves out, whatever the finding is, while the baseline still tells two apart (R264)', () => {
    const logWith = (mark: string) => {
      const call = `this.http.post(urlFor('…')) …#${mark}`;
      const report = emptyDoctor();
      report.desync.rows = [{ service: 'shop', file: 'src/cart.client.ts', line: 14, call, method: null, path: null, targetService: null, baseUrlEnv: null, reason: 'unknown-route', message: `${call} lands nowhere`, hint: '' }];
      report.baseline = { ...report.baseline, status: 'grew', newKeys: [`shop|src/cart.client.ts|this.http.post(urlFor('…')) …#3f|unknown-route`] };
      const findings = [...doctorFindings(report), ...ruleFindings({ violations: [violation({ key: `rule|${call}`, message: call })] })];
      return toSarif({ command: 'doctor', version: '0.0.0', findings, paths: PATHS }).runs[0]?.results ?? [];
    };
    const [known, changed] = [logWith('7a'), logWith('3f')];
    expect(JSON.stringify(known)).not.toMatch(/…#/);
    expect(known.map((result) => [result.message, result.partialFingerprints])).toEqual(changed.map((result) => [result.message, result.partialFingerprints]));
    const stateOf = (results: typeof known) => results.find(({ ruleId }) => ruleId.includes('unknown-route'))?.baselineState;
    expect([stateOf(known), stateOf(changed)]).toEqual(['unchanged', 'new']);
  });

  it('stay the same when a contract finding\'s sender moves, and change with the field', () => {
    const moved = { node: (id: string) => {
      const node = LOOKUP.node(id);
      return node === undefined ? undefined : { ...node, line: (node.line ?? 0) + 7 };
    } };
    const here = fingerprints(contractFindings({ findings: [contractError()] }, { lookup: LOOKUP }));
    expect(fingerprints(contractFindings({ findings: [contractError()] }, { lookup: moved }))).toEqual(here);
    expect(fingerprints(contractFindings({ findings: [contractError({ field: 'qty' })] }, { lookup: LOOKUP }))).not.toEqual(here);
  });

  describe('of a contract finding', () => {
    const FILE = 'src/cart.client.ts';
    const at = (line: number, method = 'add', severity: ContractFinding['severity'] = 'error'): ContractFinding => {
      const edge = { from: `http_out:shop#${FILE}:${line}:5`, to: 'entry:catalog:http:POST:/items', type: 'http_calls' };
      return contractError({ severity, edge, edgeKey: `${edge.from}|${edge.type}|${edge.to}`, sender: { service: 'shop', typeId: 'type:shop#AddItem', symbol: `shop#${FILE}:CartClient.${method}` } });
    };
    const printsOf = (...findings: ContractFinding[]) => fingerprints(contractFindings({ findings }));
    /** Which alert each call has, by its line. */
    const alertsOf = (findings: readonly ContractFinding[], maxResults?: number): Map<string, string> => {
      const { results } = toSarif({ command: 'contracts', version: '0.0.0', findings: contractFindings({ findings }), paths: PATHS, ...(maxResults === undefined ? {} : { maxResults }) }).runs[0] ?? { results: [] };
      return new Map(results.map((result) => [String(result.properties?.['edge']).split(':')[2] ?? '', result.partialFingerprints[GITHUB_FINGERPRINT] ?? '']));
    };

    it('stay the same where a line is added above', () => {
      expect(printsOf(at(17))).toEqual(printsOf(at(14)));
    });

    it('go with the function where it moves past another in its file', () => {
      const before = alertsOf([at(14, 'add'), at(30, 'put')]);
      const after = alertsOf([at(14, 'put'), at(30, 'add')]);
      expect([after.get('30'), after.get('14')]).toEqual([before.get('14'), before.get('30')]);
      expect(before.get('14')?.split(':')[0]).not.toBe(before.get('30')?.split(':')[0]);
    });

    it('are two for two alike in one function, in the order of the file, over a line with more digits too', () => {
      for (const [one, other] of [[14, 20], [98, 99], [99, 100]] as const) {
        const alerts = alertsOf([at(other), at(one)]);
        expect([alerts.get(String(one))?.split(':')[1], alerts.get(String(other))?.split(':')[1]]).toEqual(['1', '2']);
        expect(new Set([...alerts.values()].map((each) => each.split(':')[0])).size).toBe(1);
      }
    });

    it('leave one alert where one of the two is removed', () => {
      const before = [...alertsOf([at(14), at(20)]).values()];
      expect([...alertsOf([at(17)]).values()]).toEqual([before[0]]);
    });

    it('number them the same where one of them gets louder, or is all the log has room for', () => {
      const both = alertsOf([at(14, 'add', 'warning'), at(20, 'add', 'warning')]);
      const louder = [at(14, 'add', 'warning'), at(20, 'add', 'error')];
      expect(alertsOf(louder)).toEqual(new Map([...both].reverse()));
      expect(alertsOf(louder, 1)).toEqual(new Map([['20', both.get('20')]]));
    });

    it('are as free of a line in what a diff and a check write', () => {
      const none = { fixed: [], preexisting: [], ignored: [] };
      const rules = { new: [], fixed: [], preexisting: [], unchecked: [] } as never;
      const inDiff = (line: number) => fingerprints(diffFindings({ contracts: { ...none, new: [at(line)] }, rules }));
      expect(inDiff(17)).toEqual(inDiff(14));
      expect(inDiff(14)).toEqual(printsOf(at(14)));
      const inCheck = (...lines: number[]) => {
        const report = { environment: 'prod', verdict: { reasons: [] }, diff: { contracts: { ...none, new: lines.map((line) => at(line)) }, rules, joins: { lost: [] } } } as never;
        const { results } = toSarif({ command: 'check', version: '0.0.0', findings: checkFindings([{ report }]), paths: PATHS }).runs[0] ?? { results: [] };
        return new Map(results.map((result) => [String(result.properties?.['edge']).split(':')[2], result.partialFingerprints]));
      };
      const [before, after] = [inCheck(9, 10), inCheck(100, 99)];
      expect([after.get('99'), after.get('100')]).toEqual([before.get('9'), before.get('10')]);
      expect(before.get('9')).not.toEqual(before.get('10'));
      expect([...inCheck(14).values()]).not.toEqual(inDiff(14));
    });
  });

  it('stay the same when a rule violation\'s crossing moves, and change with what it reaches', () => {
    const here = fingerprints(ruleFindings({ violations: [violation()] }));
    expect(fingerprints(ruleFindings({ violations: [violation({ at: { service: 'shop', file: 'src/cart.client.ts', line: 40 } })] }))).toEqual(here);
    expect(fingerprints(ruleFindings({ violations: [violation({ key: 'rule|shop-stays-out|x|y' })] }))).not.toEqual(here);
  });

  it('never let two kinds of finding share one', () => {
    const contract = fingerprints(contractFindings({ findings: [contractError()] }))[0];
    const rule = fingerprints(ruleFindings({ violations: [violation()] }))[0];
    expect(contract?.[FINGERPRINT_VERSION]).not.toBe(rule?.[FINGERPRINT_VERSION]);
  });
});
