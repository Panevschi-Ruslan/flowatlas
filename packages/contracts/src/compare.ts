/**
 * Two shapes, field by field, with the wire between them.
 *
 * Everything downstream — the command, `doctor`, `diff`, the answer an agent
 * gets — is a rendering of what this file decides, so it is deliberately the
 * only place that knows what "the same" means. Three things make that harder
 * than comparing two strings: JSON is not TypeScript (which is the wire rules'
 * job), a shape can contain itself (the depth cap and the cycle guard), and a
 * type is a reference rather than a structure (the registry).
 */
import {
  DEFAULT_HASH_DEPTH,
  formatTypeRef,
  isPrimitiveName,
  parseTypeRef,
  type TypeEntry,
  type TypeField,
  type TypeRefAst,
  type TypeRegistry,
} from '@flowatlas/core';
import { describeDiff } from './message.js';
import {
  acceptedNamesOf,
  convertsOf,
  isChecked,
  isOpen,
  isPresenceUnread,
  recordValueOf,
  isOfNameCase,
  refusesUndeclared,
  sameButCase,
  sourceNameOf,
  STATED_RULES,
  widenedBy,
  type Converts,
} from './stated.js';
import { boundOf, entryNamed, hasUnfilled, isUnfilled } from './type-parameters.js';
import { DEFAULT_DEPTH, type FieldDiff, type Side } from './types.js';
import { rename } from './wire/rule.js';
import { applyWireRules, type FieldView } from './wire/index.js';

export interface CompareOptions {
  /** How far to walk into nested shapes before settling for a hash. Default 3. */
  depth?: number;
  /** Wire rules to switch off, by id. */
  disableRules?: readonly string[];
  /**
   * Whether the receiver runs a validation pipe that strips what its class does
   * not decorate. Read from the route's wrapping, never assumed.
   */
  whitelist?: boolean;
  /**
   * Whether that pipe also refuses the request where it would strip
   * (`forbidNonWhitelisted: true`, P388): a field it does not declare is then
   * a 400, not a field lost.
   */
  forbid?: boolean;
  /**
   * Whether a sender's `{}` at the top is an object written with no keys -
   * a request that sends nothing at all (P256) - rather than a type that says
   * nothing about its shape. What the receiver requires is then missing.
   */
  emptyIsWritten?: boolean;
  /**
   * Fields where a sender's `{}` is an object written with no keys, as
   * {@link emptyIsWritten} is at the top: a `detailed` input's `headers` a
   * call sends none of the procedure's (P262).
   */
  emptyWrittenAt?: readonly string[];
  /**
   * Names under a field whose absence on the sender's side is said with a
   * rule of its own (P265): a response header a caller reads that the
   * procedure's output does not declare, which something else may still set.
   */
  missingRules?: readonly MissingRule[];
  /** The kinds of value a receiver makes from others, for a body that is no named type (P438). */
  converts?: Converts;
  /** Whether an end checks each value it is handed and its shape was read as JSON (P438). */
  isWire?: boolean;
}

/** A rule a `missing_required` takes at some names of one field, with the note that says why. */
export interface MissingRule {
  readonly path: string;
  readonly names: readonly string[];
  readonly rule: string;
  readonly note: string;
}

export interface CompareResult {
  diffs: FieldDiff[];
  /** Rules that changed what was compared, with the path they changed it at. */
  rulesApplied: string[];
}

