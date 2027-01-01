import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-celery-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (files: Record<string, string>): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph;
};
const lines = (...all: readonly string[]): string => all.join('\n');

/** The tasks there are, with `?` behind a name that is a guess. */
const tasksOf = (graph: RepoGraph): readonly string[] =>
  graph.nodes.filter(({ type, kind }) => type === 'entry' && kind === 'task').map(({ meta }) => `${String(meta?.['task'])}${meta?.['nameConfidence'] === undefined ? '' : ' ?'}`).sort();

/** `run -> tasks.expire`, `run ~> orders.expire` where only the name says so, each with `?` where it is a guess. */
const sendsOf = (graph: RepoGraph): readonly string[] =>
  graph.nodes
    .filter(({ type, kind }) => type === 'producer' && kind === 'task')
    .map((node) => {
      const by = graph.edges.find(({ to, type }) => to === node.id && type === 'calls');
      const own = graph.edges.find(({ from }) => from === node.id);
      const reaches = node.meta?.['reaches'] as readonly string[] | undefined;
      const from = by?.from.slice(by.from.lastIndexOf(':') + 1);
      const sure = (own ?? by)?.confidence === 'static' ? '' : ' ?';
      return own === undefined ? `${from} ~> ${reaches?.join() ?? '-'}${sure}` : `${from} -> ${own.to.replace('entry:stock:task:', '')}${sure}`;
    })
    .sort();

const rowsOf = (graph: RepoGraph): readonly string[] => graph.unresolved.filter(({ reason }) => reason === 'channel-dynamic').map(({ symbol }) => String(symbol)).sort();

const APP = lines('from celery import Celery, chain, chord, group, shared_task, signature', 'app = Celery("stock", broker="amqp://shop:hunter2@rabbit//")');

/** `tasks.py` with two tasks, and a module that uses them. */
const sent = (...body: readonly string[]): RepoGraph =>
  graphOf({
    'tasks.py': lines(APP, '@app.task', 'def expire(order_id): ...', '@app.task(name="stock.count", queue="slow")', 'def count(): ...'),
    'main.py': lines('import tasks', 'from celery import chain, chord, group, signature', 'from tasks import app, count, expire', ...body),
  });

