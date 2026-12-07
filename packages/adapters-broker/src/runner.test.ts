import { Node, Project, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { kafka } from './adapters/index.js';
import { runnerOf, type OwnFunctionOf, type RunnerReading } from './runner.js';

/**
 * Which `run` hands a Kafka subscription its handler (P412, R200): one in the
 * body that subscribes, as always; where that body holds none, one on the same
 * receiver anywhere it is known to be the same - a field of the class, a
 * variable, a factory called with nothing - and never one on another.
 */
const runner = kafka.subscriberPatterns?.[0]?.runner as NonNullable<NonNullable<typeof kafka.subscriberPatterns>[number]['runner']>;

const PRELUDE = `
interface Payload { topic: string }
interface Consumer { subscribe(s: { topic: string }): Promise<void>; run(c: { eachMessage?: (p: Payload) => Promise<void> }): Promise<void> }
declare function makeConsumer(): Consumer;
declare function consumerFor(group: string): Consumer;
`;

const fileOf = (text: string): SourceFile =>
  new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } }).createSourceFile('worker.ts', `${PRELUDE}${text}`);

/** The calls of the body around a node, as the reading hands them: its own, not those of functions nested in it. */
const bodyCalls = (at: CallExpression): CallExpression[] => {
  const body = at.getFirstAncestor((node) => Node.isMethodDeclaration(node) || Node.isFunctionDeclaration(node) || Node.isArrowFunction(node));
  return (body?.getDescendantsOfKind(SyntaxKind.CallExpression) ?? []).filter(
    (call) => call.getFirstAncestor((node) => Node.isMethodDeclaration(node) || Node.isFunctionDeclaration(node) || Node.isArrowFunction(node)) === body,
  );
};

/** The reading for the subscribe call on line `nth` (the nth one in the file), said in short. */
const readFor = (file: SourceFile, nth = 0, ownFunctionOf?: OwnFunctionOf): string => {
  const subscribe = file.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => call.getExpression().getText().endsWith('.subscribe'))[nth] as CallExpression;
  const reading: RunnerReading = runnerOf(subscribe, bodyCalls(subscribe), runner, ownFunctionOf);
  if (reading === undefined) return 'none';
  if ('several' in reading) return `several at ${reading.several.map((call) => call.getStartLineNumber()).join(', ')}`;
  if ('unread' in reading) return `unread at ${reading.unread.map((call) => call.getStartLineNumber()).join(', ')}`;
  if ('stopped' in reading) return `stopped after ${reading.stopped.functions} functions`;
  return `${reading.found.property}: ${reading.found.handler.getText().slice(0, 30)} at ${reading.found.call.getStartLineNumber()}`;
};

