/*
 * What each repository is compared with, and what is left alone (R234): the
 * action's two scripts, run as action.yml runs them, over the demo project's
 * services as repositories of their own. github.com is a folder, through git's
 * own `insteadOf`, and the checkout is of one commit, as actions/checkout makes
 * it. Each test has a world of its own, so three run at a time.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { isCommit, isRef } from './bases.mjs';
import { annotation, baseRefOf, canComment, checkoutPlan, markerOf, namingBase, nothingChanged, oldNote, parseRepositories, readJsonOrStop } from './lib.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const SHOP = join(ROOT, 'fixtures', 'multi-repo');
const SERVICES = ['gateway', 'orders', 'billing'];
const FAIL_ON = 'contract-break,rule-break';
const GONE = '4f1c2a9d0b7e6c5a4f3e2d1c0b9a8f7e6d5c4b3a';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-bases-'));
let count = 0;

/**
 * What every git here runs with, the tests' own and the action's: only files,
 * nobody's configuration or passwords. An address of github.com is a folder, so
 * a mistake in a test cannot leave the machine.
 */
const gitConfig = (path, hub) => {
  const local = pathToFileURL(hub).href;
  write(path, `[url "${local}/"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = git@github.com:\n[credential]\n\thelper =\n`);
  return { GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path };
};
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const LOCAL = gitConfig(join(scratch, 'gitconfig'), join(scratch, 'no-hub'));