/** What the comparison carries with it, so no function needs six parameters. */
interface Walk {
  resolve: (id: string) => TypeEntry | undefined;
  disable: readonly string[];
  /** The receiver strips what its validated class does not decorate. */
  whitelist: boolean;
  /** It refuses the request with a 400 instead of stripping (P388). */
  forbid: boolean;
  /** The sender's `{}` at the top was written with no keys (P256). */
  emptyIsWritten: boolean;
  /** Fields where the sender's `{}` was written with no keys (P262). */
  emptyWrittenAt: readonly string[];
  /** Names whose absence takes a rule of its own (P265). */
  missingRules: readonly MissingRule[];
  diffs: FieldDiff[];
  rules: Set<string>;
  /** Pairs of types already being compared further up this path. */
  open: Set<string>;
  /** One end reads its shape as JSON: what only such an end can settle is asked nowhere else (P438). */
  isWire: boolean;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const joinPath = (path: string, name: string): string => (path === '' ? name : `${path}.${name}`);

/** `depth-cap` at the top of a type has no path to name, so it names the root. */
const at = (prefix: string, path: string): string => `${prefix}:${path === '' ? '.' : path}`;

/**
 * Whether a path still names the body itself, rather than something inside one
 * of its fields.
 *
 * A whitelisting pipe judges the body it was handed. When that body is an
 * array, the pipe validates each element against the same class, so an element
 * is the body as far as stripping is concerned — and the path the walk carries
 * there is `[]`, because an array is compared once as its element (R71). Asking
 * for `''` alone meant a `Dto[]` request through a whitelisting pipe produced no
 * strip findings whatsoever: every field the pipe removes was lost, silently, by
 * the check whose whole purpose is to notice exactly that.
 *
 * Only the markers count. Under a named field, stripping would depend on nested
 * validation this walk does not follow, which is the reason the test was written
 * as "the top" in the first place; an array marker adds no such dependency.
 */
const atBodyTop = (path: string): boolean => /^(?:\[\])*$/.test(path);

const record = (walk: Walk, diff: Omit<FieldDiff, 'message'>): void => {
  walk.diffs.push({ ...diff, message: describeDiff({ ...diff, message: '' }) });
};

/**
 * An enum member as a union would have written it.
 *
 * The registry stores an enum's values bare (`paid`) and a literal union stores
 * them quoted (`'paid'`), which is the only reason an enum and the union that
 * spells it out do not compare equal on sight.
 */
const enumMember = (member: string): string =>
  /^-?\d+(\.\d+)?$/.test(member) || member === 'true' || member === 'false'
    ? member
    : formatTypeRef({ kind: 'literal', value: member });

/** The members of a union or an enum, written the one way. */
const membersOf = (entry: TypeEntry): string[] | undefined => {
  if (entry.kind === 'enum') return (entry.members ?? []).map(enumMember);
  if (entry.kind === 'union') return [...(entry.members ?? [])];
  return undefined;
};

/**
 * A type that makes no claim about what is in it.
 *
 * Comparing one of these against anything is comparing a shape with a shrug.
 * Whatever comes out of it, nobody wrote down that it would, so calling the
 * other side wrong would be inventing a claim neither made (I3). A type
 * parameter nothing was put in for is one too (R239).
 */
const NO_CLAIM = new Set(['any', 'unknown', 'object', 'never']);

const makesNoClaim = (ast: TypeRefAst): boolean =>
  (ast.kind === 'primitive' && NO_CLAIM.has(ast.name)) ||
  isUnfilled(ast) ||
  // `{}` is every value that is not null, which is not a claim about a shape.
  (ast.kind === 'object' && ast.fields.length === 0);

/** The primitive a literal belongs to, which is what may stand in for it. */
const literalBase = (ast: TypeRefAst): string | undefined =>
  ast.kind === 'literal' ? typeof ast.value : undefined;

/**
 * A union with the values its own members already cover taken out.
 *
 * `true | false` is `boolean` spelled out, and `string | 'paid'` is `string`.
 * One repository writes the union and the other writes the primitive, and they
 * mean the same thing; without this every one of those reads as drift.
 */
const widened = (members: readonly TypeRefAst[]): TypeRefAst[] => {
  const names = new Set(
    members.filter((member) => member.kind === 'primitive').map((member) => member.name),
  );
  const booleans = members.filter((member) => typeof member.kind === 'string' && literalBase(member) === 'boolean');
  const both = booleans.length === 2;
  if (both) names.add('boolean');

  const kept = members.filter((member) => {
    const base = literalBase(member);
    return base === undefined || !names.has(base);
  });
  return both && !members.some((member) => member.kind === 'primitive' && member.name === 'boolean')
    ? [...kept, { kind: 'primitive', name: 'boolean' } as TypeRefAst]
    : kept;
};

/** `unknown&T&{count:number}` without the `T`, which says nothing that `unknown` does not; `unknown&T` by itself is left as it is. */
const withoutParameterNames = (members: readonly TypeRefAst[]): TypeRefAst[] => {
  const isUnknown = members.some((member) => member.kind === 'primitive' && member.name === 'unknown');
  if (!isUnknown || isUnfilled({ kind: 'intersection', members: [...members] })) return [...members];
  return members.filter((member) => member.kind !== 'primitive' || isPrimitiveName(member.name));
};

/**
 * The same reference written the one way.
 *
 * A union is flattened, deduplicated, widened and sorted, so `string | string`
 * is `string` and `a | b` is `b | a`. The wire rules produce both of those by
 * substitution — `Date | string` becomes `string | string` — and without this
 * every such field would be reported as differing from itself.
 */
const normalise = (ast: TypeRefAst): TypeRefAst => {
  switch (ast.kind) {
    case 'array':
      return { kind: 'array', element: normalise(ast.element) };
    case 'tuple':
      return { kind: 'tuple', elements: ast.elements.map(normalise) };
    case 'generic':
      return { kind: 'generic', name: ast.name, args: ast.args.map(normalise) };
    case 'object':
      return {
        kind: 'object',
        fields: [...ast.fields]
          .map((field) => ({ ...field, type: normalise(field.type) }))
          .sort((a, b) => cmp(a.name, b.name)),
      };
    case 'id':
      return ast.args === undefined ? ast : { kind: 'id', id: ast.id, args: ast.args.map(normalise) };
    case 'union':
    case 'intersection': {
      const flat: TypeRefAst[] = [];
      const seen = new Set<string>();
      const add = (member: TypeRefAst): void => {
        const value = normalise(member);
        if (value.kind === ast.kind) {
          for (const inner of value.members) add(inner);
          return;
        }
        const key = formatTypeRef(value);
        if (seen.has(key)) return;
        seen.add(key);
        flat.push(value);
      };
      for (const member of ast.members) add(member);
      const members = ast.kind === 'union' ? widened(flat) : withoutParameterNames(flat);
      members.sort((a, b) => cmp(formatTypeRef(a), formatTypeRef(b)));
      return members.length === 1
        ? (members[0] as TypeRefAst)
        : { kind: ast.kind, members };
    }
    default:
      return ast;
  }
};

/** The registry entry a reference names, when it names one. */
const entryOfRef = (walk: Walk, ast: TypeRefAst): TypeEntry | undefined =>
  ast.kind === 'id' ? entryNamed(walk.resolve, ast) : undefined;

/**
 * Everything a reference may turn out to be, when it is a set of alternatives.
 *
 * A union spells them out, an enum and a named union hold them in the registry,
 * and a single value is a set of one. Undefined for anything that is not a
 * choice at all, which is how the caller tells a set apart from a shape.
 */
const alternativesOf = (walk: Walk, ast: TypeRefAst): TypeRefAst[] | undefined => {
  if (ast.kind === 'union') return ast.members;
  const entry = entryOfRef(walk, ast);
  const members = entry === undefined ? undefined : membersOf(entry);
  return members?.map((member) => {
    try {
      return normalise(parseTypeRef(member));
    } catch {
      return { kind: 'primitive', name: member } as TypeRefAst;
    }
  });
};

/**
 * A part of an intersection whose fields nobody knows (R239): `object` and
 * `Record<string, unknown>`, the `unknown` a type parameter is written beside, and
 * a type of a package that was not read.
 */
const isUnknownPart = (walk: Walk, ast: TypeRefAst): boolean => {
  if (ast.kind === 'primitive') return makesNoClaim(ast);
  if (ast.kind === 'generic') return true;
  if (ast.kind !== 'id') return false;
  const entry = entryNamed(walk.resolve, ast);
  return entry === undefined || isOpaqueEntry(entry);
};

/** Whether a shape may have fields that are not among those it names (R239). */
const isOpenRef = (walk: Walk, ast: TypeRefAst): boolean => {
  if (ast.kind === 'intersection') return ast.members.some((member) => isUnknownPart(walk, member) || isOpenRef(walk, member));
  return ast.kind === 'id' && isOpen(entryNamed(walk.resolve, ast)?.meta);
};

/** What an end says of itself, with whether its shape is open. */
const aboutOf = (walk: Walk, ast: TypeRefAst): TypeEntry['meta'] => ({ ...entryOfRef(walk, ast)?.meta, ...(isOpenRef(walk, ast) ? { open: true } : {}) });

/** Fields of an entry, of a shape written out in place, or of an intersection. */
const fieldsOfRef = (walk: Walk, ast: TypeRefAst): TypeField[] | undefined => {
  if (ast.kind === 'object') {
    return ast.fields.map((field) => ({
      name: field.name,
      type: formatTypeRef(field.type),
      optional: field.optional,
    }));
  }
  if (ast.kind === 'intersection') {
    // Everything every part contributes. A name declared twice keeps the first,
    // which is what a reader sees when they open the declaration.
    const found: TypeField[] = [];
    const seen = new Set<string>();
    for (const member of ast.members) {
      const fields = fieldsOfRef(walk, member);
      if (fields === undefined && isUnknownPart(walk, member)) continue;
      if (fields === undefined) return undefined;
      for (const field of fields) {
        if (seen.has(field.name)) continue;
        seen.add(field.name);
        found.push(field);
      }
    }
    return found;
  }
  if (ast.kind !== 'id') return undefined;
  const entry = entryNamed(walk.resolve, ast);
  if (entry === undefined) return undefined;
  return entry.kind === 'object' || entry.kind === 'generic' ? entry.fields : undefined;
};

/**
 * A declaration nothing can be learned from.
 *
 * Two of them. A few entries resolve to nothing but themselves, where an alias
 * could not be read through and was recorded as a union of one member: its own
 * name. And a set of values with no values recorded says nothing about what it
 * allows — a graph written before the store kept them looks exactly like that,
 * and agreeing with everything would be worse than saying so (I3).
 */
const saysNothing = (ast: TypeRefAst, entry: TypeEntry | undefined): boolean => {
  if (entry === undefined) return false;
  if (entry.kind === 'enum' || entry.kind === 'union') {
    const members = entry.members ?? [];
    if (members.length === 0) return true;
    if (ast.kind === 'id' && members.every((member) => member === ast.id)) return true;
  }
  return false;
};

/** The name a reader knows a type by, for a message about the whole of it. */
const nameOf = (ast: TypeRefAst, entry: TypeEntry | undefined): string =>
  entry?.name ?? formatTypeRef(ast);

/** True when the reference, or what it is an array of, has fields. */
const isShapeRef = (walk: Walk, ast: TypeRefAst, side: Side): boolean => {
  const inner = ast.kind === 'array' ? ast.element : ast;
  return fieldsOfRef(walk, soleShape(normalise(inner), side)) !== undefined;
};

/** `null` and its spelling as a literal, which is not a shape either. */
const isNothing = (ast: TypeRefAst): boolean =>
  (ast.kind === 'primitive' && (ast.name === 'null' || ast.name === 'undefined')) ||
  (ast.kind === 'literal' && ast.value === null);

/**
 * A union with the parts that are not a shape removed, when one shape is left.
 *
 * `object | OrderDto` is a shape somebody widened rather than a real choice, and
 * comparing the shape says far more than reporting the whole union as wrong.
 *
 * A receiver that also accepts nothing at all — `OrderDto | null` — is only
 * being tolerant, so its `null` goes too. The sender's does not: a sender that
 * may send nothing where a shape is required is exactly the bug worth finding.
 */
const soleShape = (ast: TypeRefAst, side: Side): TypeRefAst => {
  if (ast.kind !== 'union') return ast;
  const real = ast.members.filter(
    (member) => !makesNoClaim(member) && !(side === 'receiver' && isNothing(member)),
  );
  return real.length === 1 ? (real[0] as TypeRefAst) : ast;
};

const isNull = (ast: TypeRefAst): boolean =>
  (ast.kind === 'primitive' && ast.name === 'null') || (ast.kind === 'literal' && ast.value === null);

/** A union with `null` and `undefined` taken out, or undefined when nothing is left. */
const withoutNothing = (ast: TypeRefAst & { kind: 'union' }): TypeRefAst | undefined => {
  const rest = ast.members.filter((member) => !isNothing(member));
  if (rest.length === 0) return undefined;
  return rest.length === 1 ? (rest[0] as TypeRefAst) : { kind: 'union', members: rest };
};

/** `payload?: T`, or `unknown | null`: beside nothing at all there is only what nobody said anything of (R239). */
const isUnclaimedOrNothing = (ast: TypeRefAst): boolean =>
  ast.kind === 'union' && ast.members.some(makesNoClaim) && ast.members.every((member) => makesNoClaim(member) || isNothing(member));

/** The rule by which a type is not compared, where it claims nothing: `T`, `T | null`, `any`, or a name for one of these. */
const skippedBy = (walk: Walk, ast: TypeRefAst): string | undefined => {
  const members = alternativesOf(walk, ast) ?? [ast];
  if (members.some(isUnfilled)) return members.every((member) => makesNoClaim(member) || isNothing(member)) ? STATED_RULES.parameterSkip : undefined;
  return makesNoClaim(ast) || isUnclaimedOrNothing(ast) ? 'any-unknown-skip' : undefined;
};

/** Whether a type takes some values of a kind and not all: `'high' | 'low'` of texts. */
const takesSomeOf = (walk: Walk, ast: TypeRefAst, kind: string): boolean => (alternativesOf(walk, ast) ?? [ast]).some((member) => literalBase(member) === kind);

/** Whether a reference is a shape, or an array of one. */
const isStructural = (walk: Walk, ast: TypeRefAst): boolean =>
  ast.kind === 'array' ? isStructural(walk, ast.element) : fieldsOfRef(walk, ast) !== undefined;

/**
 * A named union of shapes, written out as the union it names.
 *
 * `type ShipmentResult = Paid | Pending` is a choice between two shapes, not a set
 * of values, and reading its members as values compared a shape against a
 * list of names.
 */
const expandShapeUnion = (walk: Walk, ast: TypeRefAst): TypeRefAst => {
  if (ast.kind !== 'id') return ast;
  const entry = entryNamed(walk.resolve, ast);
  if (entry?.kind !== 'union') return ast;
  const members: TypeRefAst[] = [];
  for (const member of entry.members ?? []) {
    try {
      members.push(normalise(parseTypeRef(member)));
    } catch {
      return ast;
    }
  }
  if (members.length < 2 || !members.every((member) => isStructural(walk, member))) return ast;
  return { kind: 'union', members };
};

/**
 * Compares a choice of shapes member by member, when every member is a shape.
 *
 * Answers false, having recorded nothing, when either side holds something that
 * is not a shape or an array of one; the caller then compares the two as it
 * always has. Otherwise each shape the sender may send is paired with the
 * receiver member it agrees with best, so a receiver declaring two answers
 * passes when either reads what arrives, and only a sender shape that no
 * receiver member reads cleanly leaves findings.
 */
const compareShapeChoices = (
  walk: Walk,
  senderAst: TypeRefAst,
  receiverAst: TypeRefAst,
  path: string,
  depth: number,
): boolean => {
  const senders = senderAst.kind === 'union' ? senderAst.members : [senderAst];
  const receivers = receiverAst.kind === 'union' ? receiverAst.members : [receiverAst];
  if (senders.length + receivers.length < 3) return false;
  const structural = (member: TypeRefAst): boolean => isStructural(walk, member);
  // A sender that may answer with a shape or with a plain value - `Order |
  // string` - is the same choice with one arm that is not a shape. Each arm is
  // compared on its own (P30), so the shape that agrees is not reported with
  // the value that does not. A `null` arm is not one: whether the receiver
  // tolerates nothing is its own question, asked before this.
  const valueArm = (member: TypeRefAst): boolean =>
    (member.kind === 'primitive' || member.kind === 'literal') && !isNothing(member) && !makesNoClaim(member);
  const sendersCompare =
    senders.every(structural) || (senders.some(structural) && senders.every((member) => structural(member) || valueArm(member)));
  if (!sendersCompare || !receivers.every(structural)) return false;
  // Every arm is compared against every arm, so a pathological choice is the
  // one shape here that could take a noticeable amount of time. Past the cap
  // the pair is reported as uncompared rather than compared in part: half a
  // comparison of a choice is a verdict about shapes nobody looked at (R32).
  if (senders.length > MOST_ARMS || receivers.length > MOST_ARMS) {
    // Two names for one declaration, or two spellings of one shape, agree
    // whatever their arity. Saying they differ because there are too many of
    // them to walk would be asserting a disagreement nobody found.
    if (formatTypeRef(senderAst) === formatTypeRef(receiverAst)) return true;
    // Not compared, which is a fact about this run rather than about the two
    // declarations — so it is softened to information by a named rule, the way
    // every other "less certain than TypeScript" answer in this file is.
    walk.rules.add(TOO_MANY_ARMS);
    record(walk, {
      kind: 'type_mismatch',
      path,
      expected: formatTypeRef(receiverAst),
      actual: formatTypeRef(senderAst),
      rule: TOO_MANY_ARMS,
      note:
        `a choice of ${Math.max(senders.length, receivers.length)} shapes is more than the ` +
        `${MOST_ARMS} this compares, so none of them were`,
    });
    return true;
  }

  // Only what breaks counts when choosing the member a shape agrees with; a
  // field sent that nobody reads, or one only one side may leave out, does not.
  const errors = (candidate: Walk): number =>
    candidate.diffs.filter((diff) => diff.kind === 'missing_required' || diff.kind === 'type_mismatch')
      .length;
  for (const sender of senders) {
    let best: Walk | undefined;
    for (const receiver of receivers) {
      const trial: Walk = { ...walk, diffs: [], rules: new Set(), open: new Set(walk.open) };
      compareRefs(trial, sender, receiver, path, depth);
      if (best === undefined || errors(trial) < errors(best)) best = trial;
      if (errors(trial) === 0) break;
    }
    if (best === undefined) continue;
    for (const rule of best.rules) walk.rules.add(rule);
    walk.diffs.push(...best.diffs.map((diff) => onArm(walk, diff, path, sender, senders)));
  }
  return true;
};

/** The four keys of a shape, for naming one arm of a choice in a sentence. */
const MOST_KEYS_NAMED = 4;

/** A short name for one arm of a choice: what it is called, or what it holds. */
const armName = (walk: Walk, ast: TypeRefAst): string => {
  if (ast.kind === 'id') {
    const entry = walk.resolve(ast.id);
    if (entry?.name !== undefined) return entry.name;
  }
  const fields = fieldsOfRef(walk, ast);
  if (fields === undefined) return formatTypeRef(ast);
  const names = fields.slice(0, MOST_KEYS_NAMED).map((field) => field.name);
  return `{${names.join(',')}${fields.length > MOST_KEYS_NAMED ? ',…' : ''}}`;
};

/**
 * A disagreement found on one arm of a choice, said as being about that arm.
 *
 * A handler that answers with one shape on the ordinary path and another on
 * the one that needs a card is compared arm by arm already — and then reported
 * with a sentence that reads as though it were about the whole answer. "sender
 * does not send it" was read as "never sends it", and establishing that it
 * meant "not on the second of two shapes" took four passes through two
 * repositories, with the answer sitting in the type id the whole time (R32).
 *
 * The verdict does not change. A caller that cannot tell which shape it got is
 * a real problem whether or not the second shape is reachable today; which arm
 * it is is what lets somebody decide that in a minute rather than an afternoon.
 */
const onArm = (
  walk: Walk,
  diff: FieldDiff,
  path: string,
  arm: TypeRefAst,
  arms: readonly TypeRefAst[],
): FieldDiff => {
  if (arms.length < 2) return diff;
  const named = armName(walk, arm);
  // The field as the arm itself names it. A choice can sit anywhere in a
  // shape, so the path a diff carries is from the top of the type and the
  // arms' own fields start where the choice does.
  const under = path === '' ? diff.path : diff.path.slice(path.length + 1);
  const own = under !== '' && !under.includes('.') && !under.includes('[') ? under : undefined;
  const carrying =
    own === undefined
      ? 0
      : arms.filter((each) => (fieldsOfRef(walk, each) ?? []).some((field) => field.name === own))
          .length;
  const where =
    diff.kind === 'missing_required' && carrying > 0
      ? `it is on ${carrying} of the ${arms.length} shapes this may answer with, and not on ${named}`
      : `on ${named}, one of the ${arms.length} shapes this may answer with`;
  return { ...diff, note: diff.note === null || diff.note === undefined ? where : `${diff.note}; ${where}` };
};

/**
 * How many shapes a choice may hold before it is reported rather than compared.
 *
 * Two is the ordinary case and a handful is a discriminated result; a dozen is
 * a shape that should have been one type, and comparing it against another
 * dozen is a hundred and forty-four walks nobody is waiting for.
 */
const MOST_ARMS = 12;

/** The rule that says a choice was too wide to walk, rather than wrong. */
const TOO_MANY_ARMS = 'choice-too-wide';

/**
 * How many times a choice may be unwrapped before compatibility gives up.
 *
 * A union of unions of enums is already unusual; four levels of it has never
 * been seen, and an unbounded walk here would be a way to hang on a type that
 * names itself.
 */
const ALTERNATIVE_DEPTH = 4;

/**
 * Whether what the sender may send is something the receiver can read.
 *
 * Compatibility runs one way. A receiver that declares `string` reads an enum
 * of strings without complaint, and one that declares `boolean` reads `true`;
 * a receiver that declares `'paid'` does not read any string at all. Comparing
 * the two declarations for equality instead would report every widening as
 * drift, which on a real project is most of what it would report.
 */
const acceptable = (walk: Walk, want: TypeRefAst, sent: TypeRefAst, depth: number): boolean => {
  if (formatTypeRef(want) === formatTypeRef(sent)) return true;
  if (makesNoClaim(want) || makesNoClaim(sent)) return true;
  if (depth <= 0) return false;
  const sentBound = boundOf(sent);
  if (sentBound?.kind === 'primitive') return takesSomeOf(walk, want, sentBound.name) || acceptable(walk, want, sentBound, depth - 1);
  const wantedBound = boundOf(want);
  if (wantedBound !== undefined) return acceptable(walk, wantedBound, sent, depth - 1);

  const sentAlternatives = alternativesOf(walk, sent);
  if (sentAlternatives !== undefined) {
    return sentAlternatives.every((alternative) => acceptable(walk, want, alternative, depth - 1));
  }
  const wantAlternatives = alternativesOf(walk, want);
  if (wantAlternatives !== undefined) {
    return wantAlternatives.some((alternative) => acceptable(walk, alternative, sent, depth - 1));
  }

  if (want.kind === 'primitive' && literalBase(sent) === want.name) return true;
  if (want.kind === 'array' && sent.kind === 'array') {
    return acceptable(walk, want.element, sent.element, depth - 1);
  }

  const wantEntry = entryOfRef(walk, want);
  const sentEntry = entryOfRef(walk, sent);
  if (isOpaqueEntry(wantEntry) || isOpaqueEntry(sentEntry)) return true;
  if (wantEntry !== undefined && sentEntry !== undefined) {
    return wantEntry.structuralHash === sentEntry.structuralHash || hasUnfilled(wantEntry) || hasUnfilled(sentEntry);
  }
  return false;
};

/** True when nothing was read from the entry, so nothing about it can be compared. */
const isOpaqueEntry = (entry: TypeEntry | undefined): boolean =>
  entry !== undefined && (entry.kind === 'external' || entry.kind === 'unknown');

/**
 * A shape whose wire form is not what it declares.
 *
 * Two of them. The structural hash deliberately ignores annotations (P02), so
 * two types can hash alike and still not agree on the wire when one of them
 * drops or renames a field on the way out. And a collection JSON cannot carry
 * is worth a word whatever both sides declare, including when they declare the
 * same thing, so a pair holding one is walked rather than waved through.
 *
 * Those are the only shapes worth walking once the hashes have already matched.
 */
/** A message or a choice of a gRPC contract, registered by the `.proto` reader (P287). */
const isProtobufEntry = (entry: TypeEntry): boolean => entry.meta?.['declaredBy'] === 'protobuf';

export const hasWireAnnotation = (entry: TypeEntry | undefined): boolean =>
  (entry?.fields ?? []).some(
    (field) =>
      field.meta?.['exclude'] === true ||
      field.meta?.['transform'] === true ||
      typeof field.meta?.['exposeAs'] === 'string' ||
      /\b(?:Set|Map)</.test(field.type),
  );

/** The validation decorators the extractor recorded on a field. */
const validatorsOf = (meta: Record<string, unknown> | undefined): readonly unknown[] => {
  // A decorator the extractor could not classify may be a validator of the
  // project's own; counted as one, so a field is never called undecorated on a
  // guess.
  const validators = meta?.['validators'];
  const unclassified = meta?.['unclassified'];
  return [
    ...(Array.isArray(validators) ? validators : []),
    ...(Array.isArray(unclassified) ? unclassified : []),
  ];
};

/** The two ways a field the sender declares never reaches the wire at all. */
const DROPS = new Map<string, string>([
  ['class-transformer', 'the sender excludes it from serialisation'],
  ['undefined-vanishes', 'the sender declares it as holding nothing, and nothing is ever written'],
]);

/** Identity of a pair on the current path, so a shape containing itself stops. A generic with other arguments is another shape. */
const pairKey = (sender: TypeEntry, receiver: TypeEntry): string =>
  [sender, receiver].map(({ declaredIn, name, meta }) => `${declaredIn}#${name}<${Array.isArray(meta?.['typeArgs']) ? meta['typeArgs'].join(',') : ''}>`).join('|');

/** Values the sender may produce that the receiver does not accept. */
const notAccepted = (sent: readonly string[], accepted: readonly string[]): string[] => {
  const allowed = new Set(accepted);
  return sent.filter((member) => !allowed.has(member));
};

const compareRefs = (
  walk: Walk,
  senderRef: TypeRefAst,
  receiverRef: TypeRefAst,
  path: string,
  depth: number,
): void => {
  const senderAst = normalise(senderRef);
  const receiverAst = normalise(receiverRef);
  const sent = formatTypeRef(senderAst);
  const expected = formatTypeRef(receiverAst);
  if (sent === expected) return;

  // Neither declaration says what is in there, so there is nothing to compare
  // and nothing that could be wrong.
  const writtenEmpty =
    (path === '' ? walk.emptyIsWritten : walk.emptyWrittenAt.includes(path)) && senderAst.kind === 'object' && senderAst.fields.length === 0;
  const skipped = [...(writtenEmpty ? [] : [skippedBy(walk, senderAst)]), skippedBy(walk, receiverAst)].filter((rule) => rule !== undefined);
  if (skipped.length > 0) {
    walk.rules.add(at(skipped.find((rule) => rule === STATED_RULES.parameterSkip) ?? 'any-unknown-skip', path));
    return;
  }

  // Of a type parameter that is some number or other, a text is not one, and
  // whether it is among `1 | 2` nobody knows.
  const sentBound = boundOf(senderAst);
  const wantedBound = boundOf(receiverAst);
  if (sentBound !== undefined || wantedBound !== undefined) {
    if (sentBound?.kind === 'primitive' && takesSomeOf(walk, receiverAst, sentBound.name)) walk.rules.add(at(STATED_RULES.parameterSkip, path));
    else compareRefs(walk, sentBound ?? senderAst, wantedBound ?? receiverAst, path, depth);
    return;
  }

  // A receiver that also accepts nothing at all is only being tolerant, and a
  // sender's `null` is then among what it accepts. What is left on both sides is
  // the comparison worth making: `null | Size[]` against `Size[]` is two arrays.
  // Only a written `null`: a receiver declaring `T | undefined` does not read a
  // `null`, which JSON keeps.
  if (receiverAst.kind === 'union' && receiverAst.members.some(isNull)) {
    const want = withoutNothing(receiverAst);
    // A sender that only ever writes `null` sends exactly what was allowed.
    const have = senderAst.kind === 'union' ? withoutNothing(senderAst) : isNothing(senderAst) ? undefined : senderAst;
    if (want === undefined || have === undefined) return;
    compareRefs(walk, have, want, path, depth);
    return;
  }

  // A choice between shapes on either side. Each shape the sender may send has
  // to be read by some shape the receiver declares; comparing the unions as
  // wholes reported every handler with two returns, and every receiver declaring
  // two answers, as disagreeing with the other side entirely.
  {
    const senderChoice = expandShapeUnion(walk, senderAst);
    const receiverChoice = expandShapeUnion(walk, receiverAst);
    if (
      (senderChoice.kind === 'union' || receiverChoice.kind === 'union') &&
      compareShapeChoices(walk, senderChoice, receiverChoice, path, depth)
    ) {
      return;
    }
  }

  // An array is its element repeated, so the two are compared once and the path
  // says so.
  if (senderAst.kind === 'array' && receiverAst.kind === 'array') {
    compareRefs(walk, senderAst.element, receiverAst.element, `${path}[]`, depth);
    return;
  }
  if (walk.isWire && compareRecords(walk, senderAst, receiverAst, path, depth)) return;

  const senderShape = soleShape(senderAst, 'sender');
  const receiverShape = soleShape(receiverAst, 'receiver');
  const senderEntry = entryOfRef(walk, senderShape);
  const receiverEntry = entryOfRef(walk, receiverShape);

  if (
    isOpaqueEntry(senderEntry) ||
    isOpaqueEntry(receiverEntry) ||
    saysNothing(senderShape, senderEntry) ||
    saysNothing(receiverShape, receiverEntry)
  ) {
    walk.rules.add(at('unreadable-type', path));
    return;
  }

  // Two sets of allowed values, however each was written. Everything the sender
  // may produce has to be something the receiver accepts; the other way round
  // is a receiver being generous, which never breaks anything.
  //
  // A single value is a set of one, but two of those are an ordinary pair of
  // types and are compared as such; at least one side has to be a real choice
  // for this to be the question being asked.
  const sentChoice = alternativesOf(walk, senderShape);
  const wantChoice = alternativesOf(walk, receiverShape);
  const single = (ast: TypeRefAst): TypeRefAst[] | undefined =>
    ast.kind === 'literal' ? [ast] : undefined;
  const sentValues = sentChoice ?? single(senderShape);
  const wantValues = wantChoice ?? single(receiverShape);
  if (
    sentValues !== undefined &&
    wantValues !== undefined &&
    (sentChoice !== undefined || wantChoice !== undefined)
  ) {
    const extra = sentValues
      .filter((value) => !acceptable(walk, receiverShape, value, ALTERNATIVE_DEPTH))
      .map(formatTypeRef);
    if (extra.length > 0) {
      record(walk, {
        kind: 'type_mismatch',
        path,
        expected: nameOf(receiverShape, receiverEntry),
        actual: nameOf(senderShape, senderEntry),
        rule: null,
        note: `${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not among the values the receiver accepts`,
      });
    }
    return;
  }
  // A reference the registry does not hold. The edge-level report says so once;
  // repeating it per field would bury the fields that do differ.
  if (
    (senderShape.kind === 'id' && senderEntry === undefined) ||
    (receiverShape.kind === 'id' && receiverEntry === undefined)
  ) {
    walk.rules.add(at('type-missing', path));
    return;
  }

  if (senderEntry !== undefined && receiverEntry !== undefined) {
    compareEntries(walk, senderEntry, receiverEntry, path, depth);
    return;
  }

  // Two shapes, whether named, written out in place, or built by intersection.
  const senderFields = fieldsOfRef(walk, senderShape);
  const receiverFields = fieldsOfRef(walk, receiverShape);
  if (senderFields !== undefined && receiverFields !== undefined) {
    compareFields(walk, senderFields, receiverFields, path, depth, { sender: aboutOf(walk, senderShape), receiver: aboutOf(walk, receiverShape) });
    return;
  }

  // Nothing above could name a field, so the question is only whether what is
  // sent is something the receiver can read at all (D7).
  if (acceptable(walk, receiverAst, senderAst, ALTERNATIVE_DEPTH)) return;
  record(walk, { kind: 'type_mismatch', path, expected, actual: sent, rule: null });
};

/**
 * A record keyed by text on either side (P438). Two are compared by their
 * values, and a shape sent for one by each of its fields. A record sent for a
 * shape may have any keys, so nothing is found and that is said.
 *
 * Answers true when it settled the pair.
 */
const compareRecords = (walk: Walk, sender: TypeRefAst, receiver: TypeRefAst, path: string, depth: number): boolean => {
  const sent = recordValueOf(sender);
  const wanted = recordValueOf(receiver);
  if (sent === undefined && wanted === undefined) return false;
  if (sent !== undefined && wanted !== undefined) {
    compareRefs(walk, sent, wanted, joinPath(path, '*'), depth);
    return true;
  }
  if (wanted === undefined) {
    if (fieldsOfRef(walk, soleShape(receiver, 'receiver')) === undefined) return false;
    walk.rules.add(at(STATED_RULES.openShape, path));
    return true;
  }
  const fields = fieldsOfRef(walk, soleShape(sender, 'sender'));
  if (fields === undefined) return false;
  for (const field of fields) {
    const view = applyWireRules(field, 'sender', { disable: walk.disable });
    if (!view.dropped && !view.opaque) compareRefs(walk, view.type, wanted, joinPath(path, view.name), depth);
  }
  return true;
};

/**
 * Two references where the receiver makes some kinds of value from others
 * (P438). A mismatch that is gone when the receiver is widened by those is one
 * the receiver would convert, and keeps its place with a rule that says so.
 */
const compareConverting = (walk: Walk, sender: TypeRefAst, receiver: TypeRefAst, path: string, depth: number, converts: Converts | undefined): void => {
  if (converts === undefined) {
    compareRefs(walk, sender, receiver, path, depth);
    return;
  }
  const trialOf = (wanted: TypeRefAst): Walk => {
    const trial: Walk = { ...walk, diffs: [], rules: new Set(), open: new Set(walk.open) };
    compareRefs(trial, sender, wanted, path, depth);
    return trial;
  };
  const strict = trialOf(receiver);
  for (const rule of strict.rules) walk.rules.add(rule);
  const isBreak = ({ kind, rule }: FieldDiff): boolean => kind === 'type_mismatch' && rule === null;
  if (!strict.diffs.some(isBreak)) {
    walk.diffs.push(...strict.diffs);
    return;
  }
  const isNumbers = (ast: TypeRefAst): boolean => {
    const members = alternativesOf(walk, ast);
    return members !== undefined && members.length > 0 && members.every((member) => literalBase(member) === 'number');
  };
  const left = new Set(trialOf(widenedBy(receiver, converts, isNumbers)).diffs.filter(isBreak).map((diff) => diff.path));
  for (const diff of strict.diffs) {
    if (!isBreak(diff) || left.has(diff.path)) {
      walk.diffs.push(diff);
      continue;
    }
    record(walk, { ...diff, rule: STATED_RULES.converted, note: 'the receiver converts what it is sent where it can, and refuses the request where it cannot' });
  }
};

/**
 * Two lists of fields, as the wire will carry them.
 *
 * The receiver's list is the contract: what it requires has to arrive, and what
 * it does not declare is at worst waste. The sender's list is only evidence of
 * what will actually be there. `about` is what the two entries say of
 * themselves, where the lists are of entries.
 */
const compareFields = (
  walk: Walk,
  senderFields: readonly TypeField[],
  receiverFields: readonly TypeField[],
  path: string,
  depth: number,
  about: { readonly sender?: TypeEntry['meta']; readonly receiver?: TypeEntry['meta'] } = {},
): void => {
  const sent = new Map<string, FieldView>();
  for (const field of senderFields) {
    const view = applyWireRules(field, 'sender', { disable: walk.disable });
    for (const id of view.rules) walk.rules.add(`${id}:${joinPath(path, view.declaredName)}`);
    sent.set(view.name, view);
  }

  // A validation pipe that whitelists removes, before the handler runs, every
  // property its class does not decorate. Only the top of a body is judged:
  // below it, stripping depends on nested validation this does not follow.
  const stripping =
    walk.whitelist &&
    atBodyTop(path) &&
    receiverFields.some((field) => validatorsOf(field.meta).length > 0);

  const declared = new Set<string>();
  const droppedByReceiver = new Set<string>();
  const wantedNames = receiverFields.map((field) => applyWireRules(field, 'receiver', { disable: walk.disable })).filter((view) => !view.dropped && !acceptedNamesOf(view.meta).some((name) => sent.has(name)));
  const sentNames = [...sent.values()].filter((view) => !view.dropped).map((view) => view.name);
  const known = new Set(wantedNames.map((view) => view.name));
  const inAnotherCase = sameButCase(
    [...known].filter((name) => !sent.has(name)),
    sentNames.filter((name) => !known.has(name)),
  );
  const isCaseApart = walk.isWire && inAnotherCase.size > 1;
  if (isCaseApart) {
    const missing = wantedNames.filter((view) => inAnotherCase.has(view.name));
    const names = new Set(inAnotherCase.values());
    // A name that may be left out is refused only when it is sent.
    const isRefused = refusesUndeclared(about.receiver) && !isOpen(about.receiver) && [...sent.values()].some((view) => names.has(view.name) && !view.optional);
    record(walk, {
      kind: missing.some((view) => !view.optional) ? 'missing_required' : 'extra_field',
      path,
      expected: [...inAnotherCase.keys()].join(', '),
      actual: [...inAnotherCase.values()].join(', '),
      ...(isRefused ? { rule: STATED_RULES.nameCaseRefused, note: 'the receiver refuses a request with a field it does not declare' } : { rule: STATED_RULES.nameCase }),
    });
  }
  const seenApart = new Set(isCaseApart ? inAnotherCase.values() : []);

  const compareField = (field: TypeField): void => {
    const want = applyWireRules(field, 'receiver', { disable: walk.disable });
    for (const id of want.rules) walk.rules.add(`${id}:${joinPath(path, want.declaredName)}`);
    // The receiver drops it on the way in, so nothing about its shape can be
    // wrong; anything sent under that name lands nowhere and is reported below.
    if (want.dropped) {
      droppedByReceiver.add(want.name);
      return;
    }
    declared.add(want.name);

    const here = joinPath(path, want.name);
    const other = sent.has(want.name) ? undefined : acceptedNamesOf(want.meta).find((name) => sent.has(name));
    const have = sent.get(other ?? want.name);
    for (const name of acceptedNamesOf(want.meta)) declared.add(name);
    if (other !== undefined) walk.rules.add(`${STATED_RULES.acceptedName}:${here}`);
    if (isCaseApart && inAnotherCase.has(want.name)) return;
    if (have === undefined || have.dropped) {
      if (want.optional) return;
      if (isPresenceUnread(have?.meta) || isPresenceUnread(want.meta)) {
        walk.rules.add(`${STATED_RULES.presenceUnread}:${here}`);
        return;
      }
      if (have === undefined && isOpen(about.sender)) {
        walk.rules.add(at(STATED_RULES.openShape, path));
        return;
      }
      // A field the sender has and never sends is a different story from one it
      // does not have, and which rule took it off the wire is the story.
      const took = have?.rules.find((rule) => DROPS.has(rule));
      // A name whose absence something else may make up for says so (P265).
      const ruled = took === undefined ? walk.missingRules.find((each) => each.path === path && each.names.includes(want.name)) : undefined;
      record(walk, {
        kind: 'missing_required',
        path: here,
        expected: formatTypeRef(want.type),
        actual: null,
        rule: took ?? ruled?.rule ?? null,
        ...(took === undefined ? (ruled === undefined ? {} : { note: ruled.note }) : { note: DROPS.get(took) as string }),
      });
      return;
    }

    if (stripping && validatorsOf(want.meta).length === 0) {
      record(walk, {
        kind: 'extra_field',
        path: here,
        expected: formatTypeRef(want.type),
        actual: formatTypeRef(have.type),
        rule: walk.forbid ? 'whitelist-reject' : 'whitelist-strip',
        note: walk.forbid
          ? 'the receiver declares it without a validation decorator, and its validation pipe forbids what it does not whitelist, so a request sending it is refused with 400'
          : 'the receiver declares it without a validation decorator, so its whitelisting validation pipe removes it before the handler reads it',
      });
      return;
    }

    // Neither declaration says what is in there, so only its presence is known,
    // and its presence was never in question.
    if (have.opaque || want.opaque) return;

    // A gRPC field may always be left out (P287): its optionality is no question.
    const isUnsure = isPresenceUnread(have.meta) || isPresenceUnread(want.meta);
    if (isUnsure) walk.rules.add(`${STATED_RULES.presenceUnread}:${here}`);
    if (have.optional !== want.optional && !isUnsure && !want.rules.includes('proto-presence')) {
      record(walk, {
        kind: 'optionality_mismatch',
        path: here,
        expected: formatTypeRef(want.type),
        actual: formatTypeRef(have.type),
        rule: null,
        optionalOn: have.optional ? 'sender' : 'receiver',
        ...(have.optional && have.optionalBy !== undefined
          ? { note: `the sender marks it optional by ${have.optionalBy}` }
          : {}),
      });
    }

    // One side declares an identifier and the other declares the document that
    // identifier stands for. A store that can substitute one for the other
    // decides which actually crosses per query, and nothing in either
    // declaration says which query this is, so neither of them is wrong.
    if (
      (have.rules.includes('objectid-string') && isShapeRef(walk, want.type, 'receiver')) ||
      (want.rules.includes('objectid-string') && isShapeRef(walk, have.type, 'sender'))
    ) {
      walk.rules.add(`objectid-string:referenced:${here}`);
      return;
    }

    if (have.rules.includes('set-map-json') || want.rules.includes('set-map-json')) {
      // Reported whatever the two declarations say, because what actually
      // arrives was decided by hand rather than by either of them.
      record(walk, {
        kind: 'type_mismatch',
        path: here,
        expected: formatTypeRef(want.type),
        actual: formatTypeRef(have.type),
        rule: 'set-map-json',
      });
      return;
    }
    if (nullOnlyForOptional(walk, have, want, here, depth, isChecked(about.receiver))) return;
    compareConverting(walk, have.type, want.type, here, depth, convertsOf(want.meta['converts']));
  };
  for (const field of receiverFields) {
    const begin = walk.diffs.length;
    compareField(field);
    sayInSource(walk, begin, field, 'receiver');
    const have = [field.name, ...acceptedNamesOf(field.meta)].map((name) => sent.get(name)).find((view) => view !== undefined);
    if (have !== undefined) sayInSource(walk, begin, { name: field.name, meta: have.meta }, 'sender');
  }

  for (const [name, view] of sent) {
    if (declared.has(name) || view.dropped || seenApart.has(name)) continue;
    if (isOpen(about.receiver)) {
      walk.rules.add(at(STATED_RULES.openShape, path));
      continue;
    }
    const begin = walk.diffs.length;
    const refused = refusesUndeclared(about.receiver);
    const excluded = droppedByReceiver.has(name);
    record(walk, {
      kind: 'extra_field',
      path: joinPath(path, name),
      expected: null,
      actual: formatTypeRef(view.type),
      rule: excluded ? 'class-transformer' : stripping ? (walk.forbid ? 'whitelist-reject' : 'whitelist-strip') : refused ? (view.optional ? STATED_RULES.mayBeRefused : STATED_RULES.refused) : null,
      ...(excluded
        ? { note: 'the receiver excludes it, so what arrives is thrown away' }
        : stripping
          ? {
              note: walk.forbid
                ? 'the receiver does not declare it, and its validation pipe forbids what it does not whitelist, so a request sending it is refused with 400'
                : 'the receiver does not declare it, so its whitelisting validation pipe removes it before the handler reads it',
            }
          : refused
            ? { note: 'the receiver refuses a request with a field it does not declare' }
            : {}),
    });
    sayInSource(walk, begin, { name, meta: view.meta }, 'sender');
  }
};

/** Adds a field's name in the source to what was just found on it, where JSON has another (P438). */
const sayInSource = (walk: Walk, begin: number, field: Pick<TypeField, 'name' | 'meta'>, whose: Side): void => {
  const source = sourceNameOf(field.meta);
  if (source === undefined) return;
  for (let i = begin; i < walk.diffs.length; i += 1) {
    const diff = walk.diffs[i];
    if (diff === undefined || (diff.path !== field.name && !diff.path.endsWith(`.${field.name}`))) continue;
    const note = `it is \`${source}\` in the source of the ${whose}`;
    const said = { ...diff, note: diff.note === null || diff.note === undefined ? note : `${diff.note}; ${note}` };
    walk.diffs[i] = { ...said, message: describeDiff({ ...said, message: '' }) };
  }
};

/**
 * A sender that may write `null` where the receiver declares the field optional,
 * and agrees with it about everything else.
 *
 * JSON keeps a `null`, so the receiver reads `null` rather than nothing, and a
 * declaration of `stoppedAt?: string` is imprecise about that. Nothing checks it
 * at run time unless a validator does, so on a receiver no validator reads it is
 * a warning; a validated field that does not skip empty values really does
 * refuse the request, and stays an error.
 *
 * Answers true when it settled the field, recording what it found.
 */
const nullOnlyForOptional = (
  walk: Walk,
  have: FieldView,
  want: FieldView,
  path: string,
  depth: number,
  isCheckedByReceiver: boolean,
): boolean => {
  if (!want.optional) return false;
  const sentAst = normalise(have.type);
  if (sentAst.kind !== 'union' || !sentAst.members.some(isNothing)) return false;
  const wantAst = normalise(want.type);
  const wantMembers = wantAst.kind === 'union' ? wantAst.members : [wantAst];
  if (wantMembers.some(isNothing) || makesNoClaim(wantAst)) return false;
  const rest = sentAst.members.filter((member) => !isNothing(member));
  const withoutNull: TypeRefAst =
    rest.length === 1 ? (rest[0] as TypeRefAst) : { kind: 'union', members: rest };
  const inner: Walk = { ...walk, diffs: [], rules: new Set(walk.rules), open: new Set(walk.open) };
  compareRefs(inner, withoutNull, want.type, path, depth);
  if (inner.diffs.length > 0) return false;
  for (const rule of inner.rules) walk.rules.add(rule);
  const validated = isCheckedByReceiver || (Array.isArray(want.meta['validators']) && want.meta['validators'].length > 0);
  record(walk, {
    kind: 'type_mismatch',
    path,
    expected: formatTypeRef(want.type),
    actual: formatTypeRef(have.type),
    rule: validated ? null : 'null-for-optional',
    note: validated
      ? 'the sender may send null, and the receiving validator does not skip empty values'
      : 'the sender may send null where the receiver declares the field optional; JSON keeps the null',
  });
  return true;
};

const compareEntries = (
  walk: Walk,
  senderEntry: TypeEntry,
  receiverEntry: TypeEntry,
  path: string,
  depth: number,
): void => {
  // Equal hashes prove equal shapes as far as the hash itself reaches, which is
  // three levels; below that it writes a placeholder, so two shapes that differ
  // only in their fifth level hash alike. A run asked to look deeper than the
  // hash can therefore not take the hash's word for it.
  //
  // They say nothing at all about annotations either, which is the other reason
  // a pair with equal hashes is sometimes still walked.
  const sameShape = senderEntry.structuralHash === receiverEntry.structuralHash;
  const annotated = hasWireAnnotation(senderEntry) || hasWireAnnotation(receiverEntry);
  // Two classes of one shape can still lose a field on the way in, when the
  // receiver strips what it does not decorate; that is not in the hash either.
  const stripped =
    walk.whitelist && (receiverEntry.fields ?? []).some((field) => validatorsOf(field.meta).length > 0);
  if (sameShape && !annotated && !stripped && depth <= DEFAULT_HASH_DEPTH) return;

  if (
    isOpaqueEntry(senderEntry) ||
    isOpaqueEntry(receiverEntry) ||
    saysNothing({ kind: 'primitive', name: senderEntry.name }, senderEntry) ||
    saysNothing({ kind: 'primitive', name: receiverEntry.name }, receiverEntry)
  ) {
    walk.rules.add(at('unreadable-type', path));
    return;
  }

  // Below the cut a hash is all there is, and the hashes have already been
  // compared. Naming the field needs a deeper walk, and saying so is more
  // useful than either guessing or going quiet (I5).
  if (depth <= 0) {
    walk.rules.add(at('depth-cap', path));
    // A gRPC message's hash can never equal a language's type for it - a
    // 64-bit integer is `number | string` to the one and `number` to the
    // other - so below the cut it says nothing either way (P287).
    // Nor does one of a shape with a type parameter in it (R239).
    if (!sameShape && (hasUnfilled(senderEntry) || hasUnfilled(receiverEntry))) {
      walk.rules.add(at(STATED_RULES.parameterSkip, path));
      return;
    }
    if (sameShape || isProtobufEntry(senderEntry) || isProtobufEntry(receiverEntry) || walk.isWire) return;
    record(walk, {
      kind: 'type_mismatch',
      path,
      expected: receiverEntry.name,
      actual: senderEntry.name,
      rule: null,
      note: 'their shapes differ below the depth this run compared; raise --depth to see which field',
    });
    return;
  }

  const key = pairKey(senderEntry, receiverEntry);
  if (walk.open.has(key)) {
    // The same pair again on the same path: a shape that contains itself. The
    // hashes above already settled it, so stopping here loses nothing.
    walk.rules.add(at('cycle', path));
    return;
  }
  walk.open.add(key);

  const senderMembers = membersOf(senderEntry);
  const receiverMembers = membersOf(receiverEntry);
  if (senderMembers !== undefined && receiverMembers !== undefined) {
    const extra = notAccepted(senderMembers, receiverMembers);
    if (extra.length > 0) {
      record(walk, {
        kind: 'type_mismatch',
        path,
        expected: receiverEntry.name,
        actual: senderEntry.name,
        rule: null,
        note: `${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not among the values the receiver accepts`,
      });
    }
    walk.open.delete(key);
    return;
  }

  if (senderEntry.fields === undefined || receiverEntry.fields === undefined) {
    // One is a shape and the other a set of values: not a field-by-field
    // difference but a difference of the whole type (D7).
    record(walk, {
      kind: 'type_mismatch',
      path,
      expected: receiverEntry.name,
      actual: senderEntry.name,
      rule: null,
      note: `a ${senderEntry.kind} cannot stand in for a ${receiverEntry.kind}`,
    });
    walk.open.delete(key);
    return;
  }

  compareFields(walk, senderEntry.fields, receiverEntry.fields, path, depth - 1, { ...(senderEntry.meta === undefined ? {} : { sender: senderEntry.meta }), ...(receiverEntry.meta === undefined ? {} : { receiver: receiverEntry.meta }) });
  walk.open.delete(key);
};

/** Sorted so two runs over one graph produce the same document, byte for byte. */
const order = (a: FieldDiff, b: FieldDiff): number => {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  return a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0;
};

/**
 * The full comparison, with what the wire did to it.
 *
 * `resolve` rather than a registry object, so a caller holding a database
 * answers the same question without loading a thousand types it will not look
 * at.
 */
export const diffTypes = (
  senderEntry: TypeEntry,
  receiverEntry: TypeEntry,
  resolve: (id: string) => TypeEntry | undefined,
  options: CompareOptions = {},
): CompareResult => {
  const walk: Walk = {
    resolve,
    disable: options.disableRules ?? [],
    whitelist: options.whitelist === true,
    forbid: options.whitelist === true && options.forbid === true,
    emptyIsWritten: options.emptyIsWritten === true,
    emptyWrittenAt: options.emptyWrittenAt ?? [],
    missingRules: options.missingRules ?? [],
    diffs: [],
    rules: new Set(),
    open: new Set(),
    isWire: options.isWire === true || isChecked(senderEntry.meta) || isChecked(receiverEntry.meta),
  };
  compareEntries(walk, senderEntry, receiverEntry, '', Math.max(1, options.depth ?? DEFAULT_DEPTH));
  return { diffs: inOneSentence(walk.diffs).sort(order), rulesApplied: [...walk.rules].sort() };
};

/** Whether what a reference names says it was read as JSON. */
const isCheckedRef = (ref: TypeRefAst, resolve: (id: string) => TypeEntry | undefined): boolean => {
  if (ref.kind === 'array') return isCheckedRef(ref.element, resolve);
  if (ref.kind === 'union') return ref.members.some((member) => isCheckedRef(member, resolve));
  return ref.kind === 'id' && isChecked(entryNamed(resolve, ref)?.meta);
};

/**
 * One finding for all names that differ by their case, however many shapes
 * inside each other they are in: a client that writes every name in another
 * case has one thing to change (P438).
 */
const inOneSentence = (diffs: readonly FieldDiff[]): FieldDiff[] => {
  const apart = diffs.filter(({ rule }) => isOfNameCase(rule));
  // The one that is refused speaks for all of them, since the request fails by it.
  const first = apart.find(({ rule }) => rule === STATED_RULES.nameCaseRefused) ?? apart[0];
  if (first === undefined || apart.length === 1) return [...diffs];
  const namesOf = (part: 'expected' | 'actual'): string =>
    apart.flatMap((diff) => (diff[part] ?? '').split(', ').map((name) => joinPath(diff.path, name))).join(', ');
  const one: FieldDiff = {
    ...first,
    kind: apart.some(({ kind }) => kind === 'missing_required') ? 'missing_required' : 'extra_field',
    path: '',
    expected: namesOf('expected'),
    actual: namesOf('actual'),
  };
  return [...diffs.filter((diff) => !apart.includes(diff)), { ...one, message: describeDiff({ ...one, message: '' }) }];
};

/**
 * The same comparison, starting from two references rather than two entries.
 *
 * What an edge carries is a reference, and a reference is not always a name: a
 * handler may answer with a shape written out in place, or with a plain string.
 * Insisting on a registry entry at the top would leave those unchecked for no
 * reason, since everything below the top is already compared as references.
 */
export const diffRefs = (
  senderRef: TypeRefAst,
  receiverRef: TypeRefAst,
  resolve: (id: string) => TypeEntry | undefined,
  options: CompareOptions = {},
): CompareResult => {
  const walk: Walk = {
    resolve,
    disable: options.disableRules ?? [],
    whitelist: options.whitelist === true,
    forbid: options.whitelist === true && options.forbid === true,
    emptyIsWritten: options.emptyIsWritten === true,
    emptyWrittenAt: options.emptyWrittenAt ?? [],
    missingRules: options.missingRules ?? [],
    diffs: [],
    rules: new Set(),
    open: new Set(),
    isWire: options.isWire === true || isCheckedRef(senderRef, resolve) || isCheckedRef(receiverRef, resolve),
  };
  const onWire = (ref: TypeRefAst): TypeRefAst => (!walk.isWire || walk.disable.includes('date-string') ? ref : rename(ref, 'Date', 'string'));
  compareConverting(walk, onWire(senderRef), onWire(receiverRef), '', Math.max(1, options.depth ?? DEFAULT_DEPTH), options.converts);
  return { diffs: inOneSentence(walk.diffs).sort(order), rulesApplied: [...walk.rules].sort() };
};

/**
 * What one side sends against what the other declares, field by field.
 *
 * The published shape of the comparison: a list of disagreements and nothing
 * else. `diffTypes` is the same walk plus the rules it applied, which the
 * report needs and a caller comparing two types by hand does not.
 */
export const compareTypes = (
  senderEntry: TypeEntry,
  receiverEntry: TypeEntry,
  registry: TypeRegistry,
  options: CompareOptions = {},
): FieldDiff[] =>
  diffTypes(
    senderEntry,
    receiverEntry,
    // Own keys only, for the same reason `lookup.type` reads that way (R130).
    (id) => (Object.hasOwn(registry, id) ? registry[id] : undefined),
    options,
  ).diffs;
