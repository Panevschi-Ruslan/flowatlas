/**
 * A superproject with real submodules, for the tests of R233.
 *
 * No fixture can hold one (a gitlink cannot be committed as files), so each
 * test makes the repositories: `orders` and `billing` of
 * `fixtures/multi-repo-deployed` as submodules under `services/`, and
 * `gateway` a repository of its own beside the superproject. Made beside the
 * fixtures, so the copy still resolves the type stubs hoisted there.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FIXTURES = join(resolve(import.meta.dirname, '../../../..'), 'fixtures');
const FIXTURE = join(FIXTURES, 'multi-repo-deployed');

/** Git with an author of its own and local submodule addresses allowed, whatever the machine's configuration says. */
export const gitIn = (dir: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args],
    { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } },
  ).trim();

/** Everything in the tree committed; says the commit. */
export const commitAll = (dir: string, message: string): string => {
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '--allow-empty', '-m', message);
  return gitIn(dir, 'rev-parse', 'HEAD');
};

/** A new repository on `branch`, with one commit of whatever the directory holds. */
export const newRepository = (dir: string, branch = 'main'): string => {
  mkdirSync(dir, { recursive: true });
  gitIn(dir, 'init', '-q', '-b', branch);
  return commitAll(dir, 'first');
};

export interface SubmoduleProject {
  scratch: string;
  /** The superproject's root, where the configuration is. */
  root: string;
  config: string;
  dir: (service: 'orders' | 'billing' | 'gateway') => string;
  /** The commit of `orders` the superproject's first commit records. */
  first: string;
  /** Adds a route to `orders`, uncommitted, so a reading of one commit can be told from another's. */
  addRoute: (name: string) => void;
  remove: () => void;
}

/** The project; the superproject's branch is `trunk`, a name no submodule has and `gateway` does. */
export const makeSubmoduleProject = (): SubmoduleProject => {
  const scratch = realpathSync.native(mkdtempSync(join(FIXTURES, '.scratch-submodules-')));
  const root = join(scratch, 'platform');
  const upstream = join(scratch, 'upstream');
  cpSync(join(FIXTURE, 'v1'), upstream, { recursive: true });
  cpSync(join(FIXTURE, 'v1', 'gateway'), join(scratch, 'gateway'), { recursive: true });
  const first = newRepository(join(upstream, 'orders'));
  newRepository(join(upstream, 'billing'));
  newRepository(join(scratch, 'gateway'), 'trunk');

  mkdirSync(root);
  const config = join(root, 'flowatlas.config.json');
  writeFileSync(join(root, '.gitignore'), '.flowatlas/\n');
  writeFileSync(
    config,
    `${JSON.stringify({
      services: [
        { name: 'gateway', repo: '../gateway', type: 'nestjs' },
        { name: 'orders', repo: './services/orders', type: 'nestjs', baseUrlEnv: ['ORDERS_URL'] },
        { name: 'billing', repo: './services/billing', type: 'nestjs', baseUrlEnv: ['BILLING_URL'] },
      ],
      output: '.flowatlas',
    })}\n`,
  );
  gitIn(root, 'init', '-q', '-b', 'trunk');
  for (const name of ['orders', 'billing']) gitIn(root, 'submodule', '--quiet', 'add', join(upstream, name), `services/${name}`);
  commitAll(root, 'first');

  const dir = (service: string): string => (service === 'gateway' ? join(scratch, 'gateway') : join(root, 'services', service));
  return {
    scratch,
    root,
    config,
    dir,
    first,
    addRoute: (name) => {
      const file = join(dir('orders'), 'src/orders/orders.controller.ts');
      const text = readFileSync(file, 'utf8');
      const end = text.lastIndexOf('}');
      writeFileSync(file, `${text.slice(0, end)}\n  @Get('${name}')\n  ${name}(): string {\n    return '${name}';\n  }\n}\n`);
    },
    remove: () => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
};