const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...LOCAL } }).trim();
const commitAll = (dir, message) => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};
/** The shop's configuration, each service where `placeOf` says. */
const configOf = (placeOf) => {
  const { services } = JSON.parse(readFileSync(join(SHOP, 'flowatlas.config.json'), 'utf8'));
  return JSON.stringify({
    services: services.filter(({ name }) => SERVICES.includes(name)).map((service) => ({ ...service, repo: placeOf(service.name) })),
    sharedPackages: ['@fx/contracts'],
  });
};
const copyService = (name, to) => cpSync(join(SHOP, name), to, { recursive: true, filter: (path) => !path.includes('.flowatlas') });
const harmless = (dir) => appendFileSync(join(dir, 'src', 'main.ts'), '\nexport const added = 1;\n');
/** billing asks for one more field, which the gateway does not send. */
const breaking = (dir) => {
  const file = join(dir, 'src', 'invoices', 'invoice.dto.ts');
  const was = readFileSync(file, 'utf8');
  const now = was.replace(/(interface CreateInvoiceDto \{\n)/, '$1  dueOn: string;\n');
  assert.notEqual(now, was);
  writeFileSync(file, now);
};
/** What action.yml hands the run step of the first step's outputs: the variable, and the output it is. */
const HANDED_ON = [...readFileSync(join(ROOT, 'action', 'action.yml'), 'utf8').split('- id: run\n')[1].matchAll(/^ {8}(FLOWATLAS_\w+): \$\{\{ steps\.prepare\.outputs\.([\w-]+) \}\}$/gm)].map(([, name, from]) => [name, from]);
const REPOSITORIES = (home) => SERVICES.filter((name) => name !== home).map((name) => `${name}=acme/${name}`).join('\n');

/** A stand-in for github.com and a runner beside it. */
const makeWorld = () => {
  count += 1;
  const world = join(scratch, `world-${count}`);
  const hub = (repo) => join(world, 'hub', 'acme', `${repo}.git`);
  const work = join(world, 'runner', 'work');
  const beside = (name) => join(world, 'runner', name);

  const makeRepo = (repo, fill) => {
    mkdirSync(hub(repo), { recursive: true });
    fill(hub(repo));
    git(hub(repo), 'init', '-q', '-b', 'main');
    // What github.com allows: any commit it has, asked for by its name.
    git(hub(repo), 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    return commitAll(hub(repo), `${repo} at base`);
  };
  /** The three services, `home` holding the configuration beside its own code. */
  const makeShop = (home) =>
    Object.fromEntries(
      SERVICES.map((name) => [
        name,
        makeRepo(name, (dir) => {
          copyService(name, dir);
          if (name === home) write(join(dir, 'flowatlas.config.json'), configOf((each) => (each === home ? '.' : `../${each}`)));
        }),
      ]),
    );
  const makeProject = () => makeRepo('project', (dir) => write(join(dir, 'flowatlas.config.json'), configOf((name) => `./${name}`)));
  /** What actions/checkout leaves of one ref: that one commit, a branch only for a branch. */
  const checkOut = (repo, ref, to) => {
    mkdirSync(to, { recursive: true });
    git(to, 'init', '-q', '-b', 'none');
    git(to, 'remote', 'add', 'origin', pathToFileURL(hub(repo)).href);
    git(to, 'fetch', '-q', '--no-tags', '--depth=1', 'origin', `+refs/heads/${ref}:refs/remotes/origin/${ref}`);
    git(to, 'checkout', '-q', '-B', ref, `refs/remotes/origin/${ref}`);
    git(to, 'reset', '-q', '--hard');
  };
  /** A pull request's branch, one commit over the base, checked out as for a pull request. */
  const checkOutChange = (repo, change, to = work) => {
    git(hub(repo), 'checkout', '-q', '-b', 'change');
    change(hub(repo));
    const head = commitAll(hub(repo), 'the change');
    changed = head;
    git(hub(repo), 'checkout', '-q', 'main');
    checkOut(repo, 'change', to);
    git(to, 'checkout', '-q', '--detach');
    return head;
  };

  const env = { ...process.env, PATH: `${join(scratch, 'bin')}${delimiter}${process.env.PATH}`, ...gitConfig(join(world, 'gitconfig'), join(world, 'hub')), GITHUB_WORKSPACE: work };
  /** The pull request's last commit, unless a test says another. */
  let changed;
  /** The steps, as action.yml wires them, for a pull request of `repo` from `head` whose base is `sha`. */
  const stepsOf = ({ repo, sha, head = changed, path, event: name = 'pull_request', runSha = '', payload, ...inputs }) => {
    const [output, summary, event] = ['output', 'summary.md', 'event.json'].map((file) => join(world, file));
    for (const file of [output, summary]) writeFileSync(file, '');
    // A fork's: nothing is asked of GitHub's API, and the comment's text is in the summary.
    writeFileSync(event, JSON.stringify(payload ?? { pull_request: { number: 1, base: { sha }, head: { sha: head, repo: { full_name: 'someone/shop' } } } }));
    const given = { config: 'flowatlas.config.json', token: 't', install: 'none', version: 'installed', comment: 'update', 'comment-when': 'always', 'fail-on': FAIL_ON, api: 'true', 'docs-check': 'false', 'max-chars': '60000', ...inputs };
    const all = {
      ...env,
      ...(path === undefined ? {} : { PATH: `${path}${delimiter}${env.PATH}` }),
      GITHUB_EVENT_NAME: name,
      GITHUB_SHA: runSha,
      GITHUB_EVENT_PATH: event,
      GITHUB_OUTPUT: output,
      GITHUB_REPOSITORY: `acme/${repo}`,
      GITHUB_STEP_SUMMARY: summary,
      ...Object.fromEntries(Object.entries(given).map(([name, value]) => [`INPUT_${name.toUpperCase().replaceAll('-', '_')}`, value])),
    };
    const step = (script, extra = {}) =>
      new Promise((done) => {
        const child = spawn(process.execPath, [join(ROOT, 'action', 'src', script)], { cwd: work, env: { ...all, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
        let log = '';
        for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (log += text));
        child.on('close', (status) => done({ status, log }));
      });
    const outputs = () => Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    return { step, outputs, summary };
  };
  /** The first step alone. `comparedIn` is the commit the second would compare a repository with, or null. */
  const prepare = async (inputs) => {
    const { step, outputs } = stepsOf(inputs);
    const { status, log } = await step('prepare.mjs');
    const comparedIn = (dir) => {
      const refs = git(dir, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/flowatlas/base').split('\n').filter((line) => line !== '');
      assert.ok(refs.length <= 1, refs.join());
      return refs.length === 0 ? null : refs[0].split(' ')[1];
    };
    return { status, log, outputs: outputs(), comparedIn };
  };
  const act = async (inputs) => {
    const { step, outputs, summary } = stepsOf(inputs);
    const prepared = await step('prepare.mjs');
    assert.equal(prepared.status, 0, prepared.log);
    const prepareSaid = outputs();
    const run = await step('run.mjs', Object.fromEntries(HANDED_ON.map(([name, from]) => [name, prepareSaid[from] ?? ''])));
    return { exit: run.status, log: `${prepared.log}${run.log}`, outputs: outputs(), comment: readFileSync(summary, 'utf8') };
  };
  return { world, hub, work, beside, makeRepo, makeShop, makeProject, checkOut, checkOutChange, prepare, act };
};

/** The three services as folders of one repository, with the configuration. */
const makeMono = (makeRepo) =>
  makeRepo('mono', (dir) => {
    for (const name of SERVICES) copyService(name, join(dir, 'services', name));
    write(join(dir, 'flowatlas.config.json'), configOf((name) => `./services/${name}`));
  });

/** Everything of a repository that is not the action's to change. */
const stateOf = (dir) => {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => join(item.parentPath, item.name))
    .filter((path) => !path.slice(dir.length).split(/[\\/]/).includes('.git'));
  const inGit = (name) => (existsSync(join(dir, '.git', name)) ? readFileSync(join(dir, '.git', name), 'utf8') : null);
  return {
    files: Object.fromEntries(files.map((path) => [path.slice(dir.length), createHash('sha256').update(readFileSync(path)).digest('hex')])),
    head: git(dir, 'rev-parse', 'HEAD'),
    at: inGit('HEAD'),
    refs: git(dir, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter((line) => !line.startsWith('refs/flowatlas/')),
    status: git(dir, 'status', '--porcelain'),
    history: git(dir, 'rev-list', '--count', 'HEAD'),
    full: git(dir, 'rev-parse', '--is-shallow-repository'),
    fetched: inGit('FETCH_HEAD'),
    config: inGit('config'),
  };
};
const assertSafe = (run) => {
  assert.equal(run.outputs.verdict, 'safe', run.comment);
  assert.equal(run.exit, 0, run.log);
  assert.doesNotMatch(run.log, /^::warning::/m);
  assert.doesNotMatch(run.comment, /ref-not-found|not-a-git-repo/);
};
const assertUnread = (run) => {
  assert.equal(run.outputs.verdict, 'unknown', run.comment);
  assert.equal(run.exit, 1, run.log);
};

before(() => {
  const shim = join(scratch, 'bin', 'flowatlas');
  write(shim, `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'packages', 'cli', 'bin', 'flowatlas.js')}" "$@"\n`);
  chmodSync(shim, 0o755);
});
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** The `with:` of the example under a heading of a page, as a workflow gives it. */
const exampleOf = (page, heading) => {
  const text = readFileSync(join(ROOT, page), 'utf8');
  const yaml = /```yaml\n([^]*?)```/.exec(text.slice(text.indexOf(heading)))[1];
  assert.doesNotMatch(yaml, /fetch-depth/);
  const given = yaml.slice(yaml.search(/uses: Panevschi-Ruslan\/flowatlas/));
  assert.deepEqual([...given.matchAll(/^ {10}([\w-]+):/gm)].map(([, name]) => name), ['repositories', 'token']);
  return [...given.matchAll(/^ {12}(\S+=\S+)$/gm)].map(([, line]) => line).join('\n');
};

describe('what each repository is compared with (R234)', { concurrency: 3 }, () => {
  // The docs check, on by default, is run by the first of these alone: it reads the head side, which no base changes.
  for (const [page, heading, inputs] of [['action/README.md', '## Use it', { 'docs-check': 'true' }], ['docs/ci.md', '### The action', {}]]) {
    it(`gives a real verdict for the first example of ${page}, as written`, async () => {
      const { makeShop, checkOutChange, act, work } = makeWorld();
      const base = makeShop('gateway').gateway;
      checkOutChange('gateway', harmless);
      const run = await act({ repo: 'gateway', sha: base, repositories: exampleOf(page, heading), ...inputs });
      assertSafe(run);
      // What a person reads names the pull request's base, and never the action's ref.
      assert.match(run.comment, new RegExp(`^\`${base}\` → \`working tree\`$`, 'm'));
      const report = readFileSync(join(work, '.flowatlas', 'diff.json'), 'utf8');
      for (const text of [run.comment, report]) assert.doesNotMatch(text, /refs\/flowatlas/);
      assert.equal(JSON.parse(report).base.ref, base);
    });
  }

  it("gives one for the README's second example: the configuration's repository first, the service inside it", async () => {
    const { makeShop, makeProject, checkOut, checkOutChange, act, work } = makeWorld();
    const { orders } = makeShop('none');
    makeProject();
    checkOut('project', 'main', work);
    checkOutChange('orders', harmless, join(work, 'orders'));
    assertSafe(await act({ repo: 'orders', sha: orders, repositories: exampleOf('action/README.md', '### The configuration in a repository of its own') }));
  });

  it('fails on a break in the calling repository that a clone feels, and for that reason', async () => {
    const { makeShop, checkOutChange, act, work } = makeWorld();
    const { billing } = makeShop('billing');
    checkOutChange('billing', breaking);
    const run = await act({ repo: 'billing', sha: billing, repositories: REPOSITORIES('billing'), sarif: 'true' });
    assert.equal(run.outputs.verdict, 'unsafe', run.comment);
    assert.notEqual(run.outputs['contract-breaks'], '0');
    assert.equal(run.exit, 1, run.log);
    assert.doesNotMatch(run.comment, /ref-not-found/);
    const sarif = readFileSync(join(work, '.flowatlas', 'flowatlas.sarif'), 'utf8');
    assert.ok(JSON.parse(sarif).runs[0].results.length > 0);
    assert.doesNotMatch(sarif, /refs\/flowatlas/);
  });

  it('says a base the calling repository does not have, and never calls that safe', async () => {
    const { makeShop, checkOutChange, act } = makeWorld();
    makeShop('gateway');
    checkOutChange('gateway', harmless);
    const run = await act({ repo: 'gateway', sha: GONE, repositories: REPOSITORIES('gateway') });
    assertUnread(run);
    assert.match(run.log, new RegExp(`^::warning::gateway: not compared.*${GONE} is not in .* Give a base it has`, 'm'));
    assert.match(run.comment, new RegExp(`gateway: ref ${GONE} not found`));
    assert.doesNotMatch(run.comment, /(orders|billing): ref/);
  });

  it('does not call a run safe when a repository could not be cloned', async () => {
    const { makeShop, checkOutChange, act } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    const run = await act({ repo: 'gateway', sha: gateway, repositories: 'orders=acme/orders\nbilling=acme/gone' });
    assert.match(run.log, /^::warning::could not clone acme\/gone .*so the run fails$/m);
    assert.equal(run.exit, 2, run.log);
    assert.equal(run.outputs.verdict, undefined);
  });

  it('takes a branch for a base, by either of its names, that the checkout did not fetch', async () => {
    const { makeShop, checkOutChange, prepare, act, work } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    const inputs = { repo: 'gateway', sha: 'unused', repositories: REPOSITORIES('gateway') };
    const prepared = await prepare({ ...inputs, base: 'origin/main' });
    assert.equal(prepared.comparedIn(work), gateway, prepared.log);
    for (const name of ['orders', 'billing']) rmSync(join(work, '..', name), { recursive: true });
    const run = await act({ ...inputs, base: 'main' });
    assertSafe(run);
    assert.match(run.comment, /^`main` → /m);
  });

  it('compares another checkout of the workflow at the base it has, and fetches nothing into one that lacks it', async () => {
    const { makeShop, checkOut, checkOutChange, prepare, hub, work, beside } = makeWorld();
    const { gateway, orders } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    checkOut('orders', 'main', beside('orders'));
    const was = stateOf(beside('orders'));
    const inputs = { repo: 'gateway', sha: gateway, repositories: 'billing=acme/billing' };
    const lacks = await prepare(inputs);
    assert.equal(lacks.comparedIn(beside('orders')), null);
    assert.equal(lacks.comparedIn(work), gateway);
    assert.match(lacks.log, new RegExp(`^::warning::orders: not compared.*${gateway} is not in .*name it in repositories`, 'm'));
    const has = await prepare({ ...inputs, base: 'main' });
    assert.equal(has.comparedIn(beside('orders')), orders);
    assert.equal(has.comparedIn(work), gateway);
    // Its origin has this one, and it is still not brought in.
    git(hub('orders'), 'checkout', '-q', '-b', 'release');
    const there = commitAll(hub('orders'), 'released');
    for (const base of ['release', there]) assert.equal((await prepare({ ...inputs, base })).comparedIn(beside('orders')), null, base);
    assert.throws(() => git(beside('orders'), 'cat-file', '-e', there));
    assert.deepEqual(stateOf(beside('orders')), was);
  });

  it('gives a real verdict for services that are folders of the calling repository, with nothing but a token (R235)', async () => {
    for (const [change, verdict, exit] of [[harmless, 'safe', 0], [breaking, 'unsafe', 1]]) {
      const { makeRepo, checkOutChange, act, work } = makeWorld();
      const base = makeMono(makeRepo);
      checkOutChange('mono', (dir) => change(join(dir, 'services', 'billing')));
      const run = await act({ repo: 'mono', sha: base });
      assert.deepEqual([run.outputs.verdict, run.exit], [verdict, exit], run.log);
      assert.doesNotMatch(run.log, /^::warning::/m);
      assert.doesNotMatch(run.comment, /ref-not-found|not-a-git-repo/);
      const { base: read } = JSON.parse(readFileSync(join(work, '.flowatlas', 'diff.json'), 'utf8'));
      assert.deepEqual(SERVICES.map((name) => read.services[name].sha), [base, base, base]);
    }
  });

  it('has one base for the folders of a repository, and none where its base cannot be had', async () => {
    const { makeRepo, makeShop, checkOut, checkOutChange, prepare, work, beside } = makeWorld();
    const base = makeMono(makeRepo);
    checkOutChange('mono', (dir) => harmless(join(dir, 'services', 'orders')));
    assert.equal((await prepare({ repo: 'mono', sha: base })).comparedIn(work), base);
    const run = await prepare({ repo: 'mono', sha: GONE });
    assert.equal(run.comparedIn(work), null);
    assert.equal(run.log.match(/^::warning::gateway, orders, billing: not compared/gm).length, 1, run.log);

    // Beside a repository of its own, which the action clones.
    makeShop('none');
    rmSync(work, { recursive: true });
    checkOut('mono', 'change', work);
    writeFileSync(join(work, 'flowatlas.config.json'), configOf((name) => (name === 'billing' ? '../billing' : `./services/${name}`)));
    const mixed = await prepare({ repo: 'mono', sha: base, repositories: 'billing=acme/billing' });
    assert.equal(mixed.comparedIn(work), base, mixed.log);
    assert.equal(mixed.comparedIn(beside('billing')), git(beside('billing'), 'rev-parse', 'HEAD'));
  });

  it('names a service that is in no repository, and gives diff nothing to fail on where the workflow asks for that', async () => {
    const { world, makeShop, checkOutChange, act, beside } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    copyService('orders', beside('orders'));
    const path = join(world, 'bin');
    write(join(path, 'flowatlas'), '#!/bin/sh\necho "asked: $*"\nexit 2\n');
    chmodSync(join(path, 'flowatlas'), 0o755);
    const asked = await act({ repo: 'gateway', sha: gateway, repositories: 'billing=acme/billing', 'fail-on': '', path });
    assert.match(asked.log, /^::warning::orders: in no git repository.*fail-on: ''/m);
    assert.match(asked.log, /^asked: diff refs\/flowatlas\/base/m);
    assert.doesNotMatch(asked.log, /^asked: .*--fail-on/m);
  });

  it('compares the calling repository where it was cloned only at the commit of the change', async () => {
    const { makeShop, makeProject, checkOut, prepare, hub, work } = makeWorld();
    const { orders } = makeShop('none');
    makeProject();
    checkOut('project', 'main', work);
    git(hub('orders'), 'checkout', '-q', '-b', 'change');
    harmless(hub('orders'));
    const head = commitAll(hub('orders'), 'the change');
    git(hub('orders'), 'checkout', '-q', 'main');
    const at = async (ref) => {
      const run = await prepare({ repo: 'orders', sha: orders, head, repositories: `orders=acme/orders${ref}` });
      const compared = run.comparedIn(join(work, 'orders'));
      rmSync(join(work, 'orders'), { recursive: true });
      return { compared, warned: /^::warning::orders: .* is not the change of pull request 1 /m.test(run.log) };
    };
    assert.deepEqual(await at(''), { compared: null, warned: true });
    assert.deepEqual(await at('@main'), { compared: null, warned: true });
    assert.deepEqual(await at('@change'), { compared: orders, warned: false });
  });

  it('keys the cache by every base, and reads a clone that has moved again', async () => {
    const { makeShop, checkOutChange, act, hub, work, beside } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    const inputs = { repo: 'gateway', sha: gateway, repositories: REPOSITORIES('gateway') };
    const first = await act(inputs);
    // The next run on a fresh runner: the cached graphs are restored, the clones are not there, and orders has moved.
    for (const name of ['orders', 'billing']) rmSync(beside(name), { recursive: true });
    harmless(hub('orders'));
    const moved = commitAll(hub('orders'), 'orders moved');
    const later = await act(inputs);
    assertSafe(later);
    assert.equal(JSON.parse(readFileSync(join(work, '.flowatlas', 'diff.json'), 'utf8')).base.services.orders.sha, moved);
    assert.notEqual(later.outputs['cache-key'], first.outputs['cache-key']);
    assert.equal(later.outputs['cache-restore-key'], first.outputs['cache-restore-key']);
    assert.ok(later.outputs['cache-key'].startsWith(later.outputs['cache-restore-key']));
  });

  it('leaves nothing to compare with, not even what an earlier run left, wherever it warns that it does not compare', async () => {
    const { makeShop, checkOut, checkOutChange, prepare, hub, work, beside } = makeWorld();
    makeShop('gateway');
    checkOutChange('gateway', harmless);
    checkOut('orders', 'main', beside('orders'));
    checkOut('billing', 'main', beside('billing'));
    // An earlier run's, at a commit that would make each look unchanged, under this run's base and another.
    for (const dir of [work, beside('orders'), beside('billing')]) for (const name of ['release', 'old']) git(dir, 'update-ref', `refs/flowatlas/base/${name}`, 'HEAD');
    // The origin cannot be reached, and nobody has the branch.
    rmSync(hub('gateway'), { recursive: true });
    const run = await prepare({ repo: 'gateway', sha: 'unused', base: 'release', repositories: '' });
    assert.equal(run.status, 0, run.log);
    for (const [name, dir] of [['gateway', work], ['orders', beside('orders')], ['billing', beside('billing')]]) {
      assert.match(run.log, new RegExp(`^::warning::${name}: not compared`, 'm'));
      assert.equal(run.comparedIn(dir), null, name);
    }
  });
});

describe('the change is what is compared (R234)', { concurrency: 3 }, () => {
  /** The gateway's pull request at the hub: its head, the merge GitHub makes of it, and a default branch that has moved on. */
  const pullRequest = () => {
    const made = makeWorld();
    const { gateway: base } = made.makeShop('gateway');
    const hub = made.hub('gateway');
    git(hub, 'checkout', '-q', '-b', 'change');
    harmless(hub);
    const head = commitAll(hub, 'the change');
    git(hub, 'checkout', '-q', '-b', 'merge', 'main');
    git(hub, 'merge', '-q', '--no-ff', '-m', 'merged', 'change');
    const merge = git(hub, 'rev-parse', 'HEAD');
    git(hub, 'checkout', '-q', 'main');
    const main = commitAll(hub, 'main moved on');
    return { ...made, base, head, merge, main, inputs: { repo: 'gateway', sha: base, head, repositories: REPOSITORIES('gateway') } };
  };

  it('compares nothing of a pull_request_target run that checked out the default branch, breaking or not', async () => {
    const { makeShop, checkOut, act, hub, work } = makeWorld();
    const { billing } = makeShop('billing');
    git(hub('billing'), 'checkout', '-q', '-b', 'change');
    breaking(hub('billing'));
    const head = commitAll(hub('billing'), 'the change');
    git(hub('billing'), 'checkout', '-q', 'main');
    checkOut('billing', 'main', work);
    const run = await act({ repo: 'billing', sha: billing, head, event: 'pull_request_target', runSha: billing, repositories: REPOSITORIES('billing') });
    assertUnread(run);
    assert.match(run.log, new RegExp(`^::warning::billing: .* is at ${billing}, which is not the change of pull request 1 \\(${head}\\).*ref: refs/pull/1/head.*fork's code`, 'm'));
  });

  /*
   * The whole rule. The checkout is of one commit; `main` has moved past the
   * pull request's base; `+1` is a commit the workflow made on top. A pull
   * request of a repository none of the services is has nothing compared.
   */
  const [YES, NO] = ['compared', 'unknown'];
  const TABLE = [
    // event, what is checked out, whose it is, base, and what comes of it
    ['pull_request', 'merge', "the run's", 'default', YES],
    ['pull_request', 'merge+1', "the run's", 'default', YES],
    ['pull_request', 'merge+2', "the run's", 'main', YES],
    ['pull_request', 'change', "the run's", 'default', YES],
    ['pull_request', 'change+1', "the run's", 'default', YES],
    ['pull_request', 'change', "the fork's", 'default', YES],
    ['pull_request', 'merge', "the run's", 'gone', NO],
    ['pull_request', 'main', "the run's", 'default', NO],
    ['pull_request', 'main', "the run's", 'main', NO],
    ['pull_request', 'merge', "a mirror's", 'default', NO],
    ['pull_request', 'merge', "a mirror's", 'main', NO],
    ['pull_request_review', 'merge+1', "the run's", 'default', YES],
    ['pull_request_review_comment', 'merge+1', "the run's", 'default', YES],
    ['pull_request_target', 'change', "the run's", 'default', YES],
    ['pull_request_target', 'change', "the fork's", 'default', YES],
    ['pull_request_target', 'merge', "the run's", 'default', YES],
    ['pull_request_target', 'merge+1', "the run's", 'default', YES],
    ['pull_request_target', 'main', "the run's", 'default', NO],
    ['pull_request_target', 'main+1', "the run's", 'default', NO],
    ['pull_request_target', 'main', "the run's", 'main', NO],
    ['pull_request_target', 'main', "a mirror's", 'main', NO],
    ['push', 'main', "the run's", 'default', YES],
    ['workflow_dispatch', 'main', "the run's", 'default', YES],
    ['schedule', 'main', "the run's", 'main', YES],
    ['merge_group', 'merge', "the run's", 'default', YES],
    ['push', 'main', "the run's", 'gone', NO],
  ];
  it('compares the change or says it did not, by event, checkout, repository and base', async () => {
    const { checkOut, prepare, work, base, head, merge, main, inputs } = pullRequest();
    const bases = { default: base, main, gone: GONE };
    const runShas = { pull_request: merge, pull_request_review: merge, pull_request_review_comment: merge, merge_group: merge };
    const said = [];
    for (const [event, what, whose, against] of TABLE) {
      const [ref, over = '0'] = what.split('+');
      rmSync(work, { recursive: true, force: true });
      checkOut('gateway', ref, work);
      for (let n = 0; n < Number(over); n += 1) commitAll(work, 'the workflow');
      const pull = { number: 1, base: { sha: base }, head: { sha: head, repo: { full_name: whose === "the fork's" ? 'acme/gateway' : 'someone/shop' } } };
      const isPull = event.startsWith('pull_request');
      const run = await prepare({
        ...inputs,
        event,
        runSha: runShas[event] ?? main,
        repo: whose === "the run's" ? 'gateway' : 'upstream',
        // Null and absent are the same: no pull request.
        payload: isPull ? { pull_request: pull } : event === 'schedule' ? {} : { pull_request: null },
        // A run without a pull request has no base of its own.
        base: against === 'default' && isPull ? '' : against === 'main' ? 'main' : bases[against],
      });
      assert.equal(run.status, 0, run.log);
      const at = run.comparedIn(work);
      said.push([event, what, whose, against, at === null ? NO : YES]);
      if (at !== null) assert.equal(at, bases[against], said.at(-1).join());
      // Said wherever it is so, and only there.
      assert.equal(/^::warning::(gateway: .*not compared|nothing of this pull request)/m.test(run.log), at === null, run.log);
    }
    assert.deepEqual(said, TABLE);
  });

  it('takes the commit of a closed pull request for the change where a squash left its head out', async () => {
    const { checkOut, prepare, work, base, main, inputs } = pullRequest();
    checkOut('gateway', 'main', work);
    assert.equal((await prepare({ ...inputs, runSha: main })).comparedIn(work), base);
    // And with a commit the workflow made on top.
    commitAll(work, 'the workflow');
    assert.equal((await prepare({ ...inputs, runSha: main })).comparedIn(work), base);
  });

  it('reads an event with fields missing or null without failing on them', async () => {
    const { checkOut, prepare, work, base, main, inputs } = pullRequest();
    checkOut('gateway', 'main', work);
    for (const payload of [null, {}, { pull_request: null }]) {
      const run = await prepare({ ...inputs, event: 'push', runSha: main, payload: { toJSON: () => payload }, base });
      assert.equal(run.comparedIn(work), base, run.log);
      assert.equal(canComment(payload, 'acme/gateway'), false);
    }
    for (const pull of [{}, { head: null, base: null }, { number: 1, head: { sha: null, repo: null } }]) {
      const run = await prepare({ ...inputs, event: 'pull_request_target', runSha: main, payload: { pull_request: pull }, base });
      assert.equal(run.status, 0, run.log);
      assert.equal(run.comparedIn(work), null);
      assert.doesNotMatch(run.log, /undefined|null/);
    }
  });

  it('writes no base to publish the graph', async () => {
    const { checkOut, prepare, work, beside, main, inputs } = pullRequest();
    checkOut('gateway', 'main', work);
    const run = await prepare({ ...inputs, event: 'push', runSha: main, payload: {}, publish: 'true' });
    assert.equal(run.status, 0, run.log);
    assert.equal(run.outputs['base-ref'], '');
    for (const dir of [work, beside('orders')]) assert.equal(run.comparedIn(dir), null);
    assert.doesNotMatch(run.log, /^::warning::/m);
  });

  it('knows the pull request of a fork checked out from the fork', async () => {
    const { checkOut, prepare, work, base, head, inputs } = pullRequest();
    checkOut('gateway', 'change', work);
    // The checkout's origin is the fork, acme/gateway; the run is the upstream repository's.
    const payload = { pull_request: { number: 1, base: { sha: base }, head: { sha: head, repo: { full_name: 'acme/gateway' } } } };
    const run = await prepare({ ...inputs, repo: 'upstream', payload });
    assert.equal(run.comparedIn(work), base, run.log);
  });

  it('compares nothing of a pull request in a repository that is no service, however the services got there', async () => {
    const { makeShop, makeProject, checkOut, act, prepare, work } = makeWorld();
    makeShop('none');
    const project = makeProject();
    checkOut('project', 'main', work);
    for (const name of ['gateway', 'orders']) checkOut(name, 'main', join(work, name));
    const inputs = { repo: 'project', sha: project, head: project };
    const run = await act({ ...inputs, base: 'main', repositories: 'billing=acme/billing' });
    assertUnread(run);
    const why = /no service is the repository of this pull request, acme\/project, .*\(gateway is acme\/gateway, orders is acme\/orders, billing is acme\/billing\)/;
    assert.match(run.log, new RegExp(`^::warning::nothing of this pull request is compared.*${why.source}`, 'm'));
    // The comment gives the action's advice, not the command's, which knows nothing of the action.
    assert.match(run.comment, new RegExp(`^> \\*\\*Nothing of this pull request was compared:\\*\\* ${why.source}.*Run the action in a service's own repository`, 'm'));
    assert.doesNotMatch(run.comment, /Pass --service/);
    assert.notEqual(markerOf(run.comment), undefined);

    for (const name of ['gateway', 'orders', 'billing']) rmSync(join(work, name), { recursive: true });
    const cloned = await prepare({ ...inputs, repositories: REPOSITORIES('none') });
    for (const name of SERVICES) assert.equal(cloned.comparedIn(join(work, name)), null, name);
  });
});

describe('a pull request in a superproject whose services are submodules (R235)', { concurrency: 3 }, () => {
  /** The shop as submodules of `super`, which holds the configuration, and orders with a submodule of its own. */
  const superproject = () => {
    const made = makeWorld();
    const { hub, makeRepo, makeShop, work } = made;
    makeRepo('money', (dir) => write(join(dir, 'round.ts'), 'export const round = (value: number): number => value;\n'));
    const shop = makeShop('none');
    const add = (dir, name, path) => git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', pathToFileURL(hub(name)).href, path);
    add(hub('orders'), 'money', 'libs/money');
    shop.orders = commitAll(hub('orders'), 'orders with money');
    makeRepo('super', (dir) => write(join(dir, 'flowatlas.config.json'), configOf((name) => `./${name}`)));
    for (const name of SERVICES) add(hub('super'), name, name);
    const base = commitAll(hub('super'), 'the submodules');
    /** A new commit of a service, recorded by a pull request of the superproject. */
    const bump = (changes) => {
      git(hub('super'), 'checkout', '-q', '-b', 'change');
      for (const [name, change] of Object.entries(changes)) {
        change(hub(name));
        const sha = commitAll(hub(name), `${name} changed`);
        git(hub('super'), 'update-index', '--cacheinfo', `160000,${sha},${name}`);
      }
      git(hub('super'), 'commit', '-q', '-m', 'the change');
      const head = git(hub('super'), 'rev-parse', 'HEAD');
      git(hub('super'), 'checkout', '-q', '-f', 'main');
      return head;
    };
    /** What actions/checkout leaves with `submodules: recursive`: one commit of each. */
    const checkOutAll = () => {
      made.checkOut('super', 'change', work);
      git(work, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init', '--recursive', '--depth=1');
    };
    return { ...made, shop, base, bump, checkOutAll, add };
  };

  it('is compared at the commits the superproject records on each side, the base fetched where it is not there', async () => {
    for (const [change, verdict, exit] of [[harmless, 'safe', 0], [breaking, 'unsafe', 1]]) {
      const { shop, base, bump, checkOutAll, act, work } = superproject();
      const head = bump({ billing: change });
      checkOutAll();
      const was = SERVICES.map((name) => git(join(work, name), 'rev-parse', 'HEAD'));
      const run = await act({ repo: 'super', sha: base, head });
      assert.deepEqual([run.outputs.verdict, run.exit], [verdict, exit], `${run.log}\n${run.comment}`);
      assert.doesNotMatch(run.log, /^::warning::/m);
      const { base: read } = JSON.parse(readFileSync(join(work, '.flowatlas', 'diff.json'), 'utf8'));
      assert.deepEqual(SERVICES.map((name) => read.services[name].sha), SERVICES.map((name) => shop[name]));
      assert.deepEqual(SERVICES.map((name) => git(join(work, name), 'rev-parse', 'HEAD')), was);
      for (const name of SERVICES) assert.equal(git(join(work, name), 'for-each-ref', 'refs/flowatlas/base'), '');
    }
  });

  it('brings the recorded commit of a submodule inside a submodule too', async () => {
    const { hub, base, bump, checkOutAll, prepare, work } = superproject();
    const money = git(hub('money'), 'rev-parse', 'HEAD');
    const head = bump({
      orders: (dir) => {
        write(join(hub('money'), 'round.ts'), 'export const round = (value: number): number => Math.round(value);\n');
        git(dir, 'update-index', '--cacheinfo', `160000,${commitAll(hub('money'), 'rounded')},libs/money`);
        git(dir, 'commit', '-q', '-m', 'money moved');
        git(dir, 'submodule', '--quiet', 'update', '--init', '--force', '--remote');
      },
    });
    checkOutAll();
    const nested = join(work, 'orders', 'libs', 'money');
    assert.throws(() => git(nested, 'cat-file', '-e', money));
    const run = await prepare({ repo: 'super', sha: base, head });
    assert.equal(run.comparedIn(work), base, run.log);
    git(nested, 'cat-file', '-e', money);
  });

  it('is not compared where a submodule is not at the commit the change records, as in a clone of the action', async () => {
    const { base, bump, checkOut, checkOutAll, act, prepare, work, hub } = superproject();
    const head = bump({ billing: breaking });
    checkOut('super', 'change', work);
    // Its main has moved past what the change records.
    commitAll(hub('billing'), 'main moved on');
    const run = await act({ repo: 'super', sha: base, head, repositories: REPOSITORIES('none') });
    assertUnread(run);
    assert.match(run.log, /^::warning::gateway, orders, billing: not compared.*billing is at .* is recorded\).*submodules: recursive/m);
    rmSync(work, { recursive: true });
    checkOutAll();
    assert.equal((await prepare({ repo: 'super', sha: base, head })).comparedIn(work), base);
  });

  it('is what the submodule says where the pull request is the submodule\'s own', async () => {
    const { shop, base, bump, checkOutAll, prepare, work, hub } = superproject();
    bump({ billing: harmless });
    checkOutAll();
    const head = git(hub('billing'), 'rev-parse', 'HEAD');
    // An earlier run, for the superproject.
    git(work, 'update-ref', 'refs/flowatlas/base/old', 'HEAD');
    const run = await prepare({ repo: 'billing', sha: shop.billing, head });
    assert.equal(run.comparedIn(join(work, 'billing')), shop.billing, run.log);
    assert.equal(run.comparedIn(work), null);
    assert.notEqual(base, null);
  });
});

describe('a directory that was there before the action (R234)', { concurrency: 3 }, () => {
  /** A runner that kept its workspace: an earlier run cloned orders and billing, and orders has moved on since. */
  const keptRunner = async () => {
    const made = makeWorld();
    const { gateway, orders } = made.makeShop('gateway');
    made.checkOutChange('gateway', harmless);
    const inputs = { repo: 'gateway', sha: gateway, repositories: REPOSITORIES('gateway') };
    const first = await made.prepare(inputs);
    assert.equal(first.status, 0, first.log);
    harmless(made.hub('orders'));
    commitAll(made.hub('orders'), 'orders moved');
    return { ...made, inputs, base: orders, clone: made.beside('orders') };
  };
  const OLD = /^::warning::orders: .* was cloned by an earlier run and may be old/m;

  it('uses the clone of an earlier run as it is, compares it with itself and says it may be old', async () => {
    const { prepare, inputs, clone, base } = await keptRunner();
    const was = stateOf(clone);
    const run = await prepare(inputs);
    assert.match(run.log, OLD);
    assert.equal(run.comparedIn(clone), base);
    assert.equal(run.outputs['old-clones'], 'acme/orders, acme/billing');
    assert.deepEqual(stateOf(clone), was);
  });

  it('says in the comment too that a clone may be old, and the comment is still found', async () => {
    const { act, inputs } = await keptRunner();
    const run = await act(inputs);
    assert.equal(run.outputs.verdict, 'safe', run.comment);
    assert.match(run.comment, /^> \*\*May be old:\*\* acme\/orders, acme\/billing were cloned by an earlier run/m);
    assert.notEqual(markerOf(run.comment), undefined);
    assert.equal(markerOf(`${nothingChanged('<!-- flowatlas:diff config=0a1b2c3d -->', 'main')}${oldNote('acme/orders')}`), '<!-- flowatlas:diff config=0a1b2c3d -->');
    assert.match(oldNote('acme/orders'), /acme\/orders was cloned/);
  });

  it('says what to do about a clone of 0.8.1, which has no mark, and that it may be old where it is compared', async () => {
    const { prepare, inputs, clone, base } = await keptRunner();
    git(clone, 'update-ref', '-d', 'refs/flowatlas/cloned');
    const lacks = await prepare(inputs);
    assert.equal(lacks.comparedIn(clone), null);
    assert.match(lacks.log, /^::warning::orders: not compared.*clean a workspace the runner keeps/m);
    const has = await prepare({ ...inputs, base: 'main' });
    assert.equal(has.comparedIn(clone), base);
    assert.match(has.log, OLD);
    assert.match(has.outputs['old-clones'], /acme\/orders/);
  });

  it('keeps an uncommitted edit in the clone of an earlier run', async () => {
    const { prepare, inputs, clone } = await keptRunner();
    writeFileSync(join(clone, 'src', 'main.ts'), 'mine');
    write(join(clone, 'notes.txt'), 'mine too');
    const was = stateOf(clone);
    assert.match(was.status, /main\.ts/);
    const run = await prepare(inputs);
    assert.equal(run.status, 0, run.log);
    assert.deepEqual(stateOf(clone), was);
  });

  it('keeps a commit nobody pushed, and does not take the repository for its own clone any more', async () => {
    const { prepare, inputs, clone } = await keptRunner();
    harmless(clone);
    const mine = commitAll(clone, 'not pushed');
    const was = stateOf(clone);
    const run = await prepare(inputs);
    assert.deepEqual(stateOf(clone), was);
    assert.equal(git(clone, 'rev-parse', 'main'), mine);
    assert.doesNotMatch(run.log, OLD);
    assert.equal(run.comparedIn(clone), null);
  });

  it("keeps the pull request's own commit, checked out where an earlier run had cloned, and compares it with its base", async () => {
    const { makeShop, makeProject, checkOut, prepare, hub, work } = makeWorld();
    const { orders, gateway } = makeShop('none');
    makeProject();
    checkOut('project', 'main', work);
    const clone = join(work, 'orders');
    await prepare({ repo: 'gateway', sha: gateway, repositories: REPOSITORIES('none') });
    assert.equal(git(clone, 'rev-parse', 'refs/flowatlas/cloned'), orders);
    // The next run is for a pull request of orders, and its workflow checks that out into the same folder.
    git(hub('orders'), 'checkout', '-q', '-b', 'change');
    harmless(hub('orders'));
    const head = commitAll(hub('orders'), 'the change');
    git(clone, 'fetch', '-q', '--depth=1', pathToFileURL(hub('orders')).href, 'change');
    git(clone, 'checkout', '-q', '--detach', 'FETCH_HEAD');
    const was = stateOf(clone);
    const run = await prepare({ repo: 'orders', sha: orders, head, repositories: REPOSITORIES('none') });
    assert.deepEqual(stateOf(clone), was);
    assert.equal(was.head, head);
    assert.equal(run.comparedIn(clone), orders);
  });

  it('keeps an outer clone when a plain folder inside it is named', async () => {
    const { makeRepo, checkOutChange, prepare, hub, beside } = makeWorld();
    makeRepo('mono', (dir) => copyService('orders', join(dir, 'orders')));
    const base = makeRepo('gateway', (dir) => {
      copyService('gateway', dir);
      write(join(dir, 'flowatlas.config.json'), configOf((name) => (name === 'gateway' ? '.' : name === 'orders' ? '../mono/orders' : '../billing')));
    });
    makeRepo('billing', (dir) => copyService('billing', dir));
    makeRepo('orders', (dir) => copyService('orders', dir));
    checkOutChange('gateway', harmless);
    // The outer one bears the action's mark, and has moved on its origin.
    git(hub('mono'), 'clone', '-q', '--depth=1', pathToFileURL(hub('mono')).href, beside('mono'));
    git(beside('mono'), 'update-ref', 'refs/flowatlas/cloned', 'HEAD');
    harmless(join(hub('mono'), 'orders'));
    commitAll(hub('mono'), 'mono moved');
    const was = stateOf(beside('mono'));
    const run = await prepare({ repo: 'gateway', sha: base, repositories: REPOSITORIES('gateway') });
    assert.deepEqual(stateOf(beside('mono')), was);
    // The folder is read in it, compared with itself as any clone of an earlier run is.
    assert.equal(run.comparedIn(beside('mono')), was.head);
    assert.match(run.log, OLD);
    assert.equal(existsSync(join(beside('mono'), 'orders', '.git')), false);
  });

  it('fetches a missing base into a full checkout of the calling repository without cutting it short or moving a ref', async () => {
    const { makeShop, prepare, hub, work, beside } = makeWorld();
    makeShop('gateway');
    for (const n of [1, 2]) commitAll(hub('gateway'), `more ${n}`);
    git(hub('gateway'), 'clone', '-q', pathToFileURL(hub('gateway')).href, work);
    for (const n of [3, 4]) commitAll(hub('gateway'), `later ${n}`);
    const base = git(hub('gateway'), 'rev-parse', 'HEAD');
    const was = stateOf(work);
    const { head } = was;
    assert.deepEqual([was.full, was.history], ['false', '3']);
    for (const inputs of [{ sha: base }, { sha: 'unused', base: 'release' }]) {
      if (inputs.base !== undefined) git(hub('gateway'), 'branch', 'release');
      const run = await prepare({ repo: 'gateway', head, repositories: REPOSITORIES('gateway'), ...inputs });
      assert.equal(run.comparedIn(work), base, run.log);
      assert.deepEqual(stateOf(work), was);
      for (const name of ['orders', 'billing']) rmSync(beside(name), { recursive: true });
    }
    assert.equal(git(work, 'rev-list', '--count', base), '5');
  });

  it('fetches one commit into a checkout already cut short, and moves nothing else', async () => {
    const { makeShop, checkOutChange, prepare, work } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    const was = stateOf(work);
    const run = await prepare({ repo: 'gateway', sha: 'unused', base: 'main', repositories: REPOSITORIES('gateway') });
    assert.equal(run.comparedIn(work), gateway);
    assert.deepEqual(stateOf(work), was);
  });

  it('clones into an empty directory, and never into one with something in it', () => {
    const dir = join(scratch, 'plan');
    write(join(dir, 'full', '.keep'), '');
    mkdirSync(join(dir, 'empty'));
    const services = ['full', 'empty', 'none'].map((name) => ({ name, dir: join(dir, name) }));
    assert.deepEqual(checkoutPlan(services, services.map(({ name }) => ({ name, repo: `acme/${name}` }))).fetch.map(({ name }) => name), ['empty', 'none']);
  });
});

describe('what reaches git from a workflow (R234)', { concurrency: 3 }, () => {
  it('takes commits, branches and tags for a name, and nothing git reads as something else', () => {
    const refs = ['main', 'feature/one-two', 'v1.2.3', 'origin/main', 'refs/heads/main', 'HEAD', GONE, GONE.slice(0, 7), 'release_1', 'a@b', 'é'];
    for (const ref of refs) assert.ok(isRef(ref) && isCommit(ref), ref);
    for (const base of ['HEAD~1', 'HEAD^', 'HEAD^2~3', 'main~10', `${GONE}~1`]) assert.ok(isCommit(base) && !isRef(base), base);
    const refused = ['', '-x', '--upload-pack=x', '-', 'main:refs/heads/x', ':main', '+main:x', 'a b', 'a\tb', 'a\nb', 'a\u0000b', 'a\u007fb', 'a..b', 'a.lock', '.a', 'a/', 'a//b', '/a', 'a@{1}', '@', 'a?', 'a*', 'a[b', 'a\\b', '~1', '^main', 'HEAD^{tree}'];
    for (const value of refused) assert.ok(!isRef(value) && !isCommit(value), JSON.stringify(value));
  });

  it('refuses such a base and such a ref before anything runs', async () => {
    const { world, makeShop, checkOutChange, prepare, work, beside } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    // Whatever would run says so: an option of git's that names a command, and the npm the step starts with.
    const marker = join(world, 'ran');
    const path = join(world, 'bin');
    for (const name of ['npm', 'mark']) {
      write(join(path, name), `#!/bin/sh\ntouch "${marker}"\n`);
      chmodSync(join(path, name), 0o755);
    }
    const was = stateOf(work);
    const option = `--upload-pack=${join(path, 'mark')}`;
    const cases = [
      ...[option, 'main:refs/heads/x', 'main x', 'main\nx'].map((base) => ({ base, repositories: REPOSITORIES('gateway') })),
      ...[option, 'main:refs/heads/x', 'a..b'].map((ref) => ({ repositories: `orders=acme/orders@${ref}` })),
      { repositories: 'orders=../orders' },
    ];
    for (const inputs of cases) {
      const run = await prepare({ repo: 'gateway', sha: gateway, version: '', path, ...inputs });
      assert.equal(run.status, 2, JSON.stringify(inputs));
      assert.match(run.log, /^::error::(base|repositories)[^\n]*\n$/);
      assert.equal(existsSync(marker), false, JSON.stringify(inputs));
      assert.equal(existsSync(beside('orders')), false);
    }
    assert.deepEqual(stateOf(work), was);
  });

  it('writes a name from the configuration as one line of the log, and no second output', async () => {
    assert.equal(annotation('warning', 'a\n::error::b 5%'), '::warning::a%0A::error::b 5%25');
    assert.throws(() => parseRepositories('a=../b'), /line 1/);
    const said = [];
    const log = console.log;
    console.log = (text) => said.push(text);
    try {
      readJsonOrStop('/nowhere/a\n::error::b', 'the configuration', undefined, undefined, () => {});
    } finally {
      console.log = log;
    }
    assert.deepEqual(said, ['::error::the configuration /nowhere/a%0A::error::b could not be read: ENOENT']);
    const { makeShop, checkOutChange, prepare, work } = makeWorld();
    const { gateway } = makeShop('gateway');
    checkOutChange('gateway', harmless);
    const config = JSON.parse(readFileSync(join(work, 'flowatlas.config.json'), 'utf8'));
    writeFileSync(join(work, 'flowatlas.config.json'), JSON.stringify({ ...config, output: 'out\nbase=x' }));
    const run = await prepare({ repo: 'gateway', sha: gateway, repositories: REPOSITORIES('gateway') });
    assert.equal(run.status, 2);
    assert.match(run.log, /^::error::cache-path cannot hold a line break$/m);
  });

  it('calls its ref what the base is called where git allows it, and says the base where it does not', () => {
    assert.equal(baseRefOf('origin/main'), 'refs/flowatlas/base/origin/main');
    for (const base of ['HEAD~1', 'a..b', 'x.lock', '.hidden', 'a//b']) assert.equal(baseRefOf(base), 'refs/flowatlas/base/given', base);
    assert.equal(namingBase('`refs/flowatlas/base/given` → tree', 'refs/flowatlas/base/given', 'HEAD~$&'), '`HEAD~$&` → tree');
    assert.match(nothingChanged('m', 'origin/release-2026'), /since `origin\/release-2026`/);
    assert.match(nothingChanged('m', GONE), /since `4f1c2a9d0b7e`/);
  });
});
