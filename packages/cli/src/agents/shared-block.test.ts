import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../index.js';
import { agentsStatus, howToMend, installAgents, removeAgents, type AgentsOptions, type AgentsRun } from '../commands/agents.js';
import { RELEASED as RELEASED_HASHES, releasedShape, sharedState, withGuideBlock, withoutGuideBlock } from './shared-block.js';
import { ownedFile, SHARED_MAX_CHARS, sharedBlock, TARGET_PATH, type AgentTarget } from './template.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-shared-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const GUIDE = {
  services: [
    { name: 'gateway', type: 'nestjs' },
    { name: 'orders', type: 'nestjs' },
    { name: 'web', type: 'angular' },
  ],
  here: ['web'],
};
const BLOCK = sharedBlock(GUIDE);
const THEIRS = '# Team notes\n\nUse pnpm.\n';
const windows = (text: string): string => text.replace(/\r?\n/g, '\r\n');

/**
 * The blocks 0.7.0 and 0.8.1 wrote (0.8.0's are 0.8.1's to the byte). Made
 * once, and never again, since later blocks carry their hash: `sharedBlock` of
 * each tag's `agents/template.ts`, its imports pointed at the same tag's
 * `core/src/agent-guide.ts` and the core tools of its `mcp/src/upfront.ts`,
 * for the services of `GUIDE` above, one block for every form the template
 * had: the tools upfront (all, none, one, some), the server registered beside
 * a CLAUDE.md or not, and the terminal. `no tool upfront` is for a server
 * registered as `my graph`. The suite needs no tag.
 */
const RELEASED = JSON.parse(readFileSync(join(import.meta.dirname, 'released-blocks.json'), 'utf8')) as Record<string, Record<string, string>>;
const released = Object.entries(RELEASED).flatMap(([release, blocks]) => Object.entries(blocks).map(([which, block]) => [release, which, block] as const));

const FILES: Record<string, AgentTarget> = { 'AGENTS.md': 'agents-md', 'CLAUDE.md': 'claude-md', '.github/copilot-instructions.md': 'copilot' };
const files = Object.keys(FILES);

/** One repository, `web`, whose three shared files all hold `text`; what each command says of `file`, and what is then in it. */
let projects = 0;
const repo = (text: string) => {
  const root = join(scratch, `p${++projects}`);
  const web = join(root, 'web');
  mkdirSync(join(web, '.github'), { recursive: true });
  for (const file of files) writeFileSync(join(web, file), text);
  const config = join(root, 'flowatlas.config.json');
  writeFileSync(config, JSON.stringify({ services: GUIDE.services.map((service) => ({ ...service, repo: './web' })) }));
  const bytes = (file: string) => readFileSync(join(web, file));
  const said = (run: AgentsRun, file: string) => run.changes.find((change) => change.file === join(web, file))?.state;
  return {
    config,
    bytes,
    /** Every command, each way: what it says of the file, which it must leave as it is. */
    refused: (file: string) => {
      const before = bytes(file);
      const states = new Set([said(agentsStatus({ config }), file)]);
      for (const force of [false, true])
        for (const dryRun of [true, false]) {
          states.add(said(installAgents({ config, instructions: true, hook: true, shared: true, reviewSkill: true, force, dryRun }), file));
          states.add(said(removeAgents({ config, force, dryRun }), file));
        }
      expect(bytes(file).equals(before), 'the file is as it was').toBe(true);
      return [...states];
    },
    read: (file: string) => readFileSync(join(web, file), 'utf8'),
    has: (file: string) => existsSync(join(web, file)),
    write: (file: string, now: string | Buffer) => {
      mkdirSync(join(web, file, '..'), { recursive: true });
      writeFileSync(join(web, file), now);
    },
    install: (file: string, options: AgentsOptions = {}) => said(installAgents({ config, instructions: true, ...options }), file),
    status: (file: string) => said(agentsStatus({ config }), file),
    remove: (file: string, options: AgentsOptions = {}) => said(removeAgents({ config, ...options }), file),
  };
};

