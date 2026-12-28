/**
 * What a run makes and takes away again, also when it is ended half-way (R233).
 *
 * A comparison puts detached worktrees in the repositories it reads and its own
 * files in a temporary directory, and takes both away in a `finally`. A signal
 * runs no `finally`: Ctrl-C, or a timeout's SIGTERM, left the directories, and
 * with them the records of worktrees in repositories that are somebody's, which
 * `git worktree prune` keeps for as long as the directory is there.
 *
 * So each thing made is told here with how to take it away. While there is any,
 * a signal takes them away, the last made first, and then ends the process as
 * it would have. Only what this process made is ever touched: another run's, or
 * a worktree of the user's, is not known here. SIGKILL cannot be answered, and
 * leaves what it always left.
 */
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

const made = new Set<() => void>();
const running = new Map<Promise<unknown>, ChildProcess | undefined>();
let ending = false;

/** Whatever would go on while the process is being ended waits here, and says nothing more. */
const held = new Set<(reason: Error) => void>();
const never = <T>(): Promise<T> => new Promise<T>((_, reject) => held.add(reject));

/** Takes away everything this process made, then does what ends it. */
export const endRun = async (end: () => void): Promise<void> => {
  if (ending) return;
  ending = true;
  // A child still writing would put back what is taken away: one is stopped, or let finish, first.
  for (const child of running.values()) child?.kill();
  await Promise.allSettled([...running.keys()]);
  for (const undo of [...made].reverse()) {
    try {
      undo();
    } catch {
      // The rest is still to be taken away.
    }
  }
  made.clear();
  end();
};

const onSignal = (signal: NodeJS.Signals): void => {
  void endRun(() => {
    for (const each of SIGNALS) process.off(each, onSignal);
    // Somebody else listening has heard it too, and says when the process ends.
    if (process.listenerCount(signal) > 0) {
      ending = false;
      for (const reject of held) reject(new Error(`stopped by ${signal}`));
      held.clear();
      return;
    }
    process.kill(process.pid, signal);
    // Where a signal to oneself does not end the process at once.
    setTimeout(() => process.exit(128 + constants.signals[signal]), 1000);
  });
};

/** Says how to take away something about to be made; the answer is called once it has been taken away. `undo` runs to its end before it returns. */
export const takenAwayBy = (undo: () => void): (() => void) => {
  if (made.size === 0) for (const signal of SIGNALS) process.on(signal, onSignal);
  // A function of its own, so the same one given twice is two things.
  const own = (): void => undo();
  made.add(own);
  return () => {
    made.delete(own);
    if (made.size === 0) for (const signal of SIGNALS) process.off(signal, onSignal);
  };
};

/**
 * Waits for a child, or for ever once the run is being ended. `stop` ends the
 * child with the run; without it the child is let finish, as `git worktree add`
 * is, whose own children would go on writing without it.
 */
export const whileRunning = async <T>(start: () => Promise<T> & { child?: ChildProcess }, options: { stop?: boolean } = {}): Promise<T> => {
  if (ending) return never();
  const child = start();
  running.set(child, options.stop === true ? child.child : undefined);
  try {
    return await child;
  } finally {
    running.delete(child);
    if (ending) await never();
  }
};

/** A temporary directory for as long as the run needs it, or for good when it is to be kept. */
export const temporaryDir = (prefix: string, keep = false): { dir: string; remove: () => void } => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  if (keep) return { dir, remove: () => {} };
  const remove = (): void => rmSync(dir, { recursive: true, force: true });
  const forget = takenAwayBy(remove);
  return {
    dir,
    remove: () => {
      remove();
      forget();
    },
  };
};