describe('which functions are tasks of Celery', () => {
  it('reads a decorator with and without a call, and that of a shared task', () => {
    const graph = graphOf({
      'tasks.py': lines(APP, '@app.task', 'def expire(): ...', '@app.task(bind=True, name="orders.refund")', 'def refund(self): ...', '@shared_task', 'def count(): ...', '@shared_task(name="orders.sum")', 'def total(): ...', '@app.task()', 'async def later(): ...'),
      'main.py': 'import tasks',
    });
    expect(tasksOf(graph)).toEqual(['orders.refund', 'orders.sum', 'tasks.count', 'tasks.expire', 'tasks.later']);
    expect(rowsOf(graph)).toEqual([]);
    expect(graph.nodes.find(({ id }) => id === 'entry:stock:task:tasks.expire')).toEqual({
      id: 'entry:stock:task:tasks.expire',
      type: 'entry',
      label: 'task tasks.expire',
      repo: 'stock',
      file: 'tasks.py',
      line: 4,
      kind: 'task',
      meta: { task: 'tasks.expire', adapter: 'celery', registration: '@app.task' },
    });
    expect(graph.edges.filter(({ from, type }) => from === 'entry:stock:task:tasks.expire' && type === 'handles')).toHaveLength(1);
  });

  describe('under one name', () => {
    const TWO = lines('from celery import Celery', 'one = Celery("one")', 'two = Celery("two")', '@one.task(name="cleanup")', 'def clean_one(): ...', '@two.task(name="cleanup")', 'def clean_two(): ...');
    const handled = (graph: RepoGraph): readonly string[] => graph.edges.filter(({ type, from }) => type === 'handles' && from === 'entry:stock:task:cleanup').map(({ to, confidence }) => `${to.slice(to.lastIndexOf(':') + 1)} ${confidence}`);

    it('are two functions of two applications, and neither for certain', () => {
      const graph = graphOf({ 'main.py': TWO });
      expect(tasksOf(graph)).toEqual(['cleanup ?']);
      expect(handled(graph)).toEqual(['clean_one heuristic', 'clean_two heuristic']);
      expect(rowsOf(graph)).toEqual(['clean_two']);
      // Two of the same name are told apart by where they are.
      const same = graphOf({ 'main.py': TWO, 'other.py': lines('from celery import Celery', 'app = Celery("x")', '@app.task(name="run")', 'def go(): ...'), 'more.py': lines('from celery import Celery', 'app = Celery("y")', '@app.task(name="run")', 'def go(): ...', 'def send():', '    app.tasks["run"].delay()') });
      const said = same.unresolved.map(({ message }) => message);
      expect(said.some((each) => each?.startsWith('go (more.py:4) and go (other.py:4) are all tasks under the name run'))).toBe(true);
      expect(said.some((each) => each?.startsWith('app.tasks[…].delay(…) sends a task'))).toBe(true);
    });

    it('lead to the one function that is sent, and by the name to no one for certain', () => {
      const graph = graphOf({ 'main.py': lines(TWO, 'def run():', '    clean_one.delay()', 'def go():', '    clean_two.apply_async()', 'def ask():', '    one.send_task("cleanup")', 'one.conf.beat_schedule = {"nightly": {"task": "cleanup", "schedule": 60}}', '@one.on_after_configure.connect', 'def setup(sender, **kwargs):', '    sender.add_periodic_task(10, clean_one.s(), name="direct")') });
      const target = (id: string): string => id.slice(id.lastIndexOf(':') + 1);
      expect(sendsOf(graph).map((each) => each.replace(/-> .*:/, '-> '))).toEqual(['ask ~> task:cleanup', 'go -> clean_two', 'run -> clean_one', 'setup -> clean_one']);
      expect(graph.edges.filter(({ from }) => from.startsWith('entry:stock:cron:')).map(({ from, to, confidence }) => `${target(from)} ${target(to)} ${confidence}`).sort()).toEqual(['direct clean_one static', 'nightly cleanup heuristic']);
    });

    it('are a guess where the application is the same, or is not known', () => {
      const same = graphOf({ 'main.py': lines(TWO.replace('@two', '@one'), 'def run():', '    clean_two.delay()') });
      expect(sendsOf(same).map((each) => each.replace(/-> .*:/, '-> '))).toEqual(['run -> clean_two ?']);
      const shared = graphOf({ 'main.py': lines(TWO.replace('@two.task', '@shared_task').replace('import Celery', 'import Celery, shared_task'), 'def run():', '    clean_one.delay()') });
      expect(sendsOf(shared).map((each) => each.replace(/-> .*:/, '-> '))).toEqual(['run -> clean_one ?']);
    });
  });

  it.each<[string, Record<string, string>]>([
    ['a module of the package beside it', { 'app/__init__.py': '', 'app/celery.py': lines('from celery import Celery', 'app = Celery("stock")') }],
    ['a module of a directory that is imported through', { 'app/celery.py': 'app = None', 'main.py': 'from app.jobs import count' }],
    ['a module that imports the library itself', { 'app/celery.py': lines('from celery import Celery', 'app = Celery("stock")') }],
    ['a package beside it', { 'app/__init__.py': '', 'app/celery/__init__.py': 'app = None' }],
    ['one further up', { 'app/__init__.py': '', 'app/celery.py': 'shared_task = None', 'app/work/__init__.py': '' }],
    ['one in a directory of its own', { 'app/__init__.py': '', 'other/__init__.py': '', 'other/celery.py': 'shared_task = None' }],
  ])('takes the library for what it is, and not %s', (_what, files) => {
    const file = Object.keys(files).some((each) => each.startsWith('app/work')) ? 'app/work/jobs.py' : 'app/jobs.py';
    const graph = graphOf({ ...files, [file]: lines('from celery import shared_task', '@shared_task(name="count")', 'def count(): ...') });
    expect(tasksOf(graph)).toEqual(['count']);
  });

  it('takes a module of the service where Python finds that first', () => {
    const OWN = lines('def shared_task(name):', '    return lambda fn: fn');
    const JOBS = lines('from celery import shared_task', '@shared_task(name="count")', 'def count(): ...');
    expect(tasksOf(graphOf({ 'celery.py': OWN, 'jobs.py': JOBS }))).toEqual([]);
    expect(tasksOf(graphOf({ 'src/celery.py': OWN, 'src/jobs.py': JOBS }))).toEqual([]);
    expect(tasksOf(graphOf({ 'src/celery.py': OWN, 'src/app/__init__.py': '', 'src/app/jobs.py': JOBS }))).toEqual([]);
  });

  it('knows an application by what made it, whatever module it is in, and by a class of it', () => {
    const graph = graphOf({
      'app/__init__.py': '',
      'app/worker.py': lines('from celery import Celery', 'class Own(Celery):', '    pass', 'def make():', '    return Celery("stock")', 'one = Own("stock")', 'two = make()'),
      'app/jobs.py': lines('from celery import current_app', 'from app.worker import one, two', '@one.task(name="a")', 'def first(): ...', '@two.task(name="b")', 'def second(): ...', '@current_app.task(name="c")', 'def third(): ...'),
    });
    expect(tasksOf(graph)).toEqual(['a', 'b', 'c']);
  });

  it('says nothing of a decorator called the same', () => {
    const graph = graphOf({ 'main.py': lines(APP, 'class Board:', '    def task(self, f): return f', 'board = Board()', '@board.task', 'def draw(): ...', 'def other(board):', '    @board.task', '    def inner(): ...', '    inner.delay') });
    expect(tasksOf(graph)).toEqual([]);
  });

  it('names a task by the module as it is imported, and guesses where that is not said', () => {
    const task = lines('from celery import shared_task', '@shared_task', 'def expire(): ...');
    expect(tasksOf(graphOf({ 'src/app/__init__.py': '', 'src/app/jobs.py': task, 'src/main.py': 'from app.jobs import expire' }))).toEqual(['app.jobs.expire']);
    expect(tasksOf(graphOf({ 'app/__init__.py': '', 'app/jobs.py': task, 'main.py': lines('from celery import Celery', 'app = Celery("x", include=["app.jobs"])') }))).toEqual(['app.jobs.expire']);
    expect(tasksOf(graphOf({ 'app/__init__.py': '', 'app/jobs.py': task }))).toEqual(['app.jobs.expire ?']);
    expect(tasksOf(graphOf({ 'app/__init__.py': '', 'app/jobs/__init__.py': task, 'main.py': 'import app.jobs' }))).toEqual(['app.jobs.expire']);
  });

  it('guesses the name of a task another decorator changes before Celery sees it', () => {
    const graph = graphOf({
      'tasks.py': lines(APP, 'from elsewhere import timed', '@app.task', '@timed', 'def expire(): ...', '@timed', '@app.task', 'def count(): ...', '@app.task(name="orders.sum")', '@timed', 'def total(): ...'),
      'main.py': 'import tasks',
    });
    expect(tasksOf(graph)).toEqual(['orders.sum', 'tasks.count', 'tasks.expire ?']);
  });

  it('guesses the name of a task in a file that is run itself', () => {
    const graph = graphOf({ 'tasks.py': lines(APP, '@app.task', 'def expire(): ...', 'if __name__ == "__main__":', '    app.start()'), 'main.py': 'import tasks' });
    expect(tasksOf(graph)).toEqual(['tasks.expire ?']);
  });

  it('has a row, and no way in, where the name is made as the program runs', () => {
    const graph = graphOf({
      'main.py': lines('import os', APP, '@app.task(name=f"orders.{os.getpid()}")', 'def one(): ...', 'class Own(Celery):', '    def gen_task_name(self, name, module):', '        return "x." + name', 'own = Own("x")', '@own.task', 'def two(): ...'),
    });
    expect(tasksOf(graph)).toEqual([]);
    expect(rowsOf(graph)).toEqual(['one', 'two']);
  });

  it('notes the queue, by the task or by the routes, and draws no channel of it', () => {
    const graph = graphOf({ 'main.py': lines(APP, 'app.conf.task_routes = {"a": {"queue": "slow"}, "b.*": {"queue": "never"}}', '@app.task(name="a")', 'def one(): ...', '@app.task(name="b", queue="fast")', 'def two(): ...', '@app.task(name="b.c")', 'def three(): ...') });
    expect(graph.nodes.filter(({ kind }) => kind === 'task').map(({ meta }) => meta?.['queue'])).toEqual(['slow', 'fast', undefined]);
    expect(graph.nodes.filter(({ type }) => type === 'channel')).toEqual([]);
  });

  it('keeps nothing of the address of the broker', () => {
    expect(JSON.stringify(sent('def run():', '    expire.delay(1)'))).not.toMatch(/hunter2/);
  });
});