describe.each(files)('the block in a team’s %s (R238)', (file) => {
  /** What the file holds after an install, in the file's own line endings. */
  const installedOver = (text: string) => {
    const at = repo(text);
    expect(at.install(file)).toBe('installed');
    return { at, text: at.read(file) };
  };

  it('is put in and taken out leaving the rest byte for byte, in either line ending', () => {
    for (const theirs of [THEIRS, windows(THEIRS), '# No last line ending', '# Empty lines after\n\n\n', '\n', windows('# One\n\n\n'), '\uFEFF', `\uFEFF${THEIRS}`]) {
      const { at, text } = installedOver(theirs);
      expect(text.startsWith(theirs)).toBe(true);
      expect(at.status(file)).toBe('installed');
      expect(at.install(file)).toBe('unchanged');
      if (theirs.includes('\r\n')) expect(text.replaceAll('\r\n', '')).not.toContain('\n');
      else expect(text).not.toContain('\r');
      expect(at.remove(file)).toBe('removed');
      expect(at.read(file)).toBe(theirs);
    }
  });

  it('is kept where a line was added, taken out or changed in it, and replaced or removed only with --force', () => {
    const { text } = installedOver(THEIRS);
    const edits = [
      text.replace('## flowatlas\n', '## flowatlas\n\nAsk Mara first.\n'),
      text.replace('<!-- flowatlas:agents -->\n', '<!-- flowatlas:agents -->\nAsk Mara first.\n'),
      text.replace('<!-- /flowatlas:agents -->', 'Ask Mara first.\n<!-- /flowatlas:agents -->'),
      text.replace('## flowatlas\n', ''),
      text.replace('Ask it, not a search here', 'Ask it').replace('Ask its server', 'Ask'),
    ];
    for (const edited of [...edits, ...edits.map(windows)]) {
      const at = repo(edited);
      expect(edited === text || edited === windows(text)).toBe(false);
      expect(at.status(file)).toBe('edited by hand');
      expect(at.install(file)).toBe('edited by hand');
      expect(at.remove(file)).toBe('kept');
      expect(at.read(file)).toBe(edited);
      expect(at.install(file, { force: true, dryRun: true })).toBe('updated');
      expect(at.read(file)).toBe(edited);
      expect(at.install(file, { force: true })).toBe('updated');
      expect(at.read(file)).toBe(edited.includes('\r\n') ? windows(text) : text);
      at.write(file, edited);
      expect(at.remove(file, { force: true })).toBe('removed');
      expect(at.read(file)).toBe(edited.includes('\r\n') ? windows(THEIRS) : THEIRS);
    }
  });

  it('is the same block after git or an editor turned the file to CRLF, with no second one put in', () => {
    const { text } = installedOver(THEIRS);
    const at = repo(windows(text));
    expect(at.status(file)).toBe('installed');
    expect(at.install(file)).toBe('unchanged');
    expect(at.read(file)).toBe(windows(text));
    // An older block of ours is brought up to date in the file's line ending.
    const old = repo(windows(`${THEIRS}\n${RELEASED['0.8.1']!['terminal']!}\nBelow.\n`));
    expect(old.install(file)).toBe('updated');
    expect(old.read(file)).toBe(windows(text.replace(/\n$/, '\nBelow.\n')));
  });

  it('is brought up to date where a release wrote it and nobody touched it, and kept where somebody did', () => {
    for (const [release, which, block] of released) {
      const name = `${release}, ${which}`;
      const around = (inner: string) => `${THEIRS}\n${inner}\nBelow.\n`;
      const at = repo(around(block));
      expect(at.status(file), name).toBe('out of date');
      expect(at.install(file), name).toBe('updated');
      expect(at.read(file).startsWith(`${THEIRS}\n<!-- flowatlas:agents -->\n<!-- hash=`), name).toBe(true);
      expect(at.read(file).endsWith('<!-- /flowatlas:agents -->\nBelow.\n'), name).toBe(true);
      at.write(file, around(block));
      expect(at.remove(file), name).toBe('removed');
      expect(at.read(file), name).toBe(`${THEIRS}Below.\n`);
      const edited = around(block.replace('\n<!-- /', '\nAsk Mara first.\n<!-- /'));
      at.write(file, edited);
      expect([at.status(file), at.install(file), at.remove(file)], name).toEqual(['edited by hand', 'edited by hand', 'kept']);
      expect(at.read(file), name).toBe(edited);
    }
  });

  it('is reported and left alone where there are two, or a marker without its pair, --force or not', () => {
    const { text } = installedOver(THEIRS);
    const broken: Array<[string, string]> = [
      ['two blocks', `${text}\n${BLOCK}\n`],
      ['two blocks', `${windows(text)}\n${RELEASED['0.8.1']!['plain']!}\n`],
      ['broken block', text.replace('<!-- /flowatlas:agents -->\n', '')],
      ['broken block', text.replace('<!-- flowatlas:agents -->\n', '')],
      ['broken block', `${text}\n<!-- flowatlas:agents -->\n`],
      ['broken block', '<!-- /flowatlas:agents -->\n<!-- flowatlas:agents -->\n'],
      // A marker that is there and not alone on its line, or not read as one (R238, after QA).
      ['broken block', text.replace(/^(?=.)/gm, '> ')],
      ['broken block', windows(text.replace(/^(?=.)/gm, '> '))],
      ['broken block', text.replace('<!-- flowatlas:agents -->', '- <!-- flowatlas:agents -->')],
      ['broken block', text.replace('<!-- flowatlas:agents -->', '<!-- flowatlas:agents --> ours')],
      ['broken block', text.replace('<!-- /flowatlas:agents -->', 'Ours. <!-- /flowatlas:agents -->')],
      ['broken block', `${THEIRS}\nThe line \`<!-- flowatlas:agents -->\` starts what flowatlas writes.\n`],
      ['broken block', `${THEIRS}\nFrom \`<!-- flowatlas:agents -->\` to \`<!-- /flowatlas:agents -->\`.\n`],
      ['broken block', `The line \`<!-- flowatlas:agents -->\` starts it.\n${text}`],
      ['broken block', `${THEIRS}\n\`\`\`md\n${BLOCK}\n\`\`\`\n`],
      ['broken block', windows(`${THEIRS}\n~~~~\n\`\`\`\n${BLOCK}\n\`\`\`\n~~~~\n`)],
      ['two blocks', `${THEIRS}\n\`\`\`md\n${BLOCK}\n\`\`\`\n\n${BLOCK}\n`],
    ];
    for (const [state, held] of broken) {
      const at = repo(held);
      expect(at.refused(file), held).toEqual([state]);
      expect(howToMend(state as 'two blocks')).toContain('<!-- /flowatlas:agents -->');
      // Markers deleted alone would leave the old guide's text beside a new block.
      expect(howToMend('broken block')).toContain('or delete the whole block, markers included, and run this again');
    }
  });

  it('is found where a code block is before it, closed or never, and beside code in a line', () => {
    for (const theirs of ['```sh\npnpm test\n```\n', '```sh\npnpm test\n', '```x``` is code\n', `${THEIRS}~~~\n`]) {
      const { at } = installedOver(theirs);
      expect(at.status(file), theirs).toBe('installed');
      expect(at.remove(file), theirs).toBe('removed');
      expect(at.read(file), theirs).toBe(theirs);
    }
  });

  it('is brought up to date as far in as it stands where all of it is indented, and is edited where only some is', () => {
    const { text } = installedOver(THEIRS);
    const now = text.slice(text.indexOf('<!-- flow'), -1);
    const indented = (block: string, by: string) => block.replace(/^(?=.)/gm, by);
    for (const by of ['  ', '\t'])
      for (const as of [(held: string) => held, windows]) {
        const around = (inner: string) => as(`- A list\n\n${inner}\nBelow.\n`);
        const at = repo(around(indented(now, by)));
        expect([at.status(file), at.install(file)]).toEqual(['installed', 'unchanged']);
        at.write(file, around(indented(RELEASED['0.8.1']!['terminal']!, by)));
        expect([at.status(file), at.install(file, { dryRun: true }), at.install(file)]).toEqual(['out of date', 'updated', 'updated']);
        expect(at.read(file)).toBe(around(indented(now, by)));
        expect([at.remove(file, { dryRun: true }), at.remove(file)]).toEqual(['removed', 'removed']);
        expect(at.read(file)).toBe(as('- A list\nBelow.\n'));
        // The markers alone, and one line less far in than the rest.
        for (const uneven of [now.replace(/^(?=<!-- .?flowatlas)/gm, by), indented(now, by).replace(`${by}## `, '## ')]) {
          at.write(file, around(uneven));
          expect([at.status(file), at.install(file), at.remove(file)]).toEqual(['edited by hand', 'edited by hand', 'kept']);
          expect(at.read(file)).toBe(around(uneven));
          expect(at.install(file, { force: true })).toBe('updated');
          expect(at.read(file)).toBe(around(indented(now, by)));
        }
      }
  });

  it('is found right after a byte order mark, which stays', () => {
    const { text } = installedOver('');
    const at = repo(`\uFEFF${text}`);
    expect([at.status(file), at.install(file)]).toEqual(['installed', 'unchanged']);
    at.write(file, `\uFEFF${RELEASED['0.7.0']!['plain']!}\n`);
    expect([at.status(file), at.install(file)]).toEqual(['out of date', 'updated']);
    expect(at.read(file)).toBe(`\uFEFF${text}`);
    at.write(file, `\uFEFF${text.replace('## flowatlas\n', '')}`);
    expect([at.status(file), at.install(file), at.remove(file)]).toEqual(['edited by hand', 'edited by hand', 'kept']);
    expect(at.install(file, { force: true })).toBe('updated');
    expect(at.remove(file)).toBe('removed');
    expect(at.read(file)).toBe('\uFEFF');
  });
});

