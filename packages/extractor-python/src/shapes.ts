/**
 * The models of a service in the type registry (P438), and how one is referred to.
 *
 * A model whose two shapes are one has one entry, `type:catalog#Item`. Where
 * they differ, that is the one received, and `type:catalog#Item.sent` the other:
 * a dot is part of a name to the reader of references, and no class can be
 * called that. A model that holds one with two shapes has two itself, since
 * they refer to different things.
 *
 * What is written beside a field or an entry says what a comparison needs and
 * nothing of the language it was read from.
 */
import { formatTypeRef, makeTypeId, structuralHash, type GraphBuilder, type TypeEntry, type TypeField, type TypeRefAst, type TypeRegistry } from '@flowatlas/core';
import { ANY, keyOf, unionOf, type Kind } from './annotations.js';
import { ofField, ofItems, ofValues, whyNotOfFields, type Filters, type Onward } from './filters.js';
import type { ClassInfo } from './meaning.js';
import { isNullable, type Field, type Model, type Models } from './models.js';

export type Which = 'received' | 'sent';
type ClassKind = Extract<Kind, { is: 'class' }>;

/** A class an annotation names and nothing here has. */
export interface Missing {
  readonly text: string;
  readonly file: string;
  readonly line: number;
}

/** A name in JSON that is worked out as the program runs, and the models that have it: a base gives its own to several. */
export interface ComputedName {
  readonly models: ReadonlySet<string>;
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly all: boolean;
}

/** What a route has done to an answer before it is written. */
export interface Changes extends Filters {
  readonly byAlias: boolean;
  /** `exclude_unset`, `exclude_defaults`: what nobody gave a value may be left out. */
  readonly defaults: boolean;
  /** `exclude_none`. */
  readonly nulls: boolean;
}

/** Where in an answer the writing of it in place is. */
interface Spot {
  readonly isOutside: boolean;
  readonly within: ReadonlySet<string>;
  readonly depth: number;
}

export type Converts = Readonly<Record<string, readonly string[]>>;

const UNKNOWN: TypeRefAst = { kind: 'primitive', name: 'unknown' };
const primitive = (name: string): TypeRefAst => ({ kind: 'primitive', name });

/** How deep an answer written out in place goes, and how many models it may hold. */
const MAX_INLINE = 6;

/** An entry before it is known what the entries it refers to are. */
type Draft = Omit<TypeEntry, 'structuralHash'>;

export class Shapes {
  readonly missing = new Map<string, Missing>();
  readonly computed = new Map<string, ComputedName>();
  readonly #drafts = new Map<string, Draft>();
  readonly #differs = new Map<string, boolean>();
  readonly #ids = new Map<string, string>();
  readonly #first = new Map<string, ClassInfo>();

  constructor(
    readonly models: Models,
    private readonly service: string,
    classes: readonly ClassInfo[],
  ) {
    // Of two classes of one name the first by its file has the plain id, whatever refers to which first.
    const placed = [...classes].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
    for (const each of placed) if (!this.#first.has(each.name)) this.#first.set(each.name, each);
  }

  /** A type as one side has it, with every model it names put in the registry. */
  refOf(kind: Kind, which: Which): string {
    return formatTypeRef(this.#refOf(kind, which, (each) => this.#registered(each, which)));
  }

  /** The other kinds of JSON value each kind of value is made from where it is received. */
  convertsOf(kind: Kind): Converts | undefined {
    const found = new Map<string, Set<string>>();
    const add = (to: string, from: readonly string[]): void => void found.set(to, new Set([...(found.get(to) ?? []), ...from]));
    const visit = (each: Kind, seen: ReadonlySet<string>): void => {
      if (each.is === 'array' || each.is === 'record') visit(each.of, seen);
      else if (each.is === 'union') for (const member of each.members) visit(member, seen);
      else if (each.is === 'scalar' && each.strict !== true) {
        if (each.name === 'number') add('number', ['string', 'boolean']);
        else if (each.name === 'boolean') add('boolean', ['string', 'number']);
        else if (['moment', 'time', 'duration', 'string'].includes(each.name)) add('string', ['number']);
      } else if (each.is === 'class' && !seen.has(keyOf(each))) {
        const model = this.models.of(each);
        if (model.is === 'root' && model.root !== undefined) visit(model.root.received, new Set([...seen, keyOf(each)]));
        if (model.values?.some((value) => typeof value === 'number') === true) add('number', ['string']);
      }
    };
    visit(kind, new Set());
    if (found.size === 0) return undefined;
    return Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([to, from]) => [to, [...from].sort()]));
  }