describe('who sends a task', () => {
  it.each([
    ['delay', 'expire.delay(1)', 'run -> tasks.expire'],
    ['apply_async', 'expire.apply_async((1,), countdown=5)', 'run -> tasks.expire'],
    ['through the module', 'tasks.count.delay()', 'run -> stock.count'],
    ['by its name', 'app.send_task("orders.expire", args=[1])', 'run ~> task:orders.expire'],
    ['by its own name', 'app.send_task(expire.name)', 'run ~> task:tasks.expire'],
    ['a signature that is sent', 'expire.s(1).delay()', 'run -> tasks.expire'],
    ['a signature by name that is sent', 'signature("orders.expire", args=(1,)).apply_async()', 'run ~> task:orders.expire'],
    ['a signature that is only made', 'return expire.si(1)', 'run -> tasks.expire ?'],
    ['a signature under a name', 'later = expire.s(1)\n    later.apply_async()', 'run -> tasks.expire'],
  ])('%s', (_what, line, expected) => {
    const graph = sent('def run():', `    ${line}`);
    expect({ sends: sendsOf(graph), rows: rowsOf(graph) }).toEqual({ sends: [expected], rows: [] });
  });

  it.each([
    ['a chain', 'chain(expire.s(1), count.si()).delay()'],
    ['a chain that is called', 'chain(expire.s(1), count.si())()'],
    ['a chain by a bar', '(expire.s(1) | count.si()).apply_async()'],
    ['a group over a loop', 'group([expire.s(each) for each in range(3)] + [count.si()]).delay()'],
    ['a chord', 'chord([expire.s(1)])(count.si())'],
    ['a chord with both', 'chord([expire.s(1)], count.si()).apply_async()'],
    ['a chain under a name', 'steps = chain(expire.s(1), count.si())\n    steps.delay()'],
    ['a callback', 'expire.apply_async((1,), link=count.si())'],
  ])('all of %s', (_what, line) => {
    const graph = sent('def run():', `    ${line}`);
    expect({ sends: sendsOf(graph), rows: rowsOf(graph) }).toEqual({ sends: ['run -> stock.count', 'run -> tasks.expire'], rows: [] });
  });

  it('draws the same sends as the producer of a task of nitro does', () => {
    const graph = sent('def run():', '    app.send_task("orders.expire", queue="slow")');
    expect(graph.nodes.find(({ type }) => type === 'producer')).toEqual({
      id: 'producer:stock#main.py:5:5',
      type: 'producer',
      label: 'task orders.expire',
      repo: 'stock',
      file: 'main.py',
      line: 5,
      kind: 'task',
      meta: { kind: 'task', adapter: 'celery', method: 'send_task', starts: 'task', confidence: 'static', queue: 'slow', reaches: ['task:orders.expire'] },
    });
  });

  it('leads to a task of the service by the edge the linker draws for one of another', () => {
    const graph = sent('def run():', '    expire.delay()');
    expect(graph.edges.find(({ to }) => to === 'entry:stock:task:tasks.expire')).toEqual({
      from: 'producer:stock#main.py:5:5',
      to: 'entry:stock:task:tasks.expire',
      type: 'calls',
      confidence: 'static',
      file: 'main.py',
      line: 5,
      meta: { via: 'deployed-name', reference: 'task:tasks.expire' },
    });
  });

  it('is each caller that says which task or which name', () => {
    const graph = sent('def by_name(name):', '    app.send_task(name)', 'def one():', '    by_name("a")', 'def two(name):', '    by_name(name)', 'def later(task):', '    task.delay()', 'def three():', '    later(expire)');
    expect(sendsOf(graph)).toEqual(['one ~> task:a ?', 'three -> tasks.expire ?']);
    expect(rowsOf(graph)).toEqual(['app.send_task(…)']);
  });

  it('has a row where the task or its name is not read', () => {
    const graph = sent('def run(name, jobs):', '    app.send_task(name)', '    jobs[name].delay()', 'expire.delay(1)');
    expect(sendsOf(graph)).toEqual(['run ~> - ?']);
    expect(rowsOf(graph)).toEqual(['app.send_task(…)', 'expire.delay(…)', 'jobs[…].delay(…)'].sort());
  });

  it('says nothing of a delay on anything else', () => {
    const graph = sent('class Timer:', '    def delay(self, by): ...', '    def s(self): ...', 'timer = Timer()', 'def helper(): ...', 'def run():', '    timer.delay(1)', '    timer.s()', '    Timer().send_task("a")');
    expect({ sends: sendsOf(graph), rows: rowsOf(graph) }).toEqual({ sends: [], rows: [] });
  });

  it('says nothing at all in a service without Celery', () => {
    const graph = graphOf({ 'main.py': lines('def run(job):', '    job.delay(1)', '    job.send_task("a")') });
    expect(graph.unresolved.filter(({ reason }) => reason === 'channel-dynamic')).toEqual([]);
  });
});