/** A text's bytes in the encodings a file that is not UTF-8 is most often in. */
const ENCODED: Record<string, (text: string) => Buffer> = {
  'Latin-1': (text) => Buffer.from(`${text}\u00e9\n`, 'latin1'),
  'UTF-16 with its mark': (text) => Buffer.from(`\uFEFF${text}`, 'utf16le'),
  // Letters of ASCII alone are UTF-8 with zeros between them.
  'UTF-16 without': (text) => Buffer.from(text, 'utf16le'),
};

describe.each(Object.entries(ENCODED))('a file in %s (R238)', (_, encode) => {
  it.each(files)('is reported and never written: a team’s %s, with a block in it or none', (file) => {
    for (const text of [THEIRS, withGuideBlock(THEIRS, BLOCK)]) {
      const at = repo(THEIRS);
      at.write(file, encode(text));
      expect(at.refused(file)).toEqual(['not UTF-8']);
    }
  });

  it.each(['claude-skill', 'cursor-rule', 'claude-review-skill'] as const)('is reported and never written: the %s flowatlas owns', (target) => {
    for (const text of ['# Ours\n', ownedFile(target, GUIDE)]) {
      const at = repo(THEIRS);
      at.write(TARGET_PATH[target], encode(text));
      expect(at.refused(TARGET_PATH[target])).toEqual(['not UTF-8']);
    }
  });

  it('is reported and never written: the settings the hooks go into, committed or not', () => {
    const at = repo(THEIRS);
    at.write('.claude/settings.json', encode('{"model":"x"}'));
    expect(at.refused('.claude/settings.json')).toEqual(['not UTF-8']);
    at.write('.claude/settings.local.json', encode('{"model":"x"}'));
    const before = at.bytes('.claude/settings.local.json');
    for (const force of [false, true]) expect(at.install('.claude/settings.local.json', { hook: true, force })).toBe('not UTF-8');
    expect(at.remove('.claude/settings.local.json')).toBe('not UTF-8');
    expect(at.bytes('.claude/settings.local.json').equals(before)).toBe(true);
  });
});