  /** Why something in a type was not read, the first reason where there are several. */
  whyUnread(kind: Kind, which: Which, seen: ReadonlySet<string> = new Set()): string | undefined {
    switch (kind.is) {
      case 'unknown':
        return kind.why;
      case 'array':
      case 'record':
      case 'annotated':
      case 'marked':
        return this.whyUnread(kind.of, which, seen);
      case 'union':
        return kind.members.map((each) => this.whyUnread(each, which, seen)).find((each) => each !== undefined);
      case 'class': {
        const key = keyOf(kind);
        if (seen.has(key)) return undefined;
        const model = this.models.of(kind);
        return model[which].unread ?? (model.root === undefined ? undefined : this.whyUnread(model.root[which], which, new Set([...seen, key])));
      }
      default:
        return undefined;
    }
  }

  /** Every entry asked for, sealed and handed to the graph. */
  write(builder: GraphBuilder): void {
    const registry: TypeRegistry = Object.fromEntries([...this.#drafts].map(([id, draft]) => [id, { ...draft, structuralHash: '' }]));
    for (const [id, draft] of [...this.#drafts].sort(([a], [b]) => (a < b ? -1 : 1))) {
      builder.addType(id, { ...draft, structuralHash: structuralHash({ ...draft, structuralHash: '' }, registry) });
    }
  }

  #refOf(kind: Kind, which: Which, idOf: (kind: ClassKind) => TypeRefAst, seen: ReadonlySet<string> = new Set()): TypeRefAst {
    const next = (each: Kind): TypeRefAst => this.#refOf(each, which, idOf, seen);
    switch (kind.is) {
      case 'scalar':
        switch (kind.name) {
          case 'number':
          case 'boolean':
            return primitive(kind.name);
          case 'moment':
            return primitive('Date');
          case 'decimal':
            return { kind: 'union', members: [primitive('string'), primitive('number')] };
          default:
            return primitive('string');
        }
      case 'null':
        return primitive('null');
      case 'literal': {
        const members = kind.values.map((value): TypeRefAst => ({ kind: 'literal', value }));
        return members.length === 1 && members[0] !== undefined ? members[0] : { kind: 'union', members };
      }
      case 'array':
        return { kind: 'array', element: next(kind.of) };
      case 'record': {
        const of = next(kind.of);
        return isUnknownRef(of) ? primitive('object') : { kind: 'generic', name: 'Record', args: [primitive('string'), of] };
      }
      case 'union': {
        const members = kind.members.map(next);
        // One member that could be anything is a choice that claims nothing.
        if (members.some(isUnknownRef)) return UNKNOWN;
        const flat = members.flatMap((each) => (each.kind === 'union' ? each.members : [each]));
        const seenRefs = new Set<string>();
        const kept = flat.filter((each) => !seenRefs.has(formatTypeRef(each)) && seenRefs.add(formatTypeRef(each)) !== undefined);
        return kept.length === 1 && kept[0] !== undefined ? kept[0] : { kind: 'union', members: kept };
      }
      case 'class': {
        const model = this.models.of(kind);
        if (model.is === 'none' && model.received.unread === undefined) return UNKNOWN;
        const root = model.root?.[which];
        if (root === undefined || (model.is === 'fields' && which === 'received')) return idOf(kind);
        const key = keyOf(kind);
        // `RootModel[list["Tree"]]` holds itself, and has no entry that could be referred to.
        return seen.has(key) ? UNKNOWN : this.#refOf(root, which, idOf, new Set([...seen, key]));
      }
      case 'annotated':
      case 'marked':
        return next(this.models.sideOf(kind, which));
      case 'unknown':
        if (kind.missing !== undefined) this.missing.set(`${kind.missing.file}:${kind.missing.line} ${kind.missing.text}`, kind.missing);
        return UNKNOWN;
      default:
        return UNKNOWN;
    }
  }

  /** The id a class is known by: its name, with its file where another of that name has the plain one. */
  #baseOf(info: ClassInfo, suffix: string): string {
    const plain = makeTypeId(this.service, `${info.name}${suffix}`);
    if (this.#first.get(info.name) === info && !(suffix !== '' && this.#first.has(`${info.name}${suffix}`))) return plain;
    const again = info.id.slice(info.id.lastIndexOf(info.name) + info.name.length);
    return `${plain}@${`${info.file}${again}`.replace(/[\s"',;<>|&:?()[\]{}]/g, '_')}`;
  }

  #registered(kind: ClassKind, which: Which): TypeRefAst {
    const isSent = which === 'sent' && this.#hasTwo(kind);
    const ref = this.#idAst(kind, isSent ? '.sent' : '', which);
    const id = formatTypeRef(ref);
    const known = `${keyOf(kind)} ${isSent ? 'sent' : 'plain'}`;
    if (this.#ids.has(known)) return ref;
    this.#ids.set(known, id);
    const { info } = kind;
    const model = this.models.of(kind);
    for (const { model: name, file, line, text, all, on } of model.computed) {
      if (!on.includes(which)) continue;
      const place = `${file}:${line} ${text}`;
      this.computed.set(place, { models: new Set([...(this.computed.get(place)?.models ?? []), name]), file, line, text, all });
    }
    const written: Which = isSent ? 'sent' : 'received';
    this.#drafts.set(id, this.#draft(kind, written, (each) => this.#registered(each, written)));
    if (ref.kind === 'id' && ref.args !== undefined && !this.#drafts.has(ref.id)) {
      // The class before anything is put in, which a reader looking for its name finds.
      const parameters = this.models.parametersOf(info).map((each) => each.slice(each.lastIndexOf(':') + 1));
      const bare: ClassKind = { is: 'class', info, args: [] };
      this.#drafts.set(ref.id, { ...this.#draft(bare, written, (each) => this.#registered(each, written)), kind: 'generic', typeParams: parameters });
    }
    return ref;
  }

  #idAst(kind: ClassKind, suffix: string, which: Which): TypeRefAst {
    const id = this.#baseOf(kind.info, suffix);
    if (kind.args.length === 0) return { kind: 'id', id };
    return { kind: 'id', id, args: kind.args.map((each) => this.#refOf(each, which, (inner) => this.#registered(inner, which))) };
  }

  #draft(kind: ClassKind, which: Which, idOf: (kind: ClassKind) => TypeRefAst): Draft {
    const { info } = kind;
    const model = this.models.of(kind);
    // Asked for by the name it has in its id, and told from what is received by it.
    const own = which === 'sent' ? `${info.name}.sent` : info.name;
    const name = kind.args.length === 0 ? own : `${own}<${kind.args.map((each) => shown(each)).join(', ')}>`;
    const shared = { name, declaredIn: `${this.service}#${info.file}` };
    if (model.is === 'values') {
      const values = model.values ?? [];
      // Bare, a text of digits would be the number.
      const isBare = values.every((each) => typeof each === 'number' || !/^-?\d+(?:\.\d+)?$|^true$|^false$|[\s'"|&]/.test(each));
      return isBare
        ? { ...shared, kind: 'enum', members: values.map(String), meta: { wireShape: true } }
        : { ...shared, kind: 'union', members: values.map((value) => formatTypeRef({ kind: 'literal', value })), meta: { wireShape: true } };
    }
    const side = model[which];
    if (side.unread !== undefined || model.is === 'none') return { ...shared, kind: 'unknown', meta: { ...(side.unread === undefined ? {} : { unread: side.unread }) } };
    const args = kind.args.map((each) => formatTypeRef(this.#refOf(each, which, idOf)));
    const meta = {
      wireShape: true,
      ...(side.open ? { open: true } : {}),
      ...(which === 'received' && model.received.refuses ? { refusesUndeclared: true } : {}),
      ...(args.length === 0 ? {} : { typeArgs: args }),
    };
    return { ...shared, kind: 'object', fields: model.fields.flatMap((each) => this.#fieldOf(each, which, idOf) ?? []), meta };
  }

  #fieldOf(field: Field, which: Which, idOf: (kind: ClassKind) => TypeRefAst): TypeField | undefined {
    const side = which === 'received' ? field.takes : field.gives;
    if (side === undefined) return undefined;
    const { takes } = field;
    const converts = which === 'received' ? this.convertsOf(side.kind) : undefined;
    const why = this.whyUnread(side.kind, which);
    const type = formatTypeRef(this.#refOf(side.kind, which, idOf));
    const meta = {
      ...(side.name === field.source ? {} : { sourceName: field.source }),
      ...(which === 'received' && takes !== undefined && takes.others.length > 0 ? { acceptedNames: takes.others } : {}),
      ...(side.unsure ? { presence: 'unread' } : {}),
      ...(converts === undefined ? {} : { converts }),
      ...(why === undefined || !/\bunknown\b|\bobject\b/.test(type) ? {} : { unread: why }),
    };
    return { name: side.name, type, optional: side.optional || side.unsure, ...(Object.keys(meta).length === 0 ? {} : { meta }) };
  }

  /** Whether what is received and what is sent of a class are not the same, in itself or in anything it holds. */
  #hasTwo(kind: ClassKind): boolean {
    const known = this.#differs.get(keyOf(kind));
    if (known !== undefined) return known;
    const seen = new Set<string>();
    const queue: ClassKind[] = [kind];
    let differs = false;
    while (!differs) {
      const each = queue.pop();
      if (each === undefined) break;
      if (seen.has(keyOf(each))) continue;
      seen.add(keyOf(each));
      const plain = (inner: ClassKind): TypeRefAst => {
        queue.push(inner);
        return { kind: 'id', id: `type:_#${keyOf(inner).replace(/[^\w]/g, '_')}` };
      };
      for (const inner of each.args) this.#refOf(inner, 'received', plain);
      differs = comparable(this.#draft(each, 'received', plain)) !== comparable(this.#draft(each, 'sent', plain));
    }
    this.#differs.set(keyOf(kind), differs);
    return differs;
  }

  /**
   * An answer as a route has it written, in place: what the route changes is
   * of that route alone, and not of the model. Says why where something in it
   * cannot be written so.
   */
  inline(kind: Kind, changes: Changes): { readonly ref: string } | { readonly unread: string } {
    const lost: string[] = [];
    const written = this.#inline(kind, changes, { isOutside: true, within: new Set(), depth: MAX_INLINE }, lost);
    const [why] = lost;
    return why === undefined ? { ref: formatTypeRef(written) } : { unread: why };
  }

  #inline(kind: Kind, changes: Changes, spot: Spot, lost: string[]): TypeRefAst {
    const { within, depth, isOutside } = spot;
    const { major, isSure } = this.models.usual;
    const meeting = { major, isSure, isOutside };
    const next = (each: Kind): TypeRefAst => this.#inline(each, changes, spot, lost);
    const inside = (each: Kind, onward: Onward): TypeRefAst => {
      if ('filters' in onward) return this.#inline(each, { ...changes, include: undefined, exclude: undefined, ...onward.filters }, spot, lost);
      lost.push(onward.lost);
      return UNKNOWN;
    };
    switch (kind.is) {
      case 'array':
        return { kind: 'array', element: inside(kind.of, ofItems(changes, meeting, kind.isSet === true)) };
      case 'annotated':
      case 'marked':
        return next(this.models.sideOf(kind, 'sent'));
      case 'record': {
        const of = inside(kind.of, ofValues(changes, meeting));
        return isUnknownRef(of) ? primitive('object') : { kind: 'generic', name: 'Record', args: [primitive('string'), of] };
      }
      case 'union': {
        const members = kind.members.map(next);
        return members.some(isUnknownRef) ? UNKNOWN : { kind: 'union', members };
      }
      case 'class': {
        const model = this.models.of(kind);
        const key = keyOf(kind);
        if (model.is === 'values' || (model.is === 'none' && model.sent.unread === undefined)) return this.#refOf(kind, 'sent', (each) => this.#registered(each, 'sent'));
        if (model.sent.unread !== undefined || model.sent.open) {
          lost.push(model.sent.unread ?? `not every field of ${kind.info.name} was read`);
          return UNKNOWN;
        }
        if (within.has(key) || depth === 0) return UNKNOWN;
        const below: Spot = { isOutside: false, within: new Set([...within, key]), depth: depth - 1 };
        const isFiltered = changes.include !== undefined || changes.exclude !== undefined;
        // Version 1 leaves names out of the object that holds the one value, and not of the value.
        const why = model.root === undefined ? whyNotOfFields(changes, meeting, model.isModel === true) : isFiltered && (major === 1 || !isSure) ? `${kind.info.name} is one value, which has no names to leave out` : undefined;
        if (why !== undefined) {
          lost.push(why);
          return UNKNOWN;
        }
        if (model.root !== undefined) return this.#inline(model.root.sent, changes, below, lost);
        return { kind: 'object', fields: this.#inlineFields(model, changes, (each, filters) => this.#inline(each, { ...changes, ...filters }, below, lost)) };
      }
      default:
        return this.#refOf(kind, 'sent', (each) => this.#registered(each, 'sent'));
    }
  }

  #inlineFields({ fields }: Model, changes: Changes, inner: (kind: Kind, filters: Filters) => TypeRefAst): Extract<TypeRefAst, { kind: 'object' }>['fields'] {
    const { byAlias, defaults, nulls } = changes;
    return fields.flatMap(({ source, gives }) => {
      const filters = ofField(changes, source);
      if (gives === undefined || filters === undefined) return [];
      const mayBeNull = isNullable(gives.kind) || gives.kind.is === 'unknown';
      const kind = nulls ? withoutNull(gives.kind) : gives.kind;
      return [{ name: byAlias ? gives.name : source, optional: gives.optional || (defaults && gives.defaulted) || (nulls && mayBeNull), type: inner(kind, filters) }];
    });
  }
}

const isUnknownRef = (ref: TypeRefAst): boolean => ref.kind === 'primitive' && ref.name === 'unknown';

const withoutNull = (kind: Kind): Kind => {
  if (kind.is !== 'union') return kind;
  const rest = kind.members.filter((each) => each.is !== 'null');
  return rest.length === 0 ? ANY : unionOf(rest);
};

/** What is compared of two sides: not what only a receiver has any use for. */
const comparable = ({ kind, fields, members, meta }: Draft): string =>
  JSON.stringify([
    kind,
    members,
    meta?.['open'],
    meta?.['unread'],
    fields?.map(({ name, type, optional, meta: own }) => [name, type, optional, own?.['sourceName'], own?.['presence'], own?.['unread']]),
  ]);

/** A type as the name of an entry has it. */
const shown = (kind: Kind): string => {
  switch (kind.is) {
    case 'class':
      return kind.info.name;
    case 'scalar':
      return kind.of;
    case 'array':
      return `${shown(kind.of)}[]`;
    case 'union':
      return kind.members.map(shown).join(' | ');
    default:
      return kind.is === 'null' ? 'null' : '…';
  }
};
