/**
 * What is a credential by the name a request brings it under (P436): a header,
 * a cookie, a parameter. A user agent is none, and neither is a header that
 * says what kind of client is asking.
 */
import type { FunctionInfo } from './meaning.js';
import { lastOf } from './survey.js';
import { walk, type Expression, type FunctionStatement } from './syntax/index.js';

/** How a value is missing: `None`, or anything a test takes for false. A test for the one says nothing of the other. */
export type Nothing = 'none' | 'false';

export const isNone = (expression: Expression | undefined): boolean => expression === undefined || (expression.kind === 'constant' && expression.text === 'None');

export const isFalse = (expression: Expression | undefined): boolean =>
  isNone(expression) ||
  (expression !== undefined &&
    ((expression.kind === 'constant' && expression.text === 'False') ||
      (expression.kind === 'string' && expression.value === '') ||
      (expression.kind === 'number' && Number(expression.text) === 0) ||
      ((expression.kind === 'list' || expression.kind === 'tuple') && expression.items.length === 0) ||
      (expression.kind === 'dict' && expression.entries.length === 0)));

const CREDENTIAL = /(^|_)(authorization|auth|token|jwt|bearer|secret|credentials?|password|passwd|signature|apikey|api_key|session_(id|key)|sid)$/;
/** A token against forgery, or of a page of a list, says nothing of who asks. */
const NO_CREDENTIAL = /(^|_)(csrf|xsrf|page|next|continuation|cursor|sync|max)_token$/;
const USER = /(^|_)(user|account|username|login|uid|(user|account)_id)$/;

/** The words of a name: `X-Hub-Signature-256` is `x_hub_signature`. What it is stands last: a `token_type` is no token. */
const wordsOf = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/(_\d+)?_*$/, '');

export const isCredential = (name: string): boolean => CREDENTIAL.test(wordsOf(name)) && !NO_CREDENTIAL.test(wordsOf(name));

const isRequest = ({ fn }: FunctionInfo, expression: Expression): boolean => {
  if (expression.kind !== 'name') return false;
  const parameter = fn.parameters.find(({ name }) => name === expression.id);
  return parameter?.annotation !== undefined && /^(Request|HTTPConnection)$/.test(lastOf(parameter.annotation));
};

/** Whether `request.headers["x-api-key"]` is a credential; `undefined` where it is not asked of what a request brings. */
export const credentialOf = (info: FunctionInfo, on: Expression, key: Expression, textOf: (key: Expression) => string): boolean | undefined => {
  if (on.kind !== 'attribute' || !isRequest(info, on.object)) return undefined;
  switch (on.name) {
    case 'headers':
    case 'query_params':
      return isCredential(textOf(key));
    case 'cookies':
      return isCredential(textOf(key)) || /(^|_)session$/.test(wordsOf(textOf(key)));
    case 'session':
      return isCredential(textOf(key)) || USER.test(wordsOf(textOf(key)));
    default:
      return undefined;
  }
};

/** `request.user` and `request.auth`, which the middleware of the framework fills in. */
export const isUser = (info: FunctionInfo, { object, name }: Extract<Expression, { kind: 'attribute' }>): boolean => (name === 'user' || name === 'auth') && isRequest(info, object);

/** Types a credential comes as; and what may stand around one. */
const TYPES: ReadonlySet<string> = new Set('str bytes None Optional Union Annotated SecretStr SecretBytes HTTPAuthorizationCredentials HTTPBasicCredentials typing fastapi security pydantic'.split(' '));
const MARKS: ReadonlySet<string> = new Set(['Header', 'Cookie', 'Query', 'Form', 'Body']);

/** Whether a parameter is a credential by its name, or by the name it has in the request. */
export const takesCredential = ({ name, annotation, default: value }: FunctionStatement['parameters'][number], as: Nothing): boolean => {
  const isNothing = (expression: Expression): boolean => (as === 'none' ? isNone(expression) : isFalse(expression));
  let isText = true;
  let called = name;
  const marks: Expression[] = [];
  const read = (expression: Expression | undefined): void => {
    if (expression === undefined) return;
    walk([expression], (node) => {
      if (node.kind === 'call') {
        if (MARKS.has(lastOf(node.callee))) marks.push(node);
        else isText = false;
        return false;
      }
      if (node.kind === 'name') isText &&= TYPES.has(node.id);
      return true;
    });
  };
  read(annotation);
  if (value?.kind === 'call') read(value);
  else if (value !== undefined && !isNothing(value)) return false;
  for (const mark of marks) {
    if (mark.kind !== 'call') continue;
    const given = mark.args[0] ?? mark.keywords.find((each) => each.name === 'default')?.value;
    if (given !== undefined && !isNothing(given)) return false;
    const alias = mark.keywords.find((each) => each.name === 'alias')?.value;
    if (alias?.kind === 'string') called = alias.value;
    else if (alias !== undefined) called = lastOf(alias);
  }
  return isText && isCredential(called);
};