it('says beside a file it does not write how to put it right (R238)', async () => {
  const at = repo(`${THEIRS}\nSee \`<!-- flowatlas:agents -->\`.\n`);
  at.write('CLAUDE.md', ENCODED['Latin-1']!(THEIRS));
  const said: string[] = [];
  const out = vi.spyOn(process.stdout, 'write').mockImplementation((text) => said.push(String(text)) > 0);
  try {
    await createProgram().parseAsync(['node', 'flowatlas', 'agents', 'install', '--instructions', '--dry-run', '--config', at.config]);
  } finally {
    out.mockRestore();
  }
  const lines = said.join('').split('\n');
  expect(lines.find((line) => line.includes('AGENTS.md'))).toMatch(/^broken block: .*; not changed: .* must stand once each, .* and run this again$/);
  expect(lines.find((line) => line.includes('CLAUDE.md'))).toMatch(/^not UTF-8: .*; not changed: save it as UTF-8 and run this again$/);
  expect(lines.some((line) => line.startsWith('would be installed: '))).toBe(true);
});

describe('the block itself (R238)', () => {
  it('has a hash for every released form and no other, each the hash of a stored block', () => {
    const hashes = released.map(([, , block]) => {
      const shape = releasedShape(block.split('\n').slice(1, -1).join('\n') + '\n');
      return createHash('sha256').update(shape ?? '').digest('hex').slice(0, 12);
    });
    expect([...new Set(hashes)].sort()).toEqual([...RELEASED_HASHES].sort());
  });

  it('stays within its limit with its mark, whatever the guide says', () => {
    for (const via of ['mcp', 'terminal'] as const)
      for (const alwaysLoad of [true, false])
        for (const target of Object.values(FILES)) expect(sharedBlock({ ...GUIDE, via, alwaysLoad, registered: true }, target).length).toBeLessThanOrEqual(SHARED_MAX_CHARS);
  });

  it('takes for a release’s only what that release could have written', () => {
    const plain = RELEASED['0.8.1']!['plain']!;
    expect(sharedState(plain)).toBe('ours');
    // Another project's names are a release's too; a count, or a repository, that is not the names' is not.
    expect(sharedState(plain.replaceAll('gateway', 'a.b-c'))).toBe('ours');
    expect(sharedState(plain.replace('one of 3', 'one of 4'))).toBe('edited');
    expect(sharedState(plain.replace('(web)', '(shop)'))).toBe('edited');
    expect(sharedState(plain.replace('orders, web)', 'orders, web, and Mara)'))).toBe('edited');
    const deferred = RELEASED['0.8.1']!['no tool upfront']!;
    expect(sharedState(deferred.replaceAll('mcp__my_graph__', 'mcp__flowatlas__'))).toBe('ours');
    expect(sharedState(deferred.replace('mcp__my_graph__impact', 'mcp__other__impact'))).toBe('edited');
    const one = RELEASED['0.7.0']!['one tool upfront']!;
    expect(sharedState(one.replace('In Claude Code impact', 'In Claude Code notes'))).toBe('edited');
    // A tool whose name is a word of the block's questions too.
    expect(sharedState(one.replace('In Claude Code impact', 'In Claude Code dead'))).toBe('ours');
  });

  it('is taken out of the middle of a file without joining the lines around it', () => {
    expect(withoutGuideBlock(`Above.\n${BLOCK}\nBelow.\n`)).toBe('Above.\nBelow.\n');
    expect(withoutGuideBlock(`${BLOCK}\nBelow.\n`)).toBe('Below.\n');
    expect(withoutGuideBlock(`${BLOCK}`)).toBeUndefined();
  });
});

