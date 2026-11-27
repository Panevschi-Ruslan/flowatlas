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
  branches: choice?.branches.map((branch) => [branch.topics, branch.handler.getName()]),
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
      unread: ['the case is not a topic the code states', 'the branch calls no method of the class', 'the condition compares the topic with something not read'],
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