describe('the run a subscription is paired with', () => {
  it('is the one in the same body, on the receiver as written', () => {
    const file = fileOf(`export class Worker {
  constructor(private readonly consumer: Consumer, private readonly other: Consumer) {}
  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: 'a' });
    await this.other.run({ eachMessage: this.onOther });
    await this.consumer.run({ eachMessage: this.onA });
  }
  onA = async (): Promise<void> => {};
  onOther = async (): Promise<void> => {};
}`);
    expect(readFor(file)).toBe('eachMessage: this.onA at 11');
  });

  it("is one on the same field in another method of the class, never one on another class's field of that name", () => {
    const file = fileOf(`export class Worker {
  constructor(private readonly consumer: Consumer) {}
  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: 'a' });
  }
  private async listen(): Promise<void> {
    await this.consumer.run({ eachMessage: this.onA });
  }
  onA = async (): Promise<void> => {};
}
export class Other {
  constructor(private readonly consumer: Consumer) {}
  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: 'b' });
  }
}`);
    expect(readFor(file, 0)).toBe('eachMessage: this.onA at 12');
    expect(readFor(file, 1)).toBe('none');
  });

  it('is one on the same variable in another function, or on what the same factory answers called with nothing', () => {
    const file = fileOf(`const consumer = makeConsumer();
const handle = async (): Promise<void> => {};
export async function subscribeAll(): Promise<void> {
  await consumer.subscribe({ topic: 'a' });
}
export async function runAll(): Promise<void> {
  await consumer.run({ eachMessage: handle });
}
export class Held {
  private held = makeConsumer();
  consumerOf(): Consumer { return this.held; }
  async start(): Promise<void> {
    await this.consumerOf().subscribe({ topic: 'b' });
  }
  async listen(): Promise<void> {
    await this.consumerOf().run({ eachMessage: handle });
  }
}`);
    expect(readFor(file, 0)).toBe('eachMessage: handle at 12');
    expect(readFor(file, 1)).toBe('eachMessage: handle at 21');
  });

  it('is none taken where two runs elsewhere hand the receiver a handler, and none where no run is read', () => {
    const file = fileOf(`export class Worker {
  constructor(private readonly consumer: Consumer) {}
  async start(): Promise<void> {
    await this.consumer.subscribe({ topic: 'a' });
  }
  async one(): Promise<void> { await this.consumer.run({ eachMessage: async () => {} }); }
  async two(): Promise<void> { await this.consumer.run({ eachMessage: async () => {} }); }
}
export async function lonely(consumer: Consumer): Promise<void> {
  await consumer.subscribe({ topic: 'b' });
}
export async function built(): Promise<void> {
  await consumerFor('c').subscribe({ topic: 'c' });
}
export async function runBuilt(): Promise<void> {
  await consumerFor('c').run({ eachMessage: async () => {} });
}`);
    expect(readFor(file, 0)).toBe('several at 11, 12');
    expect(readFor(file, 1)).toBe('none');
    // A consumer made with its own settings where it subscribes is no receiver another call can be known to share.
    expect(readFor(file, 2)).toBe('none');
  });

  it('says a run in the body whose options are not written in place, and takes none elsewhere for it', () => {
    const file = fileOf(`export class Worker {
  constructor(private readonly consumer: Consumer) {}
  async start(config: { eachMessage: () => Promise<void> }): Promise<void> {
    await this.consumer.subscribe({ topic: 'a' });
    await this.consumer.run(config);
  }
  async other(): Promise<void> { await this.consumer.run({ eachMessage: async () => {} }); }
}`);
    expect(readFor(file)).toBe('unread at 10');
  });

  /** A function of the module by its name, as the broker reading names one. */
  const ownFunctionOf: OwnFunctionOf = (call) => {
    const callee = call.getExpression();
    const declaration = Node.isIdentifier(callee) ? callee.getSymbol()?.getDeclarations()[0] : undefined;
    if (declaration === undefined || !Node.isFunctionDeclaration(declaration)) return undefined;
    const body = declaration.getBody();
    return body === undefined ? undefined : { parameters: declaration.getParameters(), body };
  };

  it('follows a consumer handed to a function of the repository one step, to a run on that parameter (R207)', () => {
    const file = fileOf(`async function startRun(c: Consumer): Promise<void> {
  await c.run({ eachMessage: onPaid });
}
async function relay(c: Consumer): Promise<void> { await startRun(c); }
async function onPaid(): Promise<void> {}
export async function payments(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'a' });
  await startRun(consumer);
}
export async function refunds(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'b' });
  await relay(consumer);
}`);
    expect(readFor(file, 0, ownFunctionOf)).toBe('eachMessage: onPaid at 7');
    // Two steps away is followed too (R211).
    expect(readFor(file, 1, ownFunctionOf)).toBe('eachMessage: onPaid at 7');
    // Without a way to name the function, nothing is followed.
    expect(readFor(file, 0)).toBe('none');
  });

  it('follows a consumer as far as functions of the repository hand it on, and stops at a recursion (R211)', () => {
    const file = fileOf(`async function runAll(c: Consumer): Promise<void> {
  await c.run({ eachMessage: onPaid });
}
async function prepare(c: Consumer): Promise<void> { await runAll(c); }
async function relay(c: Consumer, again: boolean): Promise<void> { if (again) await relay(c, false); await prepare(c); }
async function onPaid(): Promise<void> {}
async function loop(c: Consumer): Promise<void> { await spin(c); }
async function spin(c: Consumer): Promise<void> { await loop(c); }
export async function payments(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'a' });
  await relay(consumer, true);
}
export async function refunds(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'b' });
  await loop(consumer);
}`);
    expect(readFor(file, 0, ownFunctionOf)).toBe('eachMessage: onPaid at 7');
    // Two functions handing it to each other: each read once, and nothing found.
    expect(readFor(file, 1, ownFunctionOf)).toBe('none');
  });

  it('goes up through the callers of a subscription on a parameter, then down into what they hand it to, never back up a function it went down into (R211)', () => {
    const file = fileOf(`async function subscribeTo(consumer: Consumer): Promise<void> {
  await consumer.subscribe({ topic: 'a' });
}
async function wire(consumer: Consumer): Promise<void> { await subscribeTo(consumer); }
async function runIt(c: Consumer): Promise<void> {
  await c.run({ eachMessage: onA });
}
async function onA(): Promise<void> {}
export async function start(): Promise<void> {
  const consumer = makeConsumer();
  await wire(consumer);
  await runIt(consumer);
}
async function onB(): Promise<void> {}
async function track(c: Consumer): Promise<void> { void c; }
export async function listenOnly(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'b' });
  await track(consumer);
}
export async function other(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.run({ eachMessage: onB });
  await track(consumer);
}`);
    expect(readFor(file, 0, ownFunctionOf)).toBe('eachMessage: onA at 11');
    // Down into track, never up to the consumer another caller hands it.
    expect(readFor(file, 1, ownFunctionOf)).toBe('none');
  });

  it('keeps several runs found along the way as several (R211)', () => {
    const file = fileOf(`async function first(c: Consumer): Promise<void> { await c.run({ eachMessage: onA }); }
async function second(c: Consumer): Promise<void> { await c.run({ eachMessage: onB }); }
async function both(c: Consumer): Promise<void> { await first(c); await second(c); }
async function onA(): Promise<void> {}
async function onB(): Promise<void> {}
export async function start(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'a' });
  await both(consumer);
}`);
    expect(readFor(file, 0, ownFunctionOf)).toBe('several at 6, 7');
  });

  it('says how far it looked where the walk stops at its bound (R211)', () => {
    // Forty functions each holding two hundred calls, handing the consumer on: more than the walk reads.
    const busy = Array.from({ length: 200 }, () => 'noop();').join(' ');
    const chain = Array.from({ length: 40 }, (_, index) => `async function step${index}(c: Consumer): Promise<void> { ${busy} await step${index + 1}(c); }`).join('\n');
    const file = fileOf(`declare function noop(): void;
${chain}
async function step40(c: Consumer): Promise<void> { await c.run({ eachMessage: async () => {} }); }
export async function start(): Promise<void> {
  const consumer = makeConsumer();
  await consumer.subscribe({ topic: 'a' });
  await step0(consumer);
}`);
    expect(readFor(file, 0, ownFunctionOf)).toMatch(/^stopped after 2\d functions$/);
  });

  it('follows a subscription on a parameter to the run its caller makes on what it hands in (R207)', () => {
    const file = fileOf(`async function subscribeTo(consumer: Consumer): Promise<void> {
  await consumer.subscribe({ topic: 'a' });
}
async function onA(): Promise<void> {}
export async function start(): Promise<void> {
  const consumer = makeConsumer();
  await subscribeTo(consumer);
  await consumer.run({ eachMessage: onA });
}`);
    expect(readFor(file, 0, ownFunctionOf)).toBe('eachMessage: onA at 13');
  });
});