describe('what is sent by the clock', () => {
  const crons = (graph: RepoGraph): readonly unknown[] =>
    graph.nodes.filter(({ kind }) => kind === 'cron').map(({ label, meta, id }) => {
      const to = graph.edges.find(({ from }) => from === id)?.to;
      return [label, meta?.['schedule'] ?? meta?.['intervalMs'], to?.replace('entry:stock:task:', '') ?? (meta?.['reaches'] as readonly string[] | undefined)?.join()];
    });

  it('reads a schedule that is written out, however it is set', () => {
    const graph = graphOf({
      'tasks.py': lines(
        'from datetime import timedelta',
        'from celery.schedules import crontab',
        APP,
        '@app.task',
        'def expire(): ...',
        'app.conf.beat_schedule = {',
        '    "nightly": {"task": "tasks.expire", "schedule": crontab(minute=0, hour="3")},',
        '    "often": {"task": expire.name, "schedule": 30.0},',
        '    "away": {"task": "orders.count", "schedule": timedelta(minutes=5)},',
        '    "unsaid": {"task": "orders.count", "schedule": crontab(0, 3)},',
        '}',
        'app.conf.update(beat_schedule={"more": {"task": "a", "schedule": 1}})',
        'app.conf.beat_schedule["last"] = {"task": "b", "schedule": 2}',
      ),
      'main.py': 'import tasks',
    });
    expect(crons(graph)).toEqual(
      expect.arrayContaining([
        ['cron nightly', '0 3 * * *', 'tasks.expire'],
        ['cron often', 30000, 'tasks.expire'],
        ['cron away', 300000, 'task:orders.count'],
        ['cron unsaid', undefined, 'task:orders.count'],
        ['cron more', 1000, 'task:a'],
        ['cron last', 2000, 'task:b'],
      ]),
    );
    expect(crons(graph)).toHaveLength(6);
    expect(rowsOf(graph)).toEqual([]);
  });

  it('reads what is added once the application is ready', () => {
    const graph = sent('@app.on_after_configure.connect', 'def setup(sender, **kwargs):', '    sender.add_periodic_task(10.0, expire.s(1), name="every ten")', '    sender.add_periodic_task(60, count.s())', '    sender.add_periodic_task(5, kwargs["x"])', 'def other(sender):', '    sender.add_periodic_task(1, expire.s())');
    expect(crons(graph)).toEqual([['cron every ten', 10000, 'tasks.expire'], ['cron stock.count', 60000, 'stock.count']]);
    expect(rowsOf(graph)).toEqual(['sender.add_periodic_task(…)']);
  });

  it('keeps no password that stands where a name does', () => {
    const graph = graphOf({
      'main.py': lines(
        'import os',
        APP,
        'SLOW = "slow"',
        'app.conf.task_routes = {"a": {"queue": "amqp://shop:hunter2@rabbit"}, "b": {"queue": os.environ.get("BROKER_PASSWORD", "hunter2")}, "c": {"queue": SLOW}}',
        'app.conf.beat_schedule = {"redis://:hunter2@redis/0": {"task": "a", "schedule": 1.0}, os.getenv("BROKER_SASL", "hunter2"): {"task": "a", "schedule": 1.0}, "fine": {"task": "a", "schedule": 1.0}}',
        '@app.task(name="a")',
        'def one(): ...',
        '@app.task(name="b")',
        'def two(): ...',
        '@app.task(name="c")',
        'def three(): ...',
      ),
    });
    expect(JSON.stringify(graph)).not.toMatch(/hunter2/);
    expect(crons(graph)).toEqual([['cron fine', 1000, 'a']]);
    expect(rowsOf(graph)).toEqual(['beat_schedule', 'beat_schedule']);
    expect(graph.nodes.filter(({ kind }) => kind === 'task').map(({ meta }) => meta?.['queue'])).toEqual([undefined, undefined, 'slow']);
  });

  it('has a row for what is not written out', () => {
    const graph = graphOf({ 'main.py': lines('from elsewhere import SCHEDULE, one', APP, 'app.conf.beat_schedule = SCHEDULE', 'app.conf.beat_schedule = {"a": one, "b": {"task": one, "schedule": 1}}') });
    expect(crons(graph)).toEqual([]);
    expect(rowsOf(graph)).toEqual(['a', 'b', 'beat_schedule']);
  });
});
