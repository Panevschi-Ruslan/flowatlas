import { Project, SyntaxKind, type ArrowFunction, type ClassDeclaration } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { readTopicChoice, type TopicChoice } from './topic-choice.js';

/**
 * The choice a Kafka handler makes on the topic a message arrived on (P412),
 * read from a class whose `start` hands `run` the handler, or whose `dispatch`
 * is the handler.
 */
const choiceIn = (body: string, where: 'arrow' | 'dispatch' = 'arrow'): { choice: TopicChoice | undefined; owner: ClassDeclaration } => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
  const file = project.createSourceFile(
    'listener.ts',
    `interface Payload { topic: string; message: { value: string } }
const TOPIC = 'orders.cancelled';
declare const other: string;
export class Listener {
  ${body}
  onCreated(value: string): void {}
  onCancelled(value: string): void {}
  onAudit(value: string): void {}
}`,
  );
  const owner = file.getClassOrThrow('Listener');
  const fn =
    where === 'dispatch'
      ? owner.getMethodOrThrow('dispatch')
      : (owner.getDescendantsOfKind(SyntaxKind.ArrowFunction)[0] as ArrowFunction);
  return { choice: readTopicChoice(fn, owner), owner };
};

const summary = (choice: TopicChoice | undefined) => ({
  branches: choice?.branches.map((branch) => [branch.topics, branch.handler.kind === 'method' ? branch.handler.method.getName() : `fn ${branch.handler.fn.name}`]),
  unread: choice?.unread.map((each) => each.why),
});

describe('a choice on the topic', () => {
  it('reads a switch on a destructured topic, cases that fall through, a const case and a default', () => {
    const { choice } = choiceIn(`start(run: (handler: (payload: Payload) => Promise<void>) => void): void {
    run(async ({ topic, message }) => {
      switch (topic) {
        case 'orders.created':
        case 'orders.placed':
          this.onCreated(message.value);
          break;
        case TOPIC:
          await Promise.resolve(this.onCancelled(message.value));
          break;
        default:
          this.onAudit(message.value);
      }
    });
  }`);
    expect(summary(choice)).toEqual({
      branches: [
        [['orders.created', 'orders.placed'], 'onCreated'],
        [['orders.cancelled'], 'onCancelled'],
      ],
      unread: [],
    });
  });

  it('reads an if and its else ifs on payload.topic, with ||', () => {
    const { choice } = choiceIn(
      `dispatch(payload: Payload): void {
    if (payload.topic === 'audit') this.onAudit(payload.message.value);
    else if ('orders.created' === payload.topic || payload.topic == 'orders.placed') {
      this.onCreated(payload.message.value);
    } else {
      this.onCancelled(payload.message.value);
    }
  }`,
      'dispatch',
    );
    expect(summary(choice)).toEqual({ branches: [[['audit'], 'onAudit'], [['orders.created', 'orders.placed'], 'onCreated']], unread: [] });
  });

  it('reads the topic destructured or read off the payload in the body', () => {
    const destructured = choiceIn(
      `dispatch(payload: Payload): void {
    const { topic } = payload;
    if (topic === 'audit') this.onAudit(payload.message.value);
  }`,
      'dispatch',
    );
    expect(summary(destructured.choice).branches).toEqual([[['audit'], 'onAudit']]);
    const read = choiceIn(
      `dispatch(payload: Payload): void {
    const topic = payload.topic;
    switch (topic) { case 'audit': this.onAudit(payload.message.value); }
  }`,
      'dispatch',
    );
    expect(summary(read.choice).branches).toEqual([[['audit'], 'onAudit']]);
  });

  it('says what it does not read: a case not stated, a comparison not read, a branch calling no method', () => {
    const { choice } = choiceIn(
      `dispatch(payload: Payload): void {
    switch (payload.topic) {
      case other: this.onAudit(payload.message.value); break;
      case 'orders.created': console.log(payload.message.value); break;
    }
    if (payload.topic.startsWith('x') || payload.topic !== 'y') this.onAudit('');
  }`,
      'dispatch',
    );
    expect(summary(choice)).toEqual({
      branches: [],
      unread: [
        'the case is not a topic the code states',
        "the branch calls no method of the class and no function of the repository's own",
        'the condition compares the topic with something not read',
      ],
    });
  });

  it('is nothing where the handler chooses on something else', () => {
    const { choice } = choiceIn(
      `dispatch(payload: Payload): void {
    if (payload.message.value === 'x') this.onAudit('');
  }`,
      'dispatch',
    );
    expect(choice).toBeUndefined();
  });
});

