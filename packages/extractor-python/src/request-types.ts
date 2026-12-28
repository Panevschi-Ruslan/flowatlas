/**
 * What a request sends and what its answer is read as (P439), by the models
 * of the service (P438). Written only where the code says it: what is handed
 * to `json=`, and a model that is made of `response.json()` (`answers.ts`).
 */
import { formatTypeRef, type TypeRefAst, type TypeRefField } from '@flowatlas/core';
import { ANY, isUnknown, literalOf, type Annotations, type Kind } from './annotations.js';
import { Answers } from './answers.js';
import type { Handled } from './changed.js';
import { definitionsAt } from './definitions.js';
import type { ClassInfo, Reads } from './meaning.js';
import { Origins, type Step } from './origins.js';
import type { Located, Place, Values } from './settings.js';
import type { Changes, Shapes } from './shapes.js';
import { lastOf } from './survey.js';
import { childrenOf, isStatement, type CallExpression, type Expression } from './syntax/index.js';

export interface Sent {
  readonly bodyType: string | null;
  readonly bodyFrom?: 'literal';
  readonly bodyKeys?: readonly string[];
}

const NOTHING: Sent = { bodyType: null };
const UNKNOWN: TypeRefAst = { kind: 'primitive', name: 'unknown' };
const primitive = (name: string): TypeRefAst => ({ kind: 'primitive', name });

const DUMPS: ReadonlySet<string> = new Set(['model_dump', 'dict']);

export class RequestTypes {
  readonly #origins: Origins;
  readonly #answers: Answers;

  constructor(
    private readonly values: Values,
    private readonly annotations: Annotations,
    private readonly shapes: Shapes,
  ) {
    this.#origins = new Origins(values);
    this.#answers = new Answers(values, annotations, shapes);
  }

  /** What the function that makes a request reads its answer as; `null` where it does not say, or says two things. */
  received(request: CallExpression, { info }: Place): string | null {
    return info === undefined ? null : this.#answers.of(request, info);
  }

  sent(json: Located | undefined, request: CallExpression): Sent {
    if (json === undefined) return NOTHING;
    const { value, place, steps } = this.#origins.of(json);
    const kind = this.#kindOf(value, place);
    // A model stays what its class says, whoever has it; a dict is what was left of it.
    if (value.kind !== 'dict' && this.#isModel(kind)) return { bodyType: this.shapes.refOf(this.shapes.models.sideOf(kind, 'sent'), 'sent') };
    const done = this.#handled(steps, new Set([request]));
    if (done.isLost) return NOTHING;
    if (value.kind === 'dict') return this.#written(value, place, done);
    const ref = this.#dumped(value, place);
    if (ref === undefined || done.isOpen) return NOTHING;
    if (done.added.size === 0) return { bodyType: ref.type };
    // One put in under the name of a field is of a type nobody read.
    return ref.names === undefined || [...done.added].some((each) => ref.names?.has(each)) ? NOTHING : { bodyType: `${ref.type}&object` };
  }

  /** What was done to a value under all its names. */
  #handled(steps: readonly Step[], but: ReadonlySet<Expression>): Handled {
    const all = steps.map(({ place, name }) => this.values.handling.of(place, name, but));
    return { isLost: all.some(({ isLost }) => isLost), isOpen: all.some(({ isOpen }) => isOpen), added: new Set(all.flatMap(({ added }) => [...added])) };
  }

