import { quotedWithoutValues, quoteOfCallee } from '@flowatlas/core';
import { Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { siteNamed } from './places.js';

describe('the call a row names, among those on its line', () => {
  const source = new Project({ useInMemoryFileSystem: true }).createSourceFile('a.ts', "open('a').publish(x); open('b').publish(x); this.bus.emit(x);\n");
  const calls = source.getDescendantsOfKind(SyntaxKind.CallExpression);

  it.each(["open('a').publish", "open('b').publish", 'this.bus.emit'])('is that one, whether the values are in what the row quotes or their mark is: %s', (callee) => {
    for (const quoted of [callee, quotedWithoutValues(callee)]) expect(siteNamed(calls, `Orders.place -> ${quoted}`)?.getText()).toBe(`${callee}(x)`);
  });

  it('is that one where the row writes the member otherwise than the code does', () => {
    const queries = new Project({ useInMemoryFileSystem: true }).createSourceFile('b.ts', "db.collection('a')?.find(x); db.collection('b')?.find(x);\n").getDescendantsOfKind(SyntaxKind.CallExpression);
    const [, , second] = queries;
    expect(second?.getText()).toBe("db.collection('b')?.find(x)");
    expect(siteNamed(queries, `Orders.all -> ${quoteOfCallee(second!.getExpression())}`)).toBe(second);
  });

  it('is the first where none is named', () => {
    expect(siteNamed(calls, `Orders.place -> ${quotedWithoutValues("open('c').publish")}`)).toBe(calls[0]);
    expect(siteNamed(calls, undefined)).toBe(calls[0]);
  });
});
