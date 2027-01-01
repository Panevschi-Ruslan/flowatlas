/**
 * Every reader quotes code by the functions of `quoted-values.ts` (R264): one
 * that puts the text of a node into a row, an id or a label by itself writes
 * whatever is handed to a call there, which may be a password, into files that
 * are shared.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const PACKAGES = resolve(import.meta.dirname, '../..');

/** Quoted where it is cut, where it is put into a text, and where it is given as what a row or a node says. */
const QUOTES = [
  /\bquotedCode\(/,
  /\.getText\([\w.]*\)(?:\.replace(?:All)?\([^)]*\))*\.slice\(/,
  /\$\{[^}]*\.getText\([\w.]*\)/,
  /\b(?:symbol|message|hint|label|why|written|unread|code|text|named|computed)\??: (?!\(|string)[^,]*\.getText\([\w.]*\)/,
  /\b(?:rows?|unread)\.push\(.*\.text\b/,
];
const BY_CORE = /\b(?:quotedWithoutValues|quotedAround|shortened|shorten)\(/;

/** The places that do it by themselves, by why they may. */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  'the one place': ['core/src/quoted-values.ts: const { masked, left } = readHanded(quotedCode('],
  // Changing it changes the id of a node that is read, or what a rule names it by.
  'what is read is named as it is written': [
    'adapters-entry/src/procedure-routers.ts: const writtenLabel = ',
    'extractor-angular/src/passes/screens.ts: `${guard.kind} ${guard.value.getText()',
    'extractor-nestjs/src/bootstrap.ts: text: argument.getText(),',
    'extractor-nestjs/src/wrapping/collect.ts: text: argument.getText(),',
    'extractor-nestjs/src/wrapping/collect.ts: text: applied.getText(),',
    'extractor-react/src/passes/actions.ts: const source = expression.getText()',
    'extractor-react/src/sfc/navigation.ts: const value = to.getText()',
    'extractor-react/src/sfc/navigation.ts: return node.getHead().getLiteralText()',
    'extractor-react/src/sfc/navigation.ts: : `\\${${piece.getText()',
    'extractor-react/src/util/path-text.ts: const hole = ',
  ],
  'quoted where the row is written': [
    'core/src/di/class-ref.ts: if (symbol === undefined) return',
    'core/src/di/class-ref.ts: if (declaration === undefined) return',
    'extractor-angular/src/routes.ts: : { kind: \'unknown\', text: loader.getText() };',
    'extractor-nestjs/src/bootstrap.ts: if (wrapper === undefined) info.dynamicFilters.push(',
  ],
  'a name, or what stands before a value': [
    'adapters-entry/src/batch-answer.ts: return initializer === undefined ? `the value of ${value.getText()}`',
    'core/src/answer-reads.ts: unread(at, `handed back from ${name.getText()}',
    'core/src/answer-reads.ts: if (found.length > CALLERS) unread(at, `handed back from ${name.getText()}',
    "core/src/field-reads.ts: if (whole) addUnread(walk, at, `bound to ${at.getText().split('=')[0]",
    'core/src/static-string.ts: ? `${call.getExpression().getText()}()`',
    'extractor-react/src/passes/children.ts: symbol: `${indexed.name} <${tag.getText()}>`',
    'extractor-react/src/passes/children.ts: message: `<${tag.getText()}> in ',
    'extractor-react/src/script-members.ts: const fn: NamedFunction = { name: `${owner.getText()}.',
    "extractor-react/src/util/list-entries.ts: return { kind: 'unread', why: `${owner.getText()}.${name}(...)",
    'extractor-react/src/util/path-text.ts: if (Node.isIdentifier(key) && named)',
  ],
  'quoted where it is made': ["adapters-entry/src/framework-conventions.ts: if ('why' in placed) rows.push(unreadRow(layer, placed.text"],
  'compared or read, and written nowhere': [
    'core/src/declaration-shapes.ts: .map((each) => (exportsSome || isImporting(each)',
    "core/src/patterns/parse.ts: return { kind: 'spread', text: property.getText(source)",
    "core/src/patterns/parse.ts: if (spread !== undefined) return { kind: 'spread'",
    "core/src/patterns/parse.ts: ts.isSpreadElement(arg) ? { kind: 'spread'",
    'adapters-broker/src/address.ts: ...(written === undefined ? {} : { written: written.getText() })',
    'adapters-broker/src/address.ts: written: expression.getText(),',
    'adapters-broker/src/brokers-pass.ts: ? [{ resolution: listed, written: nameArgument!.getText() }]',
    'adapters-broker/src/nest-transports.ts: return `t:${at.getText()}`;',
    'core/src/presence-guards.ts: if (typeOfValue(asked, paths))',
    'graphql/src/calls.ts: const text = Node.isStringLiteral(query)',
    'graphql/src/documents.ts: const raw = template.getText()',
  ],
  'printed for whoever has the code, on asking': ['cli/src/patterns/explain.ts: return { code: site.getText()'],
};

// Not seen: a text that is put into a variable first and quoted on another line.
const isAsked =(line: string): boolean => {
  const code = line.trim();
  return !/^(?:\*|\/\/|\/\*|import\b)/.test(code) && !BY_CORE.test(code) && QUOTES.some((each) => each.test(code));
};

const placesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((each) => each.isFile() && each.name.endsWith('.ts') && !/\.(?:test|d)\.ts$/.test(each.name))
    .map(({ parentPath, name }) => join(parentPath, name))
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .filter(isAsked)
        .map((line) => `${relative(PACKAGES, file).split(sep).join('/')}: ${line.trim()}`),
    );

describe('code that is quoted', () => {
  it('is quoted by the one place that leaves out what is handed to a call', () => {
    const places = readdirSync(PACKAGES, { withFileTypes: true })
      .filter((each) => each.isDirectory())
      .flatMap(({ name }) => {
        try {
          return placesIn(join(PACKAGES, name, 'src'));
        } catch {
          return [];
        }
      });
    const known = Object.values(ALLOWED).flat();
    expect(places.filter((place) => !known.some((each) => place.startsWith(each)))).toEqual([]);
    // And one that is gone is no longer allowed.
    expect(known.filter((each) => !places.some((place) => place.startsWith(each)))).toEqual([]);
  });

  it.each([
    'symbol: call.getText().slice(0, 80),',
    "const said = node.getText().replace(/\\s+/g, ' ').slice(0, 60);",
    'return { why: `${value.getText()} is not read` };',
    'symbol: argument.getText(),',
    'symbol: quotedCode(call.getText(), 80),',
  ])('is known where it is not: %s', (line) => {
    expect(isAsked(line)).toBe(true);
  });
});
