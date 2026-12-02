import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { buildClassIndex } from './class-index.js';

describe('buildClassIndex', () => {
  const indexOf = (files: Record<string, string>) => {
    const project = new Project({ useInMemoryFileSystem: true });
    for (const [path, text] of Object.entries(files)) project.createSourceFile(`/repo/${path}`, text);
    return buildClassIndex({ project, repo: 'shop', repoDir: '/repo', roleOf: () => 'class' });
  };

  it('names an unnamed default class `default`, as the expression forms are named (R214)', () => {
    const index = indexOf({
      'src/orders.ts': 'export default class { place(): void {} }',
      'src/carts.ts': 'export default abstract class { abstract open(): void; }',
      'src/named.ts': 'export default class Payments {}',
    });
    expect(index.all().map((each) => [each.file, each.name, each.id]).sort()).toEqual([
      ['src/carts.ts', 'default', 'shop#src/carts.ts:default'],
      ['src/named.ts', 'Payments', 'shop#src/named.ts:Payments'],
      ['src/orders.ts', 'default', 'shop#src/orders.ts:default'],
    ]);
  });
});
