/*
 * The action's README against the action (P433): it is the listing's page, and
 * the only one a person who finds the action there reads.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

const ACTION = join(import.meta.dirname, '..');
const readme = readFileSync(join(ACTION, 'README.md'), 'utf8');
const yaml = readFileSync(join(ACTION, 'action.yml'), 'utf8');

/** The keys of a block of action.yml, each with its `default:` where it has one. */
const keysOf = (block) => {
  const lines = yaml.split('\n');
  const from = lines.indexOf(`${block}:`) + 1;
  const length = lines.slice(from).findIndex((line) => /^\S/.test(line));
  const found = new Map();
  let name;
  for (const line of lines.slice(from, from + length)) {
    name = /^ {2}([\w-]+):$/.exec(line)?.[1] ?? name;
    const value = /^ {4}default: (.*)$/.exec(line)?.[1];
    if (name !== undefined && (value !== undefined || !found.has(name))) found.set(name, value?.replace(/^'(.*)'$/, '$1'));
  }
  return found;
};

/** The rows of the table whose first heading this is: the first cell's name, and the other cells. */
const rowsOf = (heading) => {
  const lines = readme.split('\n');
  const from = lines.findIndex((line) => line.startsWith(`| ${heading} |`));
  assert.notEqual(from, -1, `no table of ${heading}`);
  const rows = lines.slice(from + 2);
  return new Map(
    rows.slice(0, rows.findIndex((line) => !line.startsWith('|'))).map((line) => {
      const [name, ...cells] = line.split('|').slice(1, -1).map((cell) => cell.trim());
      return [name.replaceAll('`', ''), cells];
    }),
  );
};

describe("the action's README (P433)", () => {
  it('names every input with its default, and none that is not there', () => {
    const inputs = keysOf('inputs');
    const rows = rowsOf('Input');
    assert.ok(inputs.size > 10, 'action.yml was not read');
    assert.deepEqual([...rows.keys()], [...inputs.keys()]);
    for (const [name, value] of inputs) {
      const said = rows.get(name)[0];
      // An empty default stands for something, which is said in words and never as a value.
      if (value === '') assert.doesNotMatch(said, /^$|`/, name);
      else assert.equal(said, `\`${value}\``, name);
    }
  });

  it('names every output, and none that is not there', () => {
    const outputs = keysOf('outputs');
    assert.ok(outputs.size > 5, 'action.yml was not read');
    assert.deepEqual([...rowsOf('Output').keys()], [...outputs.keys()]);
  });

  it('names what fail-on accepts as the code reads it', () => {
    const code = ['run.mjs', 'lib.mjs'].map((file) => readFileSync(join(ACTION, 'src', file), 'utf8')).join('\n');
    const read = new Set([...code.matchAll(/failOn\.has\('([\w-]+)'\)/g)].map(([, kind]) => kind));
    assert.deepEqual([...rowsOf('Value').keys()].sort(), [...read].sort());
  });

  it('asks for the upload\'s permissions only where an example uploads', () => {
    const examples = [...readme.matchAll(/```yaml\n([^]*?)```/g)].map(([, text]) => text);
    assert.equal(examples.filter((text) => text.includes('sarif: true')).length, 1);
    for (const text of examples) {
      for (const permission of ['security-events: write', 'actions: read']) assert.equal(text.includes(permission), text.includes('sarif: true'), permission);
    }
  });

  it('gives the action only inputs it has in its examples', () => {
    const inputs = keysOf('inputs');
    const uses = readme.split('      - uses: Panevschi-Ruslan/flowatlas-action@').slice(1);
    assert.equal(uses.length, 3);
    for (const example of uses) {
      const step = example.slice(0, example.indexOf('```'));
      const given = [...step.matchAll(/^ {10}([\w-]+):/gm)].map(([, name]) => name);
      assert.ok(given.length > 0);
      for (const name of given) assert.ok(inputs.has(name), name);
    }
  });
});