describe('a choice on where the topic sits, and what a branch runs (R200)', () => {
  const BATCH = ['batch', 'topic'];

  it("reads a batch's topic at the path the description gives, destructured, read off, or nested in the parameter", () => {
    const arrow = choiceIn(`start(run: (handler: (payload: { batch: Payload }) => Promise<void>) => void): void {
    run(async ({ batch }) => {
      switch (batch.topic) {
        case 'orders.created': this.onCreated(''); break;
        case TOPIC: this.onCancelled(''); break;
      }
    });
  }`);
    expect(summary(readTopicChoice(arrow.owner.getDescendantsOfKind(SyntaxKind.ArrowFunction)[0] as ArrowFunction, arrow.owner, BATCH)).branches).toEqual([
      [['orders.created'], 'onCreated'],
      [['orders.cancelled'], 'onCancelled'],
    ]);
    // Read with the plain path, `batch.topic` is no topic.
    expect(arrow.choice).toBeUndefined();

    const read = choiceIn(
      `dispatch(payload: { batch: Payload }): void {
    if (payload.batch.topic === 'audit') this.onAudit('');
    const { batch: { topic } } = payload;
    if (topic === 'orders.created') this.onCreated('');
    const held = payload.batch;
    if (held.topic === 'orders.cancelled') this.onCancelled('');
  }`,
      'dispatch',
    );
    const fn = read.owner.getMethodOrThrow('dispatch');
    expect(summary(readTopicChoice(fn, read.owner, BATCH)).branches).toEqual([
      [['audit'], 'onAudit'],
      [['orders.created'], 'onCreated'],
      [['orders.cancelled'], 'onCancelled'],
    ]);
  });

  /** A project of two files: the handler's, and one its branches may import from. */
  const twoFiles = (handler: string) => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
    project.createSourceFile('handlers.ts', `export async function onRefunded(value: string): Promise<void> { void value; }\n`);
    return project.createSourceFile('listener.ts', `import { onRefunded } from './handlers';\n${handler}`);
  };

  it("reads a branch that runs a function of the repository's own, in the same file or imported, a method first where there is one", () => {
    const file = twoFiles(`interface Payload { topic: string; message: { value: string } }
async function onPaid(value: string): Promise<void> { void value; }
const onVoided = async (value: string): Promise<void> => { void value; };
export class Listener {
  dispatch({ topic, message }: Payload): void {
    switch (topic) {
      case 'paid': void onPaid(String(message.value)); break;
      case 'voided': void onVoided(message.value); this.onAudit(); break;
      case 'refunded': void onRefunded(message.value); break;
      case 'logged': console.log(message.value); break;
    }
  }
  onAudit(): void {}
}`);
    const owner = file.getClassOrThrow('Listener');
    expect(summary(readTopicChoice(owner.getMethodOrThrow('dispatch'), owner))).toEqual({
      branches: [
        [['paid'], 'fn onPaid'],
        [['voided'], 'onAudit'],
        [['refunded'], 'fn onRefunded'],
      ],
      unread: ["the branch calls no method of the class and no function of the repository's own"],
    });
  });

  it('reads a choice in a function no class holds, its branches functions', () => {
    const file = twoFiles(`interface Payload { topic: string; message: { value: string } }
async function onShipped(value: string): Promise<void> { void value; }
export const dispatch = async (payload: Payload): Promise<void> => {
  if (payload.topic === 'shipped') await onShipped(payload.message.value);
  else if (payload.topic === 'refunded') await onRefunded(payload.message.value);
  else if (payload.topic === 'lost') console.log(payload.message.value);
};`);
    const fn = file.getDescendantsOfKind(SyntaxKind.ArrowFunction)[0] as ArrowFunction;
    expect(summary(readTopicChoice(fn, undefined))).toEqual({
      branches: [
        [['shipped'], 'fn onShipped'],
        [['refunded'], 'fn onRefunded'],
      ],
      unread: ["the branch calls no function of the repository's own"],
    });
  });
});
