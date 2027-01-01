/**
 * The name of a finding: which edge, which half of the exchange, what kind of
 * disagreement, whose type, which field. Not the sentence describing it, which
 * may be reworded.
 *
 * The edge is named by its two ends, and the id of a call ends with the line it
 * is written at, so a call that moved has a finding of another name. This one
 * says where a finding stands in one graph; `lineFreeKey` is for two.
 */
import type { ContractFinding } from './types.js';

export const findingKey = (finding: ContractFinding): string =>
  [finding.edgeKey, finding.direction, finding.kind, finding.typeId, finding.field].join('|');

/** `from|type|to`, the identity of an edge, shared with `diff` (P12). */
export const edgeKeyOf = (edge: { from: string; type: string; to: string }): string =>
  `${edge.from}|${edge.type}|${edge.to}`;

/** The line and the column at the end of what is written at a place, and which of several there. */
const PLACE = /:(\d+):(\d+)(?:@(\d+))?$/;

/** The line in the name of a function or a class that has none of its own: `POST /checkout@14`, `register(arg 0)@62.start`, `<anonymous@9>`. */
const LINE_IN_NAME = /@\d+(?=$|[.>[(])/g;

/** An id without any line in it. Only a name in a file has one in the middle: in an address `@2` is a part of it. */
export const withoutLine = (id: string): string => {
  const [, file, name] = /^([^#]*#[^:]*:)([^]*)$/.exec(id.replace(PLACE, '')) ?? [];
  return file === undefined || name === undefined ? id.replace(PLACE, '') : `${file}${name.replace(LINE_IN_NAME, '')}`;
};

/**
 * The name of a finding across two versions of the code: `findingKey` without
 * a line, and with the functions its two ends stand in, so that a function that
 * moves past another keeps its own. Two alike in one function share it, and are
 * told apart by the order they are written in, `placeOfFinding`.
 */
export const lineFreeKey = ({ edge, edgeKey, direction, kind, typeId, field, sender, receiver }: ContractFinding): string => {
  const whole = edgeKeyOf(edge);
  // A publish that hands on several values has one finding for each: `…#2`.
  const part = edgeKey.startsWith(whole) ? edgeKey.slice(whole.length) : edgeKey;
  return [withoutLine(edge.from), edge.type, `${withoutLine(edge.to)}${part}`, direction, kind, typeId, field, withoutLine(sender.symbol), withoutLine(receiver.symbol)].join('|');
};

/** The line and the column of either end, to put findings of one key in the order they are written in. */
export const placeOfFinding = ({ edge }: ContractFinding): readonly number[] =>
  [edge.from, edge.to].flatMap((id) => (PLACE.exec(id)?.slice(1) ?? [0, 0, 0]).map((part) => Number(part ?? 0)));

/** Which of two places comes first. */
export const comparePlaces = (one: readonly number[], other: readonly number[]): number => {
  const at = one.findIndex((part, index) => part !== (other[index] ?? 0));
  return at === -1 ? 0 : (one[at] ?? 0) - (other[at] ?? 0);
};