/** 0.8.1's own functions, as its tag has them: what an older flowatlas does to a block this one wrote. */
const OLD_BLOCK = /\n?<!-- flowatlas:agents -->\n[\s\S]*?<!-- \/flowatlas:agents -->\n?/;
const oldWithGuideBlock = (existing: string | undefined, block: string): string => {
  if (existing === undefined || existing.trim() === '') return `${block}\n`;
  if (OLD_BLOCK.test(existing)) return existing.replace(OLD_BLOCK, (found) => `${found.startsWith('\n') ? '\n' : ''}${block}\n`);
  return `${existing.replace(/\n*$/, '\n')}\n${block}\n`;
};
const oldWithoutGuideBlock = (existing: string): string | undefined => {
  const left = existing.replace(/\n\n<!-- flowatlas:agents -->\n[\s\S]*?<!-- \/flowatlas:agents -->\n?/, '\n').replace(OLD_BLOCK, '');
  return left.trim() === '' ? undefined : left;
};

describe('0.8.1 meeting a block this version wrote (R238)', () => {
  const old = RELEASED['0.8.1']!['plain']!;
  const blocksIn = (text: string): number => text.split('<!-- flowatlas:agents -->').length - 1;

  it('puts its own in its place, one block, the team’s text as it was; and this version takes that back', () => {
    const ours = `${withGuideBlock(THEIRS, BLOCK)}Below.\n`;
    const theirs = oldWithGuideBlock(ours, old);
    expect(theirs).toBe(`${THEIRS}\n${old}\nBelow.\n`);
    expect(sharedState(theirs)).toBe('ours');
    expect(withGuideBlock(theirs, BLOCK)).toBe(ours);
    expect(oldWithoutGuideBlock(ours)).toBe(`${THEIRS}Below.\n`);
  });

  it('does not find any block in a CRLF file and adds a second, losing nothing, which this version then reports', () => {
    const ours = withGuideBlock(windows(THEIRS), BLOCK);
    const theirs = oldWithGuideBlock(ours, old);
    expect(theirs.startsWith(ours)).toBe(true);
    expect(blocksIn(theirs)).toBe(2);
    expect(sharedState(theirs)).toBe('two blocks');
  });
});
