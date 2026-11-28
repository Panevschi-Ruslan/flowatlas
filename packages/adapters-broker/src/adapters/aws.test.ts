import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bucketChannel, changesChannel, eventChannel, queueChannel, topicChannel } from '@flowatlas/aws';
import { parseConfig, type CallPattern } from '@flowatlas/core';
import { Node, Project, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { afterAll, describe, expect, it } from 'vitest';
import { appliesAt, readAddress } from '../address.js';
import { functionEvidence, methodMatches, receiverEvidence, type ReceiverEvidence } from '../call-site.js';
import { isResolved } from '../channel-name.js';
import { awsBrokerAdapters } from './aws.js';
import { createCustomBrokerAdapter } from './index.js';
import type { BrokerSpec } from './types.js';

/**
 * The SDK's clients, declared the way their packages declare them, as far as a
 * call is concerned. Installed in an in-memory `node_modules`, so a receiver's
 * package is the checker's answer; left out, it is the source's.
 */
const STUBS: Record<string, string> = {
  '@aws-sdk/client-eventbridge': `
export declare class PutEventsCommand { constructor(input: { Entries: { EventBusName?: string; Source?: string; DetailType?: string; Detail?: string }[] }); }
export declare class EventBridgeClient { constructor(config: object); send(command: unknown): Promise<unknown>; }
export declare class EventBridge extends EventBridgeClient { putEvents(input: { Entries: object[] }): Promise<unknown>; }`,
  '@aws-sdk/client-sqs': `
export declare class SendMessageCommand { constructor(input: { QueueUrl?: string; MessageBody?: string }); }
export declare class SendMessageBatchCommand { constructor(input: { QueueUrl?: string; Entries: { Id: string; MessageBody?: string }[] }); }
export declare class ReceiveMessageCommand { constructor(input: { QueueUrl?: string }); }
export declare class SQSClient { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/client-sns': `
export declare class PublishCommand { constructor(input: { TopicArn?: string; Message?: string }); }
export declare class PublishBatchCommand { constructor(input: { TopicArn?: string; PublishBatchRequestEntries: { Id: string; Message?: string }[] }); }
export declare class SNSClient { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/client-sfn': `
export declare class StartExecutionCommand { constructor(input: { stateMachineArn?: string; input?: string }); }
export declare class SendTaskSuccessCommand { constructor(input: { taskToken?: string; output?: string }); }
export declare class DescribeExecutionCommand { constructor(input: { executionArn?: string }); }
export declare class SFNClient { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/client-lambda': `
export declare class InvokeCommand { constructor(input: { FunctionName?: string; InvocationType?: string; Payload?: Uint8Array }); }
export declare class LambdaClient { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/client-s3': `
export declare class PutObjectCommand { constructor(input: { Bucket?: string; Key?: string; Body?: string }); }
export declare class DeleteObjectsCommand { constructor(input: { Bucket?: string; Delete: { Objects: { Key?: string }[] } }); }
export declare class GetObjectCommand { constructor(input: { Bucket?: string; Key?: string }); }
export declare class S3Client { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/lib-storage': `
export declare class Upload { constructor(options: { client: unknown; params: { Bucket?: string; Key?: string; Body?: string } }); done(): Promise<unknown>; }`,
  '@aws-sdk/s3-request-presigner': `
export declare function getSignedUrl(client: unknown, command: unknown, options?: object): Promise<string>;`,
  '@aws-sdk/client-dynamodb': `
export declare class PutItemCommand { constructor(input: { TableName?: string; Item?: object }); }
export declare class GetItemCommand { constructor(input: { TableName?: string; Key?: object }); }
export declare class BatchWriteItemCommand { constructor(input: { RequestItems: Record<string, object[]> }); }
export declare class TransactWriteItemsCommand { constructor(input: { TransactItems: { ConditionCheck?: { TableName: string }; Put?: { TableName: string }; Update?: { TableName: string }; Delete?: { TableName: string } }[] }); }
export declare class DynamoDBClient { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/lib-dynamodb': `
export declare class PutCommand { constructor(input: { TableName?: string; Item?: object }); }
export declare class DynamoDBDocumentClient { static from(client: unknown): DynamoDBDocumentClient; send(command: unknown): Promise<unknown>; }`,
  '@aws-sdk/client-kinesis': `
export declare class PutRecordCommand { constructor(input: { StreamName?: string; StreamARN?: string; Data?: Uint8Array; PartitionKey: string }); }
export declare class KinesisClient { constructor(config: object); send(command: unknown): Promise<unknown>; }`,
  'aws-sdk': `
declare class Request<T> { promise(): Promise<T>; }
export declare class S3 { upload(input: { Bucket: string; Key: string; Body?: string }): Request<unknown>; }
export declare class SQS { sendMessage(input: { QueueUrl: string; MessageBody: string }): Request<unknown>; }
export declare class SNS { publish(input: { TopicArn?: string; Message: string }): Request<unknown>; }
export declare class StepFunctions { startExecution(input: { stateMachineArn: string; input?: string }): Request<unknown>; }
export declare namespace DynamoDB { class DocumentClient { update(input: { TableName: string; Key: object }): Request<unknown>; } }
declare const AWS: { SQS: typeof SQS; SNS: typeof SNS; StepFunctions: typeof StepFunctions; DynamoDB: typeof DynamoDB };
export default AWS;`,
};

const project = (installed: boolean, source: string): SourceFile => {
  const files = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { esModuleInterop: true, strict: true },
  });
  if (installed) {
    for (const [name, declarations] of Object.entries(STUBS)) {
      files.createSourceFile(
        `/node_modules/${name}/package.json`,
        JSON.stringify({ name, version: '0.0.0', types: 'index.d.ts' }),
      );
      files.createSourceFile(`/node_modules/${name}/index.d.ts`, declarations);
    }
  }
  return files.createSourceFile('/src/a.ts', `declare const process: { env: Record<string, string | undefined> };\n${source}`);
};

interface Read {
  readonly adapter: string;
  readonly kind?: string;
  readonly recorded?: string[];
  readonly evidence: ReceiverEvidence;
  readonly names: string[];
  readonly payloads: (string | undefined)[];
  readonly starts?: CallPattern['starts'];
  readonly whereDeclared?: boolean;
}

/** What the descriptions read at the one call to `method`: the pattern the pass would take, and its addresses. */
const readCall = (file: SourceFile, method: string, specs: readonly BrokerSpec[] = awsBrokerAdapters): Read | undefined => {
  const call = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((each) => Node.isPropertyAccessExpression(each.getExpression()) && each.getExpression().getText().endsWith(`.${method}`)) as
    | CallExpression
    | undefined;
  if (call === undefined) throw new Error(`no .${method}()`);
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) throw new Error('not a method call');
  for (const spec of specs) {
    for (const pattern of spec.producerPatterns as CallPattern[]) {
      if (!methodMatches(callee.getName(), pattern.method)) continue;
      const evidence = receiverEvidence(callee.getExpression(), pattern);
      if (evidence === undefined || !appliesAt(call, pattern)) continue;
      const elements = readAddress(
        call,
        pattern.address ?? [{ at: pattern.channel ?? [] }],
        pattern.payload,
        {},
        parseConfig({}),
        call.getText(),
      );
      const key = pattern.recorded?.['Key'];
      const recorded = key === undefined ? undefined : readAddress(call, [{ at: key }], undefined, {}, parseConfig({}), '');
      return {
        adapter: spec.name,
        ...(key === undefined ? {} : { kind: pattern.kind }),
        ...(recorded === undefined ? {} : { recorded: recorded.flatMap((element) => (isResolved(element.resolution) ? [...element.resolution.names] : [])) }),
        evidence,
        names: elements.flatMap((element) => (isResolved(element.resolution) ? [...element.resolution.names] : [])),
        payloads: elements.map((element) => element.payload?.getText()),
        ...(pattern.starts === undefined ? {} : { starts: pattern.starts }),
        ...(pattern.whereDeclared === undefined ? {} : { whereDeclared: pattern.whereDeclared }),
        ...(pattern.batch === undefined ? {} : { batch: pattern.batch }),
      };
    }
  }
  return undefined;
};

describe('a command sent to a client', () => {
  it('reads every entry of a PutEvents as an event of its own, on its own bus', () => {
    const file = project(
      true,
      `import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
declare const hold: { holdId: string };
const events = new EventBridgeClient({});
const command = new PutEventsCommand({ Entries: [
  { Source: 'library.holds', DetailType: 'HoldPlaced', Detail: JSON.stringify(hold) },
  { EventBusName: 'arn:aws:events:eu-west-1:111122223333:event-bus/library', Source: 'library.holds', DetailType: 'HoldQueued' },
] });
events.send(command);`,
    );
    expect(readCall(file, 'send')).toEqual({
      adapter: 'aws-eventbridge',
      evidence: 'checked',
      names: [eventChannel(undefined, 'library.holds', 'HoldPlaced'), eventChannel('library', 'library.holds', 'HoldQueued')],
      payloads: ['hold', undefined],
      // Many events in one round trip (P89).
      batch: true,
    });
  });

  it('reads a queue by the name inside its URL', () => {
    const file = project(
      true,
      `import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
const sqs = new SQSClient({});
sqs.send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/returns', MessageBody: JSON.stringify({ itemId: 'a' }) }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ adapter: 'aws-sqs', names: [queueChannel('returns')] });
    expect(readCall(file, 'send')).not.toHaveProperty('batch');
  });

  it('reads a batch to one queue as one address carrying the first entry', () => {
    const file = project(
      true,
      `import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
declare const a: { itemId: string };
const sqs = new SQSClient({});
sqs.send(new SendMessageBatchCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/returns', Entries: [{ Id: '1', MessageBody: JSON.stringify(a) }] }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ names: [queueChannel('returns')], payloads: ['a'], batch: true });
  });

  it('reads a topic by the name inside its ARN', () => {
    const file = project(
      true,
      `import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
const sns = new SNSClient({});
sns.send(new PublishCommand({ TopicArn: 'arn:aws:sns:eu-west-1:111122223333:borrower-notifications', Message: 'due' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ adapter: 'aws-sns', names: [topicChannel('borrower-notifications')] });
  });

  // Receiving goes through the same `send`. It is another operation, not a
  // publish whose queue could not be read, so nothing describes it.
  it('reads nothing at a command that does not publish', () => {
    const file = project(
      true,
      `import { ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
const sqs = new SQSClient({});
sqs.send(new ReceiveMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/returns' }));`,
    );
    expect(readCall(file, 'send')).toBeUndefined();
  });

  it('reads nothing at a send of a class this repository declares', () => {
    const file = project(
      true,
      `class SendMessageCommand { constructor(readonly input: { QueueUrl: string }) {} }
class Mailer { send(message: SendMessageCommand): void {} }
new Mailer().send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/returns' }));`,
    );
    expect(readCall(file, 'send')).toBeUndefined();
  });
});

describe('a client whose methods take the input', () => {
  it('reads the aggregated client of version 3', () => {
    const file = project(
      true,
      `import { EventBridge } from '@aws-sdk/client-eventbridge';
new EventBridge({}).putEvents({ Entries: [{ Source: 'library.loans', DetailType: 'LoanRenewed' }] });`,
    );
    expect(readCall(file, 'putEvents')).toMatchObject({
      names: [eventChannel(undefined, 'library.loans', 'LoanRenewed')],
    });
  });

  it('reads version 2, with promise() after it', () => {
    const file = project(
      true,
      `import AWS from 'aws-sdk';
const sqs = new AWS.SQS();
sqs.sendMessage({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/reminders', MessageBody: '{}' }).promise();`,
    );
    expect(readCall(file, 'sendMessage')).toMatchObject({ adapter: 'aws-sqs', evidence: 'checked', names: [queueChannel('reminders')] });
  });
});

/**
 * A fresh clone: nothing installed, every client `any` to the checker, and the
 * import beside the construction the only statement of what it is.
 */
describe('a client of a package that is not installed', () => {
  it('is read from its construction and its import, and says so', () => {
    const file = project(
      false,
      `import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
const sns = new SNSClient({});
sns.send(new PublishCommand({ TopicArn: 'arn:aws:sns:eu-west-1:111122223333:withdrawals', Message: 'gone' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ evidence: 'stated', names: [topicChannel('withdrawals')] });
  });

  it('is read from a class property and from a namespace import of version 2', () => {
    const file = project(
      false,
      `import * as AWS from 'aws-sdk';
class Notices {
  private readonly sns = new AWS.SNS();
  withdraw() { return this.sns.publish({ TopicArn: 'arn:aws:sns:eu-west-1:111122223333:withdrawals', Message: 'gone' }).promise(); }
}`,
    );
    expect(readCall(file, 'publish')).toMatchObject({ adapter: 'aws-sns', evidence: 'stated', names: [topicChannel('withdrawals')] });
  });

  it('is read from a parameter annotated with the client', () => {
    const file = project(
      false,
      `import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
export const queue = (sqs: SQSClient) => sqs.send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/shelving', MessageBody: '{}' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ evidence: 'stated', names: [queueChannel('shelving')] });
  });

  it('is read under the name the package exports it by', () => {
    const file = project(
      false,
      `import { SendMessageCommand, SQSClient as Queue } from '@aws-sdk/client-sqs';
new Queue({}).send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/shelving', MessageBody: '{}' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ evidence: 'stated', names: [queueChannel('shelving')] });
  });

  it('is read through an import from another module of the repository', () => {
    const file = project(
      false,
      `import { PublishCommand } from '@aws-sdk/client-sns';
import { sns } from './clients';
sns.send(new PublishCommand({ TopicArn: 'arn:aws:sns:eu-west-1:111122223333:withdrawals', Message: 'gone' }));`,
    );
    file
      .getProject()
      .createSourceFile('/src/clients.ts', `import { SNSClient } from '@aws-sdk/client-sns';\nexport const sns = new SNSClient({});`);
    expect(readCall(file, 'send')).toMatchObject({ evidence: 'stated', names: [topicChannel('withdrawals')] });
  });

  it('is not read from a client that names no package', () => {
    const file = project(
      false,
      `declare const sqs: any;
sqs.send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/shelving' }));`,
    );
    expect(readCall(file, 'send')).toBeUndefined();
  });
});

/**
 * The SDK described the way a person would describe it, through the schema
 * that validates a configuration: the same locators, the same parts, the same
 * channel. What a person cannot say is which package the client is from, so
 * the class's name alone identifies it.
 */
describe('the same operation described in configuration', () => {
  it('reads the channel the built-in description reads', () => {
    const described = createCustomBrokerAdapter(
      parseConfig({
        adapters: {
          broker: {
            custom: [
              {
                name: 'queues',
                channelKind: 'queue',
                producers: [
                  {
                    receiverType: 'SQSClient',
                    method: 'send',
                    address: [
                      { literal: 'sqs' },
                      {
                        at: [{ kind: 'constructed-argument-path', class: 'SendMessageCommand', path: ['QueueUrl'] }],
                        forms: ['^https?://[^/]+/[^/]+/([^/?#]+)/?$'],
                      },
                    ],
                    payload: [{ kind: 'constructed-argument-path', class: 'SendMessageCommand', path: ['MessageBody'] }],
                    kind: 'message',
                  },
                ],
              },
            ],
          },
        },
      }).adapters.broker.custom[0]!,
    );
    const source = `import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
declare const item: { itemId: string };
new SQSClient({}).send(new SendMessageCommand({ QueueUrl: 'https://sqs.eu-west-1.amazonaws.com/111122223333/returns', MessageBody: JSON.stringify(item) }));`;
    const builtIn = readCall(project(true, source), 'send');
    const fromConfiguration = readCall(project(true, source), 'send', [described]);
    expect(fromConfiguration?.names).toEqual(builtIn?.names);
    expect(fromConfiguration?.payloads).toEqual(['item']);
  });

  // The wrapper written as a function: the command is built by the caller and
  // handed over, so the call of the function is where the channel is written.
  it('reads a helper function by the name it is declared with', () => {
    const described = createCustomBrokerAdapter(
      parseConfig({
        adapters: {
          broker: {
            custom: [
              {
                name: 'helpers',
                producers: [
                  {
                    function: 'publishEvent',
                    address: [
                      { literal: 'eventbridge' },
                      {
                        at: [{ kind: 'constructed-argument-path', class: 'PutEventsCommand', path: ['Entries', '*', 'EventBusName'] }],
                        absent: 'default',
                      },
                      { at: [{ kind: 'constructed-argument-path', class: 'PutEventsCommand', path: ['Entries', '*', 'Source'] }] },
                      { at: [{ kind: 'constructed-argument-path', class: 'PutEventsCommand', path: ['Entries', '*', 'DetailType'] }] },
                    ],
                  },
                ],
              },
            ],
          },
        },
      }).adapters.broker.custom[0]!,
    );
    const file = project(
      false,
      `import { PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { publishEvent as publish } from './publish';
publish(new PutEventsCommand({ Entries: [{ Source: 'library.holds', DetailType: 'HoldCancelled' }] }));`,
    );
    file.getProject().createSourceFile('/src/publish.ts', `export const publishEvent = async (command: unknown) => command;`);
    const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'publish');
    const [pattern] = described.producerPatterns;
    expect(pattern?.calledAs).toBe('function');
    expect(functionEvidence(call!.getExpression(), pattern!.method)).toBe('checked');
    const [element] = readAddress(call!, pattern!.address ?? [], undefined, {}, parseConfig({}), '');
    expect(element?.resolution).toMatchObject({ names: [eventChannel(undefined, 'library.holds', 'HoldCancelled')] });
  });

  it('refuses a producer that is both a function and a method', () => {
    expect(() =>
      parseConfig({
        adapters: { broker: { custom: [{ name: 'x', producers: [{ function: 'f', receiverType: 'R', method: 'm' }] }] } },
      }),
    ).toThrow(/either a function/);
  });

  it('refuses a producer that names neither', () => {
    expect(() =>
      parseConfig({ adapters: { broker: { custom: [{ name: 'x', producers: [{ method: 'm' }] }] } } }),
    ).toThrow(/receiverType/);
  });

  it('refuses a form that is not a regular expression', () => {
    expect(() =>
      parseConfig({
        adapters: {
          broker: {
            custom: [
              {
                name: 'queues',
                producers: [{ receiverType: 'Q', method: 'send', address: [{ at: [{ kind: 'argument', index: 0 }], forms: ['('] }] }],
              },
            ],
          },
        },
      }),
    ).toThrow(/regular expression/);
  });
});

describe('an operation that starts something by its deployed name', () => {
  it('reads a state machine by the name inside its ARN, as a workflow to start', () => {
    const file = project(
      true,
      `import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
const sfn = new SFNClient({});
sfn.send(new StartExecutionCommand({ stateMachineArn: 'arn:aws:states:eu-west-1:111122223333:stateMachine:loan-approval', input: '{}' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ adapter: 'aws-stepfunctions', names: ['loan-approval'], starts: { entry: 'workflow' } });
  });

  it('reads a function by its name, its alias dropped, and says where the call says whether it waits', () => {
    const file = project(
      true,
      `import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
const lambda = new LambdaClient({});
lambda.send(new InvokeCommand({ FunctionName: 'notify-borrower:live', InvocationType: 'Event' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({
      adapter: 'aws-lambda-invoke',
      names: ['notify-borrower'],
      starts: { entry: 'invoke', kindAt: { kinds: { Event: 'invoke-async' } } },
    });
  });

  it('reads version 2, where Step Functions is a class of another name', () => {
    const file = project(
      true,
      `import AWS from 'aws-sdk';
new AWS.StepFunctions().startExecution({ stateMachineArn: 'arn:aws:states:eu-west-1:111122223333:stateMachine:loan-approval' }).promise();`,
    );
    expect(readCall(file, 'startExecution')).toMatchObject({ adapter: 'aws-stepfunctions', evidence: 'checked', names: ['loan-approval'] });
  });

  it('reads an answer to a waiting task as resuming, and nothing at a command that neither starts nor resumes', () => {
    const answered = project(
      true,
      `import { SFNClient, SendTaskSuccessCommand } from '@aws-sdk/client-sfn';
declare const token: string;
new SFNClient({}).send(new SendTaskSuccessCommand({ taskToken: token, output: '{}' }));`,
    );
    expect(readCall(answered, 'send')?.starts).toEqual({ entry: 'workflow', resumes: true });
    const described = project(
      true,
      `import { DescribeExecutionCommand, SFNClient } from '@aws-sdk/client-sfn';
new SFNClient({}).send(new DescribeExecutionCommand({ executionArn: 'x' }));`,
    );
    expect(readCall(described, 'send')).toBeUndefined();
  });
});

describe('a write to a bucket (P52)', () => {
  it('reads PutObject as the event it fires on the bucket, with the key it writes and no message', () => {
    const file = project(
      true,
      `import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
declare const isbn: string;
const s3 = new S3Client({});
s3.send(new PutObjectCommand({ Bucket: 'arn:aws:s3:::library-covers', Key: \`incoming/\${isbn}.png\`, Body: 'x' }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({
      adapter: 'aws-s3',
      kind: 's3:ObjectCreated:Put',
      names: [bucketChannel('library-covers')],
      recorded: ['incoming/${…}.png'],
      payloads: [undefined],
    });
  });

  it('reads every key a DeleteObjects removes, and nothing at a read', () => {
    const file = project(
      true,
      `import { DeleteObjectsCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
const s3 = new S3Client({});
s3.send(new DeleteObjectsCommand({ Bucket: 'library-covers', Delete: { Objects: [{ Key: 'a.png' }, { Key: 'b.png' }] } }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ kind: 's3:ObjectRemoved:Delete', names: [bucketChannel('library-covers')], recorded: ['a.png', 'b.png'] });
    const read = project(
      true,
      `import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
new S3Client({}).send(new GetObjectCommand({ Bucket: 'library-covers', Key: 'a.png' }));`,
    );
    expect(readCall(read, 'send')).toBeUndefined();
  });

  it("reads version 2's upload, and lib-storage's Upload where it is made, as either kind of creation", () => {
    const v2 = project(
      true,
      `import AWS from 'aws-sdk';
const s3 = new AWS.S3();
s3.upload({ Bucket: 'library-covers', Key: 'covers/a.png' }).promise();`,
    );
    expect(readCall(v2, 'upload')).toMatchObject({ kind: 's3:ObjectCreated:*', names: [bucketChannel('library-covers')], recorded: ['covers/a.png'] });
    const storage = project(
      true,
      `import { Upload } from '@aws-sdk/lib-storage';
const upload = new Upload({ client: {}, params: { Bucket: process.env.COVERS_BUCKET, Key: 'thumbnails/a.png' } });
upload.done();`,
    );
    const call = storage.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'upload.done') as CallExpression;
    const pattern = awsBrokerAdapters.flatMap((spec) => spec.producerPatterns).find((each) => each.method === 'done') as CallPattern;
    expect(receiverEvidence((call.getExpression() as never as { getExpression(): Node }).getExpression(), pattern)).toBe('checked');
    const [element] = readAddress(call, pattern.address ?? [], undefined, {}, parseConfig({}), '');
    expect(element?.awaiting).toEqual(['s3', expect.objectContaining({ environment: 'COVERS_BUCKET' })]);
  });

  it('reads a URL signed for a PutObjectCommand as a guess, the browser being what writes', () => {
    const file = project(
      true,
      `import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
getSignedUrl(new S3Client({}), new PutObjectCommand({ Bucket: 'library-covers', Key: 'incoming/a.png' }));`,
    );
    const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'getSignedUrl') as CallExpression;
    const pattern = awsBrokerAdapters.flatMap((spec) => spec.producerPatterns).find((each) => each.method === 'getSignedUrl') as CallPattern;
    expect(pattern).toMatchObject({ calledAs: 'function', module: '@aws-sdk/s3-request-presigner', guessed: 'presigned', payload: [] });
    expect(appliesAt(call, pattern)).toBe(true);
    const [element] = readAddress(call, pattern.address ?? [], undefined, {}, parseConfig({}), '');
    expect(element?.resolution).toMatchObject({ names: [bucketChannel('library-covers')] });
  });
});

describe('a write to a table or a record put on a stream (P51)', () => {
  it('reads a table by its name or its ARN, as a write only where its stream is declared', () => {
    const file = project(
      true,
      `import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
declare const order: { orderId: { S: string } };
new DynamoDBClient({}).send(new PutItemCommand({ TableName: 'arn:aws:dynamodb:eu-west-1:111122223333:table/shop-orders', Item: order }));`,
    );
    expect(readCall(file, 'send')).toEqual({
      adapter: 'aws-dynamodb',
      evidence: 'checked',
      names: [changesChannel('table', 'shop-orders')],
      payloads: ['order'],
      whereDeclared: true,
    });
  });

  it('reads a batch by the table each of its keys names, written or computed', () => {
    const file = project(
      true,
      `import { BatchWriteItemCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
const CARTS = 'shop-carts';
new DynamoDBClient({}).send(new BatchWriteItemCommand({ RequestItems: { 'shop-orders': [], [CARTS]: [] } }));`,
    );
    expect(readCall(file, 'send')?.names).toEqual([changesChannel('table', 'shop-orders'), changesChannel('table', 'shop-carts')]);
  });

  it('reads a key written as a bare word or a shorthand property as the table it names (P55)', () => {
    const file = project(
      true,
      `import { BatchWriteItemCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
const audit: object[] = [];
new DynamoDBClient({}).send(new BatchWriteItemCommand({ RequestItems: { orders: [], audit } }));`,
    );
    expect(readCall(file, 'send')?.names).toEqual([changesChannel('table', 'orders'), changesChannel('table', 'audit')]);
  });

  it('reads no table and no row for a condition a transaction checks (P55)', () => {
    const file = project(
      true,
      `import { DynamoDBClient, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
new DynamoDBClient({}).send(new TransactWriteItemsCommand({ TransactItems: [{ ConditionCheck: { TableName: 'shop-carts' } }, { Put: { TableName: 'shop-orders' } }] }));`,
    );
    expect(readCall(file, 'send')).toMatchObject({ names: [changesChannel('table', 'shop-orders')] });
    expect(readCall(file, 'send')?.payloads).toHaveLength(1);
  });

  it('reads a transaction by the table each entry names under the kind of write it is', () => {
    const file = project(
      true,
      `import { DynamoDBClient, TransactWriteItemsCommand } from '@aws-sdk/client-dynamodb';
new DynamoDBClient({}).send(new TransactWriteItemsCommand({ TransactItems: [{ Put: { TableName: 'shop-orders' } }, { Delete: { TableName: 'shop-carts' } }] }));`,
    );
    expect(readCall(file, 'send')?.names).toEqual([changesChannel('table', 'shop-orders'), changesChannel('table', 'shop-carts')]);
  });

  it('reads the document client of lib-dynamodb and of version 2', () => {
    const v3 = project(
      true,
      `import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
DynamoDBDocumentClient.from({}).send(new PutCommand({ TableName: 'shop-orders', Item: {} }));`,
    );
    expect(readCall(v3, 'send')).toMatchObject({ adapter: 'aws-dynamodb-document', names: [changesChannel('table', 'shop-orders')] });
    const v2 = project(
      true,
      `import AWS from 'aws-sdk';
new AWS.DynamoDB.DocumentClient().update({ TableName: 'shop-orders', Key: {} }).promise();`,
    );
    expect(readCall(v2, 'update')).toMatchObject({ adapter: 'aws-dynamodb-document', evidence: 'checked', names: [changesChannel('table', 'shop-orders')] });
  });

  it('reads nothing at a read', () => {
    const file = project(
      true,
      `import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
new DynamoDBClient({}).send(new GetItemCommand({ TableName: 'shop-orders', Key: {} }));`,
    );
    expect(readCall(file, 'send')).toBeUndefined();
  });

  it('reads a Kinesis stream by its name or by its ARN, always a publish', () => {
    const file = project(
      true,
      `import { KinesisClient, PutRecordCommand } from '@aws-sdk/client-kinesis';
declare const data: Uint8Array;
new KinesisClient({}).send(new PutRecordCommand({ StreamARN: 'arn:aws:kinesis:eu-west-1:111122223333:stream/shop-clicks', PartitionKey: 'a', Data: data }));`,
    );
    const read = readCall(file, 'send');
    expect(read).toMatchObject({ adapter: 'aws-kinesis', names: [changesChannel('stream', 'shop-clicks')], payloads: ['data'] });
    expect(read?.whereDeclared).toBeUndefined();
  });
});

/**
 * A table store of version 2 with nothing installed (P299): its client a
 * field the constructor gives a construction, the input put together with
 * `Object.assign`, the table a static field of the class extending it.
 */
describe('a table store of version 2 with nothing installed (P299)', () => {
  /** The first resolution the description reads at the one call to `method`, and how its receiver is known. */
  const resolutionAt = (file: SourceFile, method: string): { evidence: ReceiverEvidence; resolution: unknown } | undefined => {
    const call = file
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .find((each) => each.getExpression().getText().endsWith(`.${method}`)) as CallExpression;
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return undefined;
    for (const spec of awsBrokerAdapters) {
      for (const pattern of spec.producerPatterns as CallPattern[]) {
        if (!methodMatches(callee.getName(), pattern.method)) continue;
        const evidence = receiverEvidence(callee.getExpression(), pattern);
        if (evidence === undefined) continue;
        const [element] = readAddress(call, pattern.address ?? [], pattern.payload, {}, parseConfig({}), call.getText());
        return { evidence, resolution: element?.resolution };
      }
    }
    return undefined;
  };

  it('knows a client by the construction its constructor gives a field declared with no type', () => {
    const file = project(
      false,
      `import AWS from 'aws-sdk';
export class Store {
  private client;
  constructor() { this.client = new AWS.DynamoDB(); }
  save() { return this.client.putItem({ TableName: 'ledger', Item: {} }).promise(); }
}`,
    );
    expect(readCall(file, 'putItem')).toMatchObject({ adapter: 'aws-dynamodb', evidence: 'stated', names: [changesChannel('table', 'ledger')] });
  });

  it('does not know a client a field is given in two places', () => {
    const file = project(
      false,
      `import AWS from 'aws-sdk';
export class Store {
  private client;
  constructor() { this.client = new AWS.DynamoDB(); }
  reset(other: unknown) { this.client = other; }
  save() { return this.client.putItem({ TableName: 'ledger', Item: {} }).promise(); }
}`,
    );
    expect(readCall(file, 'putItem')).toBeUndefined();
  });

  it('reads a table a static field holds from the environment, given where it is declared or once after', () => {
    const file = project(
      false,
      `import AWS from 'aws-sdk';
const client = new AWS.DynamoDB();
class Entries {
  private static readonly table = process.env.ENTRY_TABLE;
  save() { return client.putItem({ TableName: Entries.table, Item: {} }).promise(); }
}
class Audit {
  static table: string;
  save() { return client.deleteItem({ TableName: Audit.table, Key: {} }).promise(); }
}
Audit.table = process.env.AUDIT_TABLE as string;`,
    );
    expect(resolutionAt(file, 'putItem')?.resolution).toMatchObject({ unresolved: 'channel-from-environment', variable: 'ENTRY_TABLE' });
    expect(resolutionAt(file, 'deleteItem')?.resolution).toMatchObject({ unresolved: 'channel-from-environment', variable: 'AUDIT_TABLE' });
  });

  it('does not read a static field given two values', () => {
    const file = project(
      false,
      `import AWS from 'aws-sdk';
const client = new AWS.DynamoDB();
class Audit {
  static table = process.env.AUDIT_TABLE;
  save() { return client.putItem({ TableName: Audit.table, Item: {} }).promise(); }
}
Audit.table = 'other';`,
    );
    expect(resolutionAt(file, 'putItem')?.resolution).not.toMatchObject({ unresolved: 'channel-from-environment' });
  });
});

describe('detection', () => {
  const root = mkdtempSync(join(tmpdir(), 'flowatlas-aws-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const sns = awsBrokerAdapters.find((spec) => spec.name === 'aws-sns') as BrokerSpec;

  it('reads the root manifest', () => {
    expect(sns.detect({ dependencies: { '@aws-sdk/client-sns': '3' } })).toBe(true);
    expect(sns.detect({ dependencies: { express: '4' } })).toBe(false);
  });

  // A repository of functions keeps a manifest per function and declares the
  // client only there.
  it('reads a manifest kept beside one function', () => {
    mkdirSync(join(root, 'functions', 'notify'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'library', dependencies: { express: '4' } }));
    writeFileSync(
      join(root, 'functions', 'notify', 'package.json'),
      JSON.stringify({ name: 'notify', dependencies: { '@aws-sdk/client-sns': '3' } }),
    );
    expect(sns.detect({ dependencies: { express: '4' } }, undefined, root)).toBe(true);
  });

  it('does not read what is installed', () => {
    const other = mkdtempSync(join(tmpdir(), 'flowatlas-aws-'));
    mkdirSync(join(other, 'node_modules', 'x'), { recursive: true });
    writeFileSync(
      join(other, 'node_modules', 'x', 'package.json'),
      JSON.stringify({ name: 'x', dependencies: { '@aws-sdk/client-sns': '3' } }),
    );
    expect(sns.detect({}, undefined, other)).toBe(false);
    rmSync(other, { recursive: true, force: true });
  });
});