  /** A dict written out. One with `**more` in it, or that is changed later, may hold what nobody sees here (R239). */
  #written({ entries }: Extract<Expression, { kind: 'dict' }>, place: Place, done: Handled): Sent {
    const fields = new Map<string, TypeRefField>();
    let isOpen = done.isOpen || done.added.size > 0;
    for (const { key, value } of entries) {
      const name = key === undefined ? undefined : literalOf(key);
      if (typeof name !== 'string') {
        isOpen = true;
        // What comes after may write over what is known.
        for (const [had, field] of fields) fields.set(had, { ...field, type: UNKNOWN });
        continue;
      }
      fields.set(name, { name, optional: false, type: this.#typeOf(value, place) });
    }
    for (const [name, field] of fields) if (done.isOpen || done.added.has(name)) fields.set(name, { ...field, type: UNKNOWN });
    const object: TypeRefAst = { kind: 'object', fields: [...fields.values()] };
    if (isOpen) return { bodyType: fields.size === 0 ? null : formatTypeRef({ kind: 'intersection', members: [object, primitive('object')] }) };
    return { bodyType: formatTypeRef(object), bodyFrom: 'literal', bodyKeys: [...fields.keys()] };
  }

  /** The type of a value in a dict: what is written out, or a name that is typed. Anything else claims nothing. */
  #typeOf(value: Expression, place: Place): TypeRefAst {
    const read = literalOf(value);
    if (read === null) return primitive('null');
    if (read !== undefined) return primitive(typeof read);
    if (value.kind === 'fstring') return primitive('string');
    if (value.kind === 'dict') {
      const { entries } = value;
      const names = entries.map(({ key }) => (key === undefined ? undefined : literalOf(key)));
      if (!names.every((each) => typeof each === 'string')) return UNKNOWN;
      return { kind: 'object', fields: entries.map((each, i) => ({ name: String(names[i]), optional: false, type: this.#typeOf(each.value, place) })) };
    }
    const kind = this.#kindOf(value, place);
    // Only what is one kind of JSON value whoever wrote it.
    return kind.is === 'scalar' && (kind.name === 'string' || kind.name === 'number' || kind.name === 'boolean') ? primitive(kind.name) : UNKNOWN;
  }

  /** `item`, `item.model_dump()`, `jsonable_encoder(item)`; `names` are those of its fields, where they are what is sent. */
  #dumped(value: Expression, place: Place): { readonly type: string; readonly names?: ReadonlySet<string> } | undefined {
    if (value.kind === 'call' && value.callee.kind === 'attribute' && DUMPS.has(value.callee.name)) {
      const kind = this.#kindOf(value.callee.object, place);
      const byAlias = value.callee.name === 'model_dump' && !value.keywords.some(({ name }) => name === 'by_alias') ? this.#dumpsByAlias(kind) : false;
      const changes = byAlias === undefined ? undefined : changesOf(value, byAlias);
      if (!this.#isModel(kind) || changes === undefined) return undefined;
      const type = this.#shaped(kind, changes);
      const info = classIn(kind);
      return type === undefined ? undefined : { type, ...(changes.byAlias || info === undefined ? {} : { names: new Set(this.values.classes.namesOf(info)) }) };
    }
    if (value.kind === 'call' && lastOf(value.callee) === 'jsonable_encoder' && value.args[0] !== undefined && value.keywords.length === 0) return this.#dumped(value.args[0], place);
    const kind = this.#kindOf(value, place);
    return this.#isModel(kind) ? { type: this.shapes.refOf(this.shapes.models.sideOf(kind, 'sent'), 'sent') } : undefined;
  }

  /** The type of a model as a dump of it is written. */
  #shaped(kind: Kind, changes: Changes): string | undefined {
    const own = this.shapes.models.sideOf(kind, 'sent');
    const inline = this.shapes.inline(own, changes);
    if ('unread' in inline) return undefined;
    const plain = this.shapes.inline(own, { byAlias: true, defaults: false, nulls: false, include: undefined, exclude: undefined });
    return 'ref' in plain && plain.ref === inline.ref ? this.shapes.refOf(own, 'sent') : inline.ref;
  }

  /**
   * Whether `model_dump()` writes the aliases though nobody asks it to:
   * `serialize_by_alias` in the configuration of the model
   * (https://pydantic.dev/docs/validation/latest/api/pydantic/config/).
   * `undefined` where that is not read, or a model inside it says otherwise.
   */
  #dumpsByAlias(kind: Kind): boolean | undefined {
    const info = classIn(kind);
    if (info === undefined) return undefined;
    const said = [...this.#within(info, new Set())].map((each) => this.values.classes.saidOf(each, 'serialize_by_alias') ?? false);
    const [own] = said;
    return typeof own === 'boolean' && said.every((each) => each === own) ? own : undefined;
  }

  /** A model and those its fields hold, itself first. */
  #within(info: ClassInfo, seen: Set<ClassInfo>): ReadonlySet<ClassInfo> {
    if (seen.has(info)) return seen;
    seen.add(info);
    const go = (each: Expression, reads: Reads): void => {
      const found = this.annotations.classOf(each, reads);
      if (found !== undefined) this.#within(found, seen);
      else for (const child of childrenOf(each)) if (!isStatement(child)) go(child, reads);
    };
    for (const own of this.values.classes.lineOf(info)) for (const each of own.statement.body) if (each.kind === 'assignment' && each.annotation !== undefined) go(each.annotation, own.reads);
    return seen;
  }

  #isModel(kind: Kind): boolean {
    if (kind.is === 'annotated' || kind.is === 'marked') return this.#isModel(kind.of);
    return kind.is === 'class' && this.shapes.models.of(kind).isModel === true;
  }

  /** What kind of thing a value is: by the class it was made of, or by the annotation of the name. */
  #kindOf(value: Expression, place: Place): Kind {
    const origin = this.#origins.of({ value, place });
    if (origin.value.kind === 'call') {
      const made = this.values.of(origin.value.callee, origin.place);
      return made.is === 'class' ? { is: 'class', info: made.info, args: [] } : ANY;
    }
    const { info } = origin.place;
    if (origin.value.kind !== 'name' || info === undefined || this.values.isRebound(origin.value.id, info)) return ANY;
    const { id } = origin.value;
    const parameter = info.fn.parameters.find((each) => each.name === id);
    const reaching = definitionsAt(info.fn.body, id, origin.value);
    if (parameter?.annotation === undefined || reaching.some(({ how }) => how !== 'before')) return ANY;
    const kind = this.annotations.read(parameter.annotation, info.reads);
    return isUnknown(kind) ? ANY : kind;
  }
}

const classIn = (kind: Kind): ClassInfo | undefined => (kind.is === 'annotated' || kind.is === 'marked' ? classIn(kind.of) : kind.is === 'class' ? kind.info : undefined);

/** What `model_dump(…)` is told; `undefined` where that is more than this reads. */
const changesOf = ({ args, keywords }: CallExpression, isAliased: boolean): Changes | undefined => {
  const flags = new Map<string, boolean>();
  for (const { name, value } of keywords) {
    if (name === 'mode') continue;
    const read = literalOf(value);
    if (name === undefined || typeof read !== 'boolean') return undefined;
    flags.set(name, read);
  }
  const known = ['by_alias', 'exclude_unset', 'exclude_defaults', 'exclude_none'];
  if (args.length > 0 || [...flags.keys()].some((each) => !known.includes(each))) return undefined;
  return { byAlias: flags.get('by_alias') ?? isAliased, defaults: flags.get('exclude_unset') === true || flags.get('exclude_defaults') === true, nulls: flags.get('exclude_none') === true, include: undefined, exclude: undefined };
};
