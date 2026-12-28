/**
 * What a class of a service takes and gives as JSON (P438): a Pydantic model,
 * a dataclass, a `TypedDict` or an enum.
 *
 * A model has two shapes. What is received may leave out a field with a
 * default, and what is sent holds it; an alias may be of one side only. Both
 * are read here, field by field, and a side something else decides - a
 * validator that is handed the value first, a base of another package - is
 * unread as a whole, with the reason: a claim is made only by what is on one
 * of the lists below.
 */
import { ANY, filled, isUnknown, keyOf, literalOf, packageNameOf, pathOf, unionOf, type Annotations, type Kind, type Mark, type Placed, type Variables } from './annotations.js';
import { Decorating, type Inside, type NoteHook } from './decorating.js';
import { UNREAD, type ClassInfo, type Reads } from './meaning.js';
import type { Major, PydanticVersion, UsedInCode } from './pydantic-version.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type FunctionStatement, type Statement } from './syntax/index.js';

/** One field, as it is taken. */
export interface Taken {
  readonly name: string;
  /** Other names it is taken by. */
  readonly others: readonly string[];
  readonly kind: Kind;
  readonly optional: boolean;
  /** Whether it may be left out was not known. */
  readonly unsure: boolean;
}

/** One field, as it is given. */
export interface Given {
  readonly name: string;
  readonly kind: Kind;
  readonly optional: boolean;
  /** It has a value nobody need give it, so `exclude_unset` may leave it out. */
  readonly defaulted: boolean;
  readonly unsure: boolean;
}

export interface Field {
  /** Its name in the source. */
  readonly source: string;
  readonly takes: Taken | undefined;
  readonly gives: Given | undefined;
}

/** One side of a model, beside its fields. */
export interface Side {
  /** Why nothing of this side is known. */
  readonly unread?: string;
  /** There may be fields that are not among those read. */
  readonly open: boolean;
}

export interface Model {
  readonly is: 'fields' | 'root' | 'values' | 'none';
  readonly info: ClassInfo;
  readonly fields: readonly Field[];
  readonly received: Side & { readonly refuses: boolean };
  readonly sent: Side;
  /** What a `RootModel` is, on each side. */
  readonly root?: { readonly received: Kind; readonly sent: Kind };
  readonly values?: readonly (string | number)[];
  /** Where an alias is worked out as the program runs. */
  readonly computed: readonly ComputedAlias[];
  /** It is one of Pydantic's own, and no dataclass or `TypedDict`. */
  readonly isModel?: boolean;
}

/** An alias worked out as the program runs, at the place it is written, which may be a base in another file. */
export interface ComputedAlias {
  readonly model: string;
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly all: boolean;
  readonly on: readonly ('received' | 'sent')[];
}

/** One class on the way down to a model, with what its type variables are there. */
interface Level {
  readonly info: ClassInfo;
  readonly variables: Variables;
  readonly by: ReadonlyMap<string, Kind>;
  /** It is built on one of {@link BASES} itself, and is no plain class mixed in. */
  readonly isOwn: boolean;
}

type Family = 'model' | 'root' | 'typed' | 'dataclass' | 'enum' | 'other';

interface Lineage {
  /** The one that wins last, by the order of Python: a base further left over one further right. */
  readonly levels: readonly Level[];
  /** The same by the order version 2 puts settings together in, where a base further right wins with all it has. */
  readonly configured: readonly Level[];
  readonly bases: ReadonlySet<string>;
  readonly rootArgument: Kind | undefined;
  readonly first: boolean;
  readonly unread: string | undefined;
}

interface Config {
  readonly values: ReadonlyMap<string, Placed>;
  readonly unread: string | undefined;
}

const BASES: ReadonlyMap<string, Family> = new Map([
  ['pydantic:BaseModel', 'model'],
  ['pydantic:GenericModel', 'model'],
  ['sqlmodel:SQLModel', 'model'],
  ['pydantic:RootModel', 'root'],
  ['typing:TypedDict', 'typed'],
  ['enum:Enum', 'enum'],
  ['enum:StrEnum', 'enum'],
  ['enum:IntEnum', 'enum'],
]);
/** Bases that add no field and change none. */
const NEUTRAL: ReadonlySet<string> = new Set(['typing:Generic', 'typing:Protocol', 'abc:ABC', 'builtins:object', 'pydantic:BaseConfig', 'builtins:str', 'builtins:int', 'builtins:float']);
const DATACLASS: ReadonlySet<string> = new Set(['dataclasses:dataclass', 'pydantic:dataclass']);
const HARMLESS_DECORATORS: ReadonlySet<string> = new Set([...DATACLASS, 'typing:final', 'typing:runtime_checkable', 'typing:deprecated', 'enum:unique', 'functools:total_ordering']);

/** What is written in an `Annotated` and changes neither what is taken nor what is given. */
const HARMLESS_NOTES: ReadonlySet<string> = new Set(
  ('pydantic:Field pydantic:AfterValidator pydantic:StringConstraints pydantic:Strict pydantic:Tag pydantic:Discriminator pydantic:WithJsonSchema pydantic:UrlConstraints pydantic:AllowInfNan pydantic:FailFast typing:Doc sqlmodel:Field ' +
    'fastapi:Query fastapi:Path fastapi:Body fastapi:Header fastapi:Cookie fastapi:Form fastapi:File fastapi:Depends fastapi:Security').split(' '),
);
const FIRST_VALIDATORS: ReadonlySet<string> = new Set(['pydantic:BeforeValidator', 'pydantic:WrapValidator', 'pydantic:PlainValidator']);
const SERIALIZERS: ReadonlySet<string> = new Set(['pydantic:PlainSerializer', 'pydantic:WrapSerializer']);

/** Settings that change neither a name nor a type. The rest of what a model may be told is looked at by name. */
const HARMLESS_SETTINGS: ReadonlySet<string> = new Set(
  (
    'title model_title_generator field_title_generator str_to_lower str_to_upper str_strip_whitespace str_min_length str_max_length frozen use_enum_values validate_assignment arbitrary_types_allowed from_attributes loc_by_alias ' +
    'ignored_types allow_inf_nan json_schema_extra revalidate_instances validate_default validate_return protected_namespaces hide_input_in_errors defer_build plugin_settings json_schema_serialization_defaults_required ' +
    'json_schema_mode_override regex_engine validation_error_cause use_attribute_docstrings cache_strings serialize_by_alias url_preserve_empty_path val_temporal_unit table registry ' +
    // Of version 1.
    'orm_mode schema_extra allow_mutation validate_all anystr_strip_whitespace anystr_lower anystr_upper min_anystr_length max_anystr_length keep_untouched error_msg_templates smart_union underscore_attrs_are_private copy_on_model_validation ' +
    'arbitrary_types json_loads json_dumps getter_dict post_init_call'
  ).split(' '),
);
/** Those read by name. */
const READ_SETTINGS: ReadonlySet<string> = new Set(
  'extra populate_by_name allow_population_by_field_name validate_by_name validate_by_alias alias_generator strict json_encoders coerce_numbers_to_str ser_json_timedelta ser_json_temporal ser_json_bytes val_json_bytes ser_json_inf_nan'.split(' '),
);

/** Methods by which a class says itself what it takes, or what it gives. */
const TAKES_ITSELF: readonly string[] = ['__init__', '__new__', 'validate', 'model_validate', 'parse_obj'];
const GIVES_ITSELF: readonly string[] = ['dict', '__iter__', 'model_dump'];
const BOTH_ITSELF: readonly string[] = ['__get_pydantic_core_schema__', '__get_validators__', '__init_subclass__', '__pydantic_init_subclass__'];

/** Names of a class body that are settings, and read as such. */
const SETTINGS_NAMES: ReadonlySet<string> = new Set(['model_config', 'Config']);
/** What gives version 1 a method, which it takes no field from. */
const METHOD_MAKERS: ReadonlySet<string> = new Set('builtins:property builtins:classmethod builtins:staticmethod pydantic:validator pydantic:root_validator'.split(' '));

const MAX_BASES = 24;

/** Whether what a class body holds there is of some runs and not of others. */
const isConditional = ({ kind }: Statement): boolean => ['if', 'for', 'while', 'try', 'with', 'match'].includes(kind);

/** The statements inside one, and not those of a function or a class in it. */
const within = (statement: Statement): readonly Statement[] => {
  const found: Statement[] = [];
  walk(childrenOf(statement), (node) => {
    if (!isStatement(node)) return false;
    found.push(node);
    return node.kind !== 'function' && node.kind !== 'class';
  });
  return found;
};

/** What gives a name something in a way that is no assignment. */
const givenBy = (statement: Statement): readonly Expression[] => {
  if (statement.kind === 'for') return [statement.iterable];
  if (statement.kind === 'with') return statement.items.flatMap(({ value, target }) => (target === undefined ? [] : [value]));
  if (statement.kind !== 'from-import') return [];
  return statement.names.map(({ name, alias, line, column }) => ({ kind: 'name', id: alias ?? name, line, column }));
};

/** The names a body gives a value, or `all` it writes. */
const valuedIn = (body: readonly Statement[], all = false): ReadonlySet<string> =>
  new Set(
    body.flatMap((each) => {
      if (each.kind === 'function' || each.kind === 'class') return [each.name];
      return each.kind === 'assignment' && (all || each.value !== undefined) ? each.targets.flatMap((target) => (target.kind === 'name' ? [target.id] : [])) : [];
    }),
  );

const title = (text: string): string => text.replace(/[A-Za-z]+/g, (word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`);
const toPascal = (name: string): string => title(name).replace(/([0-9A-Za-z])_(?=[0-9A-Z])/g, '$1');
/** `pydantic/alias_generators.py`, step by step. */
const toCamel = (name: string): string => (/^[a-z][A-Za-z0-9]*$/.test(name) && !/\d[a-z]/.test(name) ? name : toPascal(name).replace(/^_*[A-Z]/, (start) => start.toLowerCase()));
const toSnake = (name: string): string =>
  name
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/([0-9])([A-Z])/g, '$1_$2')
    .replace(/([a-z])([0-9])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase();
/** Of version 1, whose `to_camel` is what version 2 calls Pascal case. */
const firstToCamel = (name: string): string => name.split('_').map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`).join('');

/** The makers of names Pydantic comes with. */
export const GENERATORS: ReadonlyMap<string, (name: string) => string> = new Map([
  ['pydantic.alias_generators.to_camel', toCamel],
  ['pydantic.alias_generators.to_pascal', toPascal],
  ['pydantic.alias_generators.to_snake', toSnake],
  ['pydantic.utils.to_camel', firstToCamel],
  ['pydantic.utils.to_lower_camel', (name) => firstToCamel(name).replace(/^[A-Z]/, (start) => start.toLowerCase())],
]);

interface Generator {
  readonly alias?: (name: string) => string;
  readonly taken?: (name: string) => string;
  readonly given?: (name: string) => string;
  readonly lost: readonly ('received' | 'sent')[];
}

const isTrue = (placed: Placed | undefined): boolean => placed?.value.kind === 'constant' && placed.value.text === 'True';
const isFalse = (placed: Placed | undefined): boolean => placed?.value.kind === 'constant' && placed.value.text === 'False';
const isConstant = (value: Expression | undefined, text: string): boolean => value?.kind === 'constant' && value.text === text;

/** Whether a value may be `None`, as its type says it. */
export const isNullable = (kind: Kind): boolean =>
  kind.is === 'null' || (kind.is === 'union' && kind.members.some(isNullable)) || ((kind.is === 'annotated' || kind.is === 'marked') && isNullable(kind.of));

const unread = (why: string): Kind => ({ is: 'unknown', why });

/** What an own field is written with. Its value may be given in a class below the one that has its type. */
interface Written {
  readonly name: string;
  readonly annotation: Expression | undefined;
  readonly level: Level;
  readonly value: Expression | undefined;
  /** The class it is last written in, and the line there. */
  readonly at: ClassInfo;
  readonly line: number;
}

/** What `Field(…)`, wherever it is written, says of a field. */
interface Said {
  readonly keywords: Map<string, Placed>;
  spread: boolean;
}

export class Models {
  readonly #known = new Map<string, Model>();
  readonly #lineages = new Map<string, Lineage>();
  readonly #decorating: Decorating;
  #encoders: ReadonlySet<string> | undefined;

  constructor(
    readonly annotations: Annotations,
    private readonly version: PydanticVersion,
    private readonly classes: readonly ClassInfo[],
  ) {
    this.#decorating = new Decorating(annotations);
  }

  get usual(): How {
    const { major, sure } = this.version;
    const isFirst = major === 1 || !sure;
    return { major, isSure: sure, encoders: isFirst ? this.#serviceEncoders : new Set(), strict: false, numbersToText: isFirst };
  }

  /** What a class is, with its type variables filled in. */
  of(kind: Extract<Kind, { is: 'class' }>): Model {
    const key = keyOf(kind);
    const known = this.#known.get(key);
    if (known !== undefined) return known;
    const model = this.#read(kind);
    this.#known.set(key, model);
    return model;
  }

  /** The type variables a class is written with, by what tells each from the others. */
  parametersOf(info: ClassInfo): readonly string[] {
    const own = info.statement.typeParameters;
    if (own !== undefined) return own.map((name) => `${info.id}:${name}`);
    const variables = this.#own(info);
    const bases = info.statement.bases.flatMap((base) => (base.kind === 'subscript' ? [{ base, name: this.annotations.named(base.object, info.reads)?.name }] : []));
    const said = bases.filter(({ name }) => name === 'typing:Generic' || name === 'typing:Protocol');
    const keys = (said.length > 0 ? said : bases).flatMap(({ base }) => base.indexes.flatMap((each) => (each.kind === 'tuple' ? each.items : [each])).flatMap((each) => variablesIn(this.annotations.read(each, info.reads, variables))));
    return [...new Set(keys)];
  }

  #own(info: ClassInfo): Variables {
    return new Map((info.statement.typeParameters ?? []).map((name) => [name, { is: 'variable', key: `${info.id}:${name}` }]));
  }

  #lineageOf(kind: Extract<Kind, { is: 'class' }>): Lineage {
    const key = keyOf(kind);
    const known = this.#lineages.get(key);
    if (known !== undefined) return known;
    const found = this.#lineage(kind.info, kind.args, MAX_BASES);
    this.#lineages.set(key, found);
    return found;
  }

  #lineage(info: ClassInfo, args: readonly Kind[], steps: number): Lineage {
    const { modules } = this.annotations;
    const variables = this.#own(info);
    const by = new Map(this.parametersOf(info).map((key, i) => [key, args[i] ?? ANY]));
    const levels: Level[] = [];
    const configured: Level[] = [];
    const bases = new Set<string>();
    let [first, rootArgument, why]: [boolean, Kind | undefined, string | undefined] = [false, undefined, undefined];
    if (steps === 0) return { levels, configured, bases, first, rootArgument, unread: 'it is built on more classes than this follows' };
    // A base further left wins, so the last is taken first.
    for (let i = info.statement.bases.length - 1; i >= 0; i -= 1) {
      const expression = info.statement.bases[i];
      if (expression === undefined) continue;
      const indexes = expression.kind === 'subscript' ? expression.indexes.flatMap((each) => (each.kind === 'tuple' ? each.items : [each])) : [];
      const given = indexes.map((each) => filled(this.annotations.read(each, info.reads, variables), by));
      const named = expression.kind === 'subscript' ? expression.object : expression;
      const base = modules.follow(info.bases[i] ?? UNREAD);
      if (base.kind === 'class' && base.info !== info) {
        const above = this.#lineage(base.info, given, steps - 1);
        levels.push(...above.levels);
        configured.unshift(...above.configured);
        for (const each of above.bases) bases.add(each);
        first ||= above.first;
        rootArgument ??= above.rootArgument;
        why ??= above.unread;
        continue;
      }
      const known = base.kind === 'import' && modules.isOutside(base) ? packageNameOf(base.path) : this.annotations.named(named, info.reads);
      if (known === undefined || !(BASES.has(known.name) || NEUTRAL.has(known.name))) {
        why ??= `its base ${known === undefined ? 'was not read' : `${known.name.slice(known.name.indexOf(':') + 1)} is of another package`}`;
        continue;
      }
      bases.add(known.name);
      first ||= known.first;
      if (known.name === 'pydantic:RootModel') rootArgument ??= given[0];
    }
    const own: Level = { info, variables, by, isOwn: [...bases].some((each) => BASES.has(each)) };
    levels.push(own);
    configured.push(own);
    return { levels, configured, bases, first, rootArgument, unread: why };
  }

  #familyOf({ levels, bases }: Lineage): Family {
    const found = new Set([...bases].flatMap((each) => BASES.get(each) ?? []));
    for (const each of ['root', 'model', 'typed', 'enum'] as const) if (found.has(each)) return each;
    return levels.some(({ info }) => this.#isDataclass(info)) ? 'dataclass' : 'other';
  }

  #decoratorsOf(info: ClassInfo): readonly (string | undefined)[] {
    return info.statement.decorators.map((each) => this.annotations.named(each.kind === 'call' ? each.callee : each, info.reads)?.name);
  }

  #isDataclass(info: ClassInfo): boolean {
    return this.#decoratorsOf(info).some((each) => each !== undefined && DATACLASS.has(each));
  }

  #read(kind: Extract<Kind, { is: 'class' }>): Model {
    const { info } = kind;
    const lineage = this.#lineageOf(kind);
    const family = this.#familyOf(lineage);
    const nothing = { info, fields: [], computed: [] };
    const none = (why: string | undefined): Model => {
      const side = { open: true, ...(why === undefined ? {} : { unread: why }) };
      return { ...nothing, is: 'none', received: { ...side, refuses: false }, sent: side };
    };
    if (family === 'other') return none(lineage.unread);
    const why = lineage.unread ?? this.#changed(lineage);
    if (why !== undefined) return none(why);
    if (family === 'enum') return this.#enum(kind, lineage) ?? none('its values were not all read');
    return this.#fields(kind, lineage, family);
  }

  /** Why a class is not what its body says, where something else has a hand in it. */
  #changed({ levels }: Lineage): string | undefined {
    for (const { info } of levels) {
      const at = this.#decoratorsOf(info).findIndex((each) => each === undefined || !HARMLESS_DECORATORS.has(each));
      if (at !== -1) return `a decorator on ${info.name} may change it`;
      if (info.statement.keywords.some(({ name }) => name === undefined || name === 'metaclass')) return `${info.name} is made by a metaclass`;
      const own = info.statement.body.find((each) => each.kind === 'function' && BOTH_ITSELF.includes(each.name));
      if (own?.kind === 'function') return `${info.name} has a ${own.name} of its own`;
    }
    return undefined;
  }

  #enum({ info }: Extract<Kind, { is: 'class' }>, { levels, bases }: Lineage): Model | undefined {
    const values: (string | number)[] = [];
    let count = 0;
    for (const level of levels) {
      for (const each of level.info.statement.body) {
        if (each.kind === 'function') {
          if (['_missing_', '__new__', '__init__', '_generate_next_value_'].includes(each.name)) return undefined;
          continue;
        }
        if (each.kind === 'if' || each.kind === 'for' || each.kind === 'while' || each.kind === 'try' || each.kind === 'with') return undefined;
        const [target] = each.kind === 'assignment' ? each.targets : [];
        if (each.kind !== 'assignment' || target?.kind !== 'name' || each.value === undefined || target.id.startsWith('_')) continue;
        count += 1;
        const { value } = each;
        const isAuto = value.kind === 'call' && this.annotations.named(value.callee, level.info.reads)?.name === 'enum:auto';
        const read = isAuto ? (bases.has('enum:StrEnum') ? target.id.toLowerCase() : bases.has('builtins:str') || values.length !== count - 1 ? undefined : count) : literalOf(value);
        if (typeof read !== 'string' && typeof read !== 'number') return undefined;
        // `class Size(str, Enum)` with a number in it, or an `IntEnum` with a text, is turned into the other.
        if (typeof read === 'number' && (bases.has('builtins:str') || bases.has('enum:StrEnum'))) return undefined;
        values.push(read);
      }
    }
    if (values.length === 0) return undefined;
    const side = { open: false };
    return { is: 'values', info, fields: [], computed: [], values: [...new Set(values)], received: { ...side, refuses: false }, sent: side };
  }

  #fields({ info }: Extract<Kind, { is: 'class' }>, lineage: Lineage, family: 'model' | 'root' | 'typed' | 'dataclass'): Model {
    const major: Major = lineage.first ? 1 : this.version.major;
    const isSure = lineage.first || this.version.sure;
    const config = this.#config(lineage, family, major, isSure);
    const { written, conditional } = this.#written(lineage, family, major, isSure);
    const hooks = this.#hooks(lineage.levels, new Set(written.keys()));
    const computed: ComputedAlias[] = [];
    const received: { unread?: string; open: boolean; refuses: boolean } = { open: conditional, refuses: false };
    const sent: { unread?: string; open: boolean } = { open: conditional };

    const nothing = config.unread ?? hooks.all;
    if (nothing !== undefined) received.unread = sent.unread = nothing;
    if (hooks.takes !== undefined) received.unread ??= hooks.takes;
    // Version 2 asks the model's own schema, and not these methods.
    if (hooks.gives !== undefined && (major === 1 || !isSure)) sent.unread ??= hooks.gives;

    const said = config.values.get('extra');
    const extra = said === undefined ? 'ignore' : extraOf(said);
    if (extra === 'allow') {
      received.open = true;
      sent.open = true;
    } else if (extra === 'forbid') received.refuses = true;
    else if (extra === undefined) received.open = sent.open = true;

    const generating = config.values.get('alias_generator');
    const generator: Generator = generating === undefined || isConstant(generating.value, 'None') ? { lost: [] } : this.#generator(generating);
    if (generating !== undefined && generator.lost.length > 0) {
      computed.push({ model: info.name, file: generating.reads.file, line: generating.value.line, text: 'alias_generator', all: true, on: generator.lost });
      for (const each of generator.lost) (each === 'sent' ? sent : received).unread ??= 'its names in JSON are made by a function of its own';
    }
    const byName = ['populate_by_name', 'allow_population_by_field_name', 'validate_by_name'].some((each) => isTrue(config.values.get(each)));
    const onlyByName = isFalse(config.values.get('validate_by_alias'));

    const encoders = new Set([...writtenOtherwise(config.values), ...(major === 1 || !isSure ? this.#serviceEncoders : []), ...this.#encodersOf(config.values.get('json_encoders'))]);
    const how: How = { major, isSure, encoders, strict: isTrue(config.values.get('strict')), numbersToText: isTrue(config.values.get('coerce_numbers_to_str')) || ((major === 1 || !isSure) && family !== 'typed') };
    const context: Context = { how, family, hooks };
    const fields: Field[] = [];
    for (const each of written.values()) {
      const { field, unnamed } = this.#field(each, context, { generator, byName, onlyByName });
      if (unnamed !== undefined) computed.push({ model: each.at.name, file: each.at.file, line: each.line, text: `${each.name}: ${unnamed}`, all: false, on: field?.gives !== undefined ? ['received'] : ['received', 'sent'] });
      if (field === undefined) received.open = sent.open = true;
      else {
        if (field.takes === undefined && unnamed !== undefined) received.open = true;
        if (field.gives === undefined && unnamed !== undefined) sent.open = true;
        fields.push(field);
      }
    }
    for (const each of hooks.computed.values()) {
      const field = this.#computed(each, how, generator);
      if (field === undefined) sent.open = true;
      else fields.push(field);
    }

    if (family === 'root' || written.has('__root__')) return this.#root(info, lineage, fields, received, sent, computed);
    if (hooks.whole !== undefined) {
      const given = this.#returned(hooks.whole);
      if (sent.unread === undefined && given !== undefined && !isUnknown(given) && given.is !== 'record') {
        return { is: 'fields', info, fields, received, sent, computed, root: { received: ANY, sent: given } };
      }
      sent.unread ??= 'a serializer of its own writes it';
    }
    return { is: 'fields', info, fields, received, sent, computed, isModel: family === 'model' };
  }

  /** `RootModel[list[Item]]` is a list of items, and nothing more, on both sides. */
  #root(info: ClassInfo, { rootArgument }: Lineage, fields: readonly Field[], received: Model['received'], sent: Side, computed: Model['computed']): Model {
    const own = fields.find(({ source }) => source === 'root' || source === '__root__');
    const kinds = {
      received: received.unread === undefined ? (own?.takes?.kind ?? rootArgument ?? ANY) : unread(received.unread),
      sent: sent.unread === undefined ? (own?.gives?.kind ?? rootArgument ?? ANY) : unread(sent.unread),
    };
    return { is: 'root', info, fields: [], received, sent, computed, root: kinds };
  }

  /**
   * The fields of every class on the way, a later one in the place of an earlier one of its name.
   *
   * A plain class mixed in has fields for version 2, which asks for the types of
   * the whole class, and none for version 1, which looks into the class itself
   * and the models it is built on. Python gives a field without a value the one
   * any class mixed in has under its name: which of two that is, is not said here.
   */
  #written({ levels }: Lineage, family: Family, major: Major, isSure: boolean): { readonly written: ReadonlyMap<string, Written>; readonly conditional: boolean } {
    const written = new Map<string, Written>();
    const unclear = new Set<string>();
    const mixed = new Set<string>();
    const hasMixed = family === 'model' || family === 'root';
    let conditional = false;
    for (const level of levels) {
      const { info } = level;
      const { statement, reads } = info;
      if (family === 'dataclass' && !this.#isDataclass(info)) continue;
      const isMixed = hasMixed && !level.isOwn;
      if (isMixed && major === 1 && isSure) continue;
      if (isMixed) for (const name of valuedIn(statement.body)) mixed.add(name);
      for (const each of statement.body) {
        if (isConditional(each)) {
          conditional = true;
          for (const name of valuedIn(within(each), true)) unclear.add(name);
        }
        const [target] = each.kind === 'assignment' ? each.targets : [];
        if (each.kind !== 'assignment' || target?.kind !== 'name' || each.targets.length !== 1) continue;
        const { annotation, value } = each;
        const name = target.id;
        if (family !== 'dataclass' && family !== 'typed' && name.startsWith('_') && name !== '__root__') continue;
        if (name === 'model_config') continue;
        const made = value?.kind === 'call' ? this.annotations.named(value.callee, reads)?.name : undefined;
        if (made === 'pydantic:PrivateAttr' || made === 'sqlmodel:Relationship') continue;
        if (annotation === undefined) {
          // Version 1 takes the type from the value; version 2 takes no field without one written.
          // Neither takes one from a function, a property, a method or a class.
          if (family !== 'model' || major === 2) continue;
          const found = value?.kind === 'name' || value?.kind === 'attribute' ? this.annotations.modules.follow(reads.of(value)) : undefined;
          if (found?.kind === 'function' || found?.kind === 'class' || (value !== undefined && this.#isMethod(value, reads))) continue;
          if (found?.kind === 'import') {
            // Of another package, and a function or a value.
            unclear.add(name);
            continue;
          }
          const had = written.get(name);
          written.set(name, { name, annotation: had?.annotation, level: had?.level ?? level, value, at: info, line: each.line });
          continue;
        }
        // Of a field that a model above has too, version 2 takes the one of the model, unless a value is found here.
        if (!isMixed) unclear.delete(name);
        else if (!isSure || written.get(name)?.level.isOwn === true) unclear.add(name);
        written.set(name, { name, annotation, level, value, at: info, line: each.line });
      }
    }
    for (const { name, value } of written.values()) if (value === undefined && mixed.has(name)) unclear.add(name);
    for (const name of unclear) written.delete(name);
    return { written, conditional: conditional || unclear.size > 0 };
  }

  /** `lambda self: 1`, `property(total)`, `validator("name")(strip)`. */
  #isMethod(value: Expression, reads: Reads): boolean {
    if (value.kind === 'other') return value.what === 'LambdaExpression';
    if (value.kind !== 'call') return false;
    const maker = value.callee.kind === 'call' ? value.callee.callee : value.callee;
    return METHOD_MAKERS.has(this.annotations.named(maker, reads)?.name ?? '');
  }

  /** The settings of a model; none where the version decides which of two bases gives one, and nothing says the version. */
  #config(lineage: Lineage, family: Family, major: Major, isSure: boolean): Config {
    const config = this.#configOf(lineage, family, major);
    if (isSure || config.unread !== undefined) return config;
    const other = this.#configOf(lineage, family, major === 1 ? 2 : 1);
    const differing = [...READ_SETTINGS].find((each) => config.values.get(each)?.value !== other.values.get(each)?.value);
    return differing === undefined ? config : { ...config, unread: `which ${differing} it has depends on the version of Pydantic, which nothing says` };
  }

  /**
   * Version 1 looks a setting up as Python looks up a name, the base furthest
   * left first and one that two are built on last. Version 2 puts together all
   * that each base has, from left to right, so the last wins with what it was
   * given itself too. The own settings of a class win over both.
   */
  #configOf({ levels, configured }: Lineage, family: Family, major: Major): Config {
    const values = new Map<string, Placed>();
    const seen = new Set<string>();
    const inOrder = major === 2 ? configured : levels.filter(({ info }, i) => levels.findIndex((each) => each.info === info) === i);
    const isPlain = family === 'model' || family === 'root';
    let why: string | undefined;
    const add = (name: string | undefined, placed: Placed): void => {
      if (name === undefined) why ??= 'a setting of its model_config was not read';
      else values.set(name, placed);
    };
    const addAll = (value: Expression, reads: Reads, steps = 4): void => {
      if (value.kind === 'dict') {
        for (const each of value.entries) {
          const key = each.key === undefined ? undefined : literalOf(each.key);
          if (each.key === undefined && steps > 0) this.#spread(each.value, reads, (inner, at) => addAll(inner, at, steps - 1), () => add(undefined, { value, reads }));
          else add(typeof key === 'string' ? key : undefined, { value: each.value, reads });
        }
      } else if (value.kind === 'call' && ['pydantic:ConfigDict', 'sqlmodel:SQLModelConfig', 'builtins:dict'].includes(this.annotations.named(value.callee, reads)?.name ?? '') && value.args.length === 0) {
        for (const each of value.keywords) {
          if (each.name === undefined && steps > 0) this.#spread(each.value, reads, (inner, at) => addAll(inner, at, steps - 1), () => add(undefined, { value, reads }));
          else add(each.name, { value: each.value, reads });
        }
      } else if (steps > 0) this.#spread(value, reads, (inner, at) => addAll(inner, at, steps - 1), () => add(undefined, { value, reads }));
      else add(undefined, { value, reads });
    };
    for (const { info, isOwn } of inOrder) {
      const { statement, reads } = info;
      // Of a plain class mixed in, version 2 has its model_config, and nobody its Config.
      const isMixed = isPlain && !isOwn;
      for (const each of statement.body) {
        if (isConditional(each) && [...valuedIn(within(each))].some((name) => name === 'model_config' || name === 'Config')) why ??= 'its settings are of one version of Pydantic or the other';
        if (each.kind === 'class' && each.name === 'Config') {
          if (isMixed) continue;
          const found = this.annotations.modules.follow(info.member('Config') ?? UNREAD);
          for (const above of found.kind === 'class' ? this.#lineage(found.info, [], MAX_BASES).levels : []) {
            // One of another class on the way is behind what is between them, to Python.
            if (major === 1 && seen.has(above.info.id)) continue;
            seen.add(above.info.id);
            this.#oldConfig(above.info, add);
          }
          if (found.kind !== 'class' || this.#lineage(found.info, [], MAX_BASES).unread !== undefined) why ??= 'its Config is built on a class that was not read';
          continue;
        }
        const [target] = each.kind === 'assignment' ? each.targets : [];
        if (each.kind !== 'assignment' || target?.kind !== 'name' || each.value === undefined) continue;
        if (target.id === 'model_config' && major === 2) addAll(each.value, reads);
        else if (target.id === '__pydantic_config__' || (target.id === 'Config' && !isMixed)) add(undefined, { value: each.value, reads });
      }
      if (isPlain && isOwn) for (const { name, value } of statement.keywords) add(name, { value, reads });
      for (const each of statement.decorators) if (each.kind === 'call' && each.keywords.some(({ name }) => name === 'config' || name === undefined)) add(undefined, { value: each, reads });
    }
    const strange = [...values.keys()].find((each) => !HARMLESS_SETTINGS.has(each) && !READ_SETTINGS.has(each));
    if (strange !== undefined) why ??= `the setting ${strange} is not one this knows`;
    return { values, unread: why };
  }

  #oldConfig({ statement, reads }: ClassInfo, add: (name: string | undefined, placed: Placed) => void): void {
    for (const each of statement.body) {
      if (each.kind === 'function') {
        // `def alias_generator(cls, name)`; what else is written as a function is asked by the name.
        if (!HARMLESS_SETTINGS.has(each.name)) add(each.name, { value: { kind: 'name', id: each.name, line: each.line, column: each.column }, reads });
        continue;
      }
      const [target] = each.kind === 'assignment' ? each.targets : [];
      if (each.kind === 'assignment' && target?.kind === 'name' && each.value !== undefined) add(target.id, { value: each.value, reads });
      else if (each.kind === 'if' || each.kind === 'for' || each.kind === 'try') add(undefined, { value: { kind: 'constant', text: 'None', line: each.line, column: each.column }, reads });
    }
  }

  /** `**SHARED`, or a name for all of it: what a module gives that name once. */
  #spread(value: Expression, reads: Reads, then: (value: Expression, reads: Reads) => void, otherwise: () => void): void {
    const given = this.annotations.valueOf(value, reads);
    if (given === undefined) otherwise();
    else then(given.value, given.reads);
  }

  #generator({ value, reads }: Placed): Generator {
    const neither: Generator = { lost: ['received', 'sent'] };
    const name = this.annotations.named(value, reads)?.name;
    const known = name === undefined ? undefined : GENERATORS.get(name);
    if (known !== undefined) return { alias: known, lost: [] };
    if (value.kind !== 'call' || value.args.length > 0 || this.annotations.named(value.callee, reads)?.name !== 'pydantic:AliasGenerator') return neither;
    const made: Record<string, (name: string) => string> = {};
    const lost = new Set<'received' | 'sent'>();
    for (const each of value.keywords) {
      const own = this.annotations.named(each.value, reads)?.name;
      const found = own === undefined ? undefined : GENERATORS.get(own);
      if (each.name === undefined || (found === undefined && each.name === 'alias')) return neither;
      if (found === undefined) lost.add(each.name === 'serialization_alias' ? 'sent' : 'received');
      else made[each.name] = found;
    }
    const { alias, validation_alias: taken, serialization_alias: given } = made;
    return { ...(alias === undefined ? {} : { alias }), ...(taken === undefined ? {} : { taken }), ...(given === undefined ? {} : { given }), lost: [...lost] };
  }

  get #serviceEncoders(): ReadonlySet<string> {
    // Version 1 hands the encoders of the model that is answered with down to every model in it.
    this.#encoders ??= new Set(
      this.classes.flatMap(({ statement, reads }) =>
        statement.name !== 'Config' ? [] : statement.body.flatMap((each) => (each.kind === 'assignment' && each.targets[0]?.kind === 'name' && each.targets[0].id === 'json_encoders' && each.value !== undefined ? [...this.#encodersOf({ value: each.value, reads })] : [])),
      ),
    );
    return this.#encoders;
  }

  /** The types an encoder is written for; `*` where that was not read. */
  #encodersOf(placed: Placed | undefined): ReadonlySet<string> {
    if (placed === undefined) return new Set();
    const { value, reads } = placed;
    if (value.kind !== 'dict') return new Set(['*']);
    return new Set(
      value.entries.map(({ key }) => {
        if (key === undefined) return '*';
        const info = this.annotations.classOf(key, reads);
        const name = info === undefined ? this.annotations.named(key, reads)?.name : info.id;
        return name === undefined ? '*' : info === undefined ? name.slice(name.indexOf(':') + 1) : name;
      }),
    );
  }

  /**
   * What the body of a class has to say about what is taken and given: its
   * decorators, and what it is assigned, since `_n = field_validator("tags")(split)`
   * is the same thing written another way. One of a base is asked too where a
   * class below has a method of its name, which both versions keep it for.
   */
  #hooks(levels: readonly Level[], fields: ReadonlySet<string>): Hooks {
    const hooks = noHooks();
    for (const level of levels) {
      const { name: owner, statement } = level.info;
      const inside = this.#decorating.bodyOf(level.info);
      for (const each of statement.body.flatMap((one) => (isConditional(one) ? [one, ...within(one)] : [one]))) {
        if (each.kind === 'function') {
          const { name } = each;
          if (TAKES_ITSELF.includes(name)) hooks.takes ??= `${owner} has a ${name} of its own`;
          if (GIVES_ITSELF.includes(name)) hooks.gives ??= `${owner} has a ${name} of its own`;
          for (const decorator of each.decorators) this.#marked(decorator, { name, fn: each, level, reads: level.info.reads }, inside, hooks, fields);
        } else if (each.kind === 'assignment' && each.value !== undefined) {
          for (const target of each.targets) this.#assigned(target, each.value, each.annotation !== undefined, level, inside, hooks, fields);
        } else if (each.kind === 'expression') {
          const { reads } = level.info;
          // What it gives back is kept by nobody, so a hook in it is none.
          if (each.value.kind === 'call' && !this.#decorating.gives(each.value, inside, this.#noting({ name: '', fn: undefined, level, reads }, noHooks(), each.value))) this.#unknown(each.value, hooks, fields);
          walk([each.value], (node) => void (node.kind === 'named' && this.#assigned(node.target, node.value, false, level, inside, hooks, fields)));
        } else if (each.kind === 'broken') {
          // `@(first if FLAG else second)`, which the parser leaves out with its method.
          hooks.all ??= `a line of the body of ${owner} was not parsed, and may change any field of it`;
        } else {
          for (const value of givenBy(each)) if (!this.#decorating.isFree(value, inside)) this.#unknown(value, hooks, fields);
        }
      }
    }
    return hooks;
  }

  #marked(decorator: Expression, on: Method, inside: Inside, hooks: Hooks, fields: ReadonlySet<string>): void {
    if (!this.#decorating.decorates(decorator, inside,this.#noting(on, hooks, decorator))) this.#unknown(decorator, hooks, fields);
  }

  /** Notes a hook. One that a function of the service makes is handed that function's, and not the method. */
  #noting(on: Method, hooks: Hooks, written: Expression): NoteHook {
    return (decorator, reads) => this.#hook(decorator, decorator === written ? on : { ...on, fn: undefined, reads }, hooks);
  }

  #assigned(target: Expression, written: Expression, isTyped: boolean, level: Level, inside: Inside, hooks: Hooks, fields: ReadonlySet<string>): void {
    if (target.kind === 'tuple' || target.kind === 'list') {
      // `_a, _b = …`: which of them is given what is not asked.
      if (!this.#decorating.isFree(written, inside)) this.#unknown(written, hooks, fields);
      return;
    }
    const name = target.kind === 'name' ? target.id : '';
    const { reads } = level.info;
    if (SETTINGS_NAMES.has(name) || (name.startsWith('__') && name.endsWith('__'))) return;
    const on: Method = { name, fn: undefined, level, reads };
    const isRead = this.#decorating.gives(written, inside, this.#noting(on, hooks, written));
    // One with a type written is a field, whose value is read there.
    if (!isRead && (!isTyped || name.startsWith('_'))) this.#unknown(written, hooks, fields);
  }

  /** What was not followed, and may be a validator or a serializer: the fields it names are unread, or all where it names none. */
  #unknown(written: Expression, hooks: Hooks, fields: ReadonlySet<string>): void {
    const maker = written.kind === 'call' && written.callee.kind === 'call' ? written.callee : written;
    const call = maker.kind === 'call' ? maker : undefined;
    const path = pathOf(call?.callee ?? maker);
    const text = path === undefined ? 'something' : call === undefined ? path : `${path}(…)`;
    const given = [...(call?.args ?? []), ...(call?.keywords ?? []).map(({ value }) => value)].flatMap((each) => (each.kind === 'list' || each.kind === 'tuple' || each.kind === 'set' ? each.items : [each]));
    const isWhole = call === undefined || given.some((each) => each.kind === 'call') || call.args.some((each) => each.kind === 'starred') || call.keywords.some((each) => each.name === undefined);
    const named = given.flatMap((each) => (each.kind === 'string' && fields.has(each.value) ? [each.value] : []));
    if (isWhole || named.length === 0) hooks.all ??= `${text} in its body was not read, and may change any field of it`;
    else for (const each of named) hooks.changed.set(each, `${text} names it in the body of the class, and was not read`);
  }

  /** Whether an expression is one of Pydantic's own hooks, which is then noted. */
  #hook(decorator: Expression, on: Method, hooks: Hooks): boolean {
    const call = decorator.kind === 'call' ? decorator : undefined;
    const name = this.annotations.named(call?.callee ?? decorator, on.reads)?.name;
    const keyword = (asked: string): Expression | undefined => call?.keywords.find((each) => each.name === asked)?.value;
    const mode = keyword('mode');
    const isSpread = call?.keywords.some((each) => each.name === undefined) === true;
    // `after` changes a value that was taken by its type; anything else is handed it before the type is asked.
    const isAfter = !isSpread && (mode === undefined || (mode.kind === 'string' && mode.value === 'after'));
    const isFirst = isSpread || (keyword('pre') !== undefined && !isConstant(keyword('pre'), 'False'));
    const names = (call?.args ?? []).map((each) => (each.kind === 'string' ? each.value : '*'));
    switch (name) {
      case 'pydantic:field_validator':
        if (!isAfter) for (const each of names) hooks.first.set(each, 'a validator is handed the value before its type is asked');
        return true;
      case 'pydantic:validator':
        if (isFirst) for (const each of names) hooks.first.set(each, 'a validator is handed the value before its type is asked');
        return true;
      case 'pydantic:model_validator':
        if (!isAfter) hooks.takes ??= 'a validator is handed all of it before its fields are asked';
        return true;
      case 'pydantic:root_validator':
        if (isFirst) hooks.takes ??= 'a validator is handed all of it before its fields are asked';
        return true;
      case 'pydantic:field_serializer':
        for (const each of names) hooks.serializers.set(each, { ...on, ...(isSpread ? { fn: undefined } : {}), when: keyword('when_used'), returns: keyword('return_type') });
        return true;
      case 'pydantic:model_serializer':
        hooks.whole = { ...on, when: keyword('when_used'), returns: keyword('return_type') };
        return true;
      case 'pydantic:computed_field':
        hooks.computed.set(on.name, { ...on, when: undefined, returns: keyword('return_type'), alias: keyword('alias') ?? (isSpread ? decorator : undefined) });
        return true;
      default:
        return false;
    }
  }

  /** What a method says it gives back. */
  #returned({ fn, level, reads, returns }: Pick<Serializer, 'fn' | 'level' | 'reads' | 'returns'>): Kind | undefined {
    const annotation = returns ?? fn?.returns;
    return annotation === undefined ? undefined : filled(this.annotations.read(annotation, reads, level.variables), level.by);
  }

  #computed(on: Computed, how: How, generator: Generator): Field | undefined {
    const { name: source } = on;
    const own = on.alias === undefined ? undefined : literalOf(on.alias);
    if (on.alias !== undefined && typeof own !== 'string') return undefined;
    const name = typeof own === 'string' ? own : ((generator.given ?? generator.alias)?.(source) ?? source);
    const kind = this.#returned(on) ?? unread('what it gives back is not written');
    return { source, takes: undefined, gives: { name, kind: this.sideOf(kind, 'sent', how), optional: false, defaulted: false, unsure: false } };
  }

  #field(written: Written, context: Context, naming: { readonly generator: Generator; readonly byName: boolean; readonly onlyByName: boolean }): { readonly field?: Field; readonly unnamed?: string } {
    const { name, level, annotation, value, at } = written;
    const { reads } = at;
    const { how, family, hooks } = context;
    const { major, isSure } = how;
    const said: Said = { keywords: new Map(), spread: false };
    const whole = annotation === undefined ? inferred(value) : filled(this.annotations.read(annotation, level.info.reads, level.variables), level.by);
    const marks = marksOf(whole);
    if (marks.has('ClassVar')) return { field: { source: name, takes: undefined, gives: undefined } };
    // A name with `Final` and a value is a field in some versions and none in others, and an `InitVar` is taken and not kept.
    if (marks.has('Final') || marks.has('InitVar')) return {};
    if (whole.is === 'unknown' && annotation !== undefined && this.annotations.named(annotation, level.info.reads)?.name === 'dataclasses:KW_ONLY') return { field: { source: name, takes: undefined, gives: undefined } };

    for (const note of notesOf(whole)) {
      const call = this.#madeBy(note);
      if (call !== undefined && FIELD_MAKERS.has(call.name)) this.#say(said, call);
    }
    let [hasDefault, isRequired, isNone] = [false, false, false];
    if (value !== undefined && family !== 'typed') {
      const made = this.#madeBy({ value, reads });
      if (made !== undefined && FIELD_MAKERS.has(made.name)) this.#say(said, made);
      else if (isConstant(value, '...')) isRequired = true;
      else {
        // What a call gives back may be a `Field(…)`, with a name and a default of its own.
        if (value.kind === 'call' && !this.#isPlainCall(value, reads)) return {};
        if ((value.kind === 'name' || value.kind === 'attribute') && this.annotations.modules.follow(reads.of(value)).kind === 'unread' && this.annotations.valueOf(value, reads) === undefined && value.kind === 'name') return {};
        hasDefault = true;
        isNone = isConstant(value, 'None');
      }
    }
    if (said.spread) return {};
    const { keywords } = said;
    if (isFalse(keywords.get('init'))) return {};
    const own = keywords.get('default');
    if (own !== undefined && isConstant(own.value, '...')) isRequired = true;
    else if (own !== undefined) {
      hasDefault = true;
      isNone = isConstant(own.value, 'None');
    }
    if (keywords.has('default_factory')) hasDefault = true;

    const isOpen = isNullable(whole) || isUnknown(whole);
    const implied = family === 'model' || family === 'root' ? !hasDefault && !isRequired && isOpen : false;
    const isTyped = family === 'typed';
    const mayMiss = isTyped && (marks.has('NotRequired') || (!marks.has('Required') && isFalse(this.#totalOf(level.info))));
    const optional = isTyped ? mayMiss : !isRequired && (hasDefault || (implied && major === 1));
    const unsure = implied && !isSure;

    const names = this.#namesOf(name, keywords, naming);
    if (names === undefined) return { field: { source: name, takes: undefined, gives: undefined }, unnamed: 'its alias is worked out as the program runs' };

    const strict = how.strict || isTrue(keywords.get('strict'));
    const withNull = (kind: Kind): Kind => (isNone && !isNullable(kind) && !isUnknown(kind) ? unionOf([kind, { is: 'null' }]) : kind);
    const changed = hooks.changed.get(name);
    const before = changed ?? hooks.first.get(name) ?? hooks.first.get('*');
    const takenKind = before === undefined ? this.sideOf(major === 1 || !isSure ? withNull(whole) : whole, 'received', { ...how, strict }) : unread(before);
    const serializer = hooks.serializers.get(name) ?? hooks.serializers.get('*');
    const givenKind = changed !== undefined ? unread(changed) : serializer === undefined ? this.sideOf(withNull(whole), 'sent', how) : this.#serialized(serializer, withNull(whole), how);

    const isMarked = notesOf(whole).some((each) => this.isMute(each));
    const exclude = keywords.get('exclude');
    const isKept = exclude === undefined || isFalse(exclude) || isConstant(exclude.value, 'None');
    if (!isKept && !isTrue(exclude)) return {};
    const [first, ...others] = names.taken ?? [];
    return {
      field: {
        source: name,
        takes: first === undefined ? undefined : { name: first, others, kind: takenKind, optional, unsure: unsure || isMarked },
        gives: isKept ? { name: names.given, kind: givenKind, optional: mayMiss || keywords.has('exclude_if'), defaulted: hasDefault || optional, unsure: isMarked } : undefined,
      },
      ...(first === undefined ? { unnamed: 'it is taken from a place inside another value' } : {}),
    };
  }

  /** What a serializer of a field writes, by what it says it gives back. */
  #serialized(serializer: Serializer, kind: Kind, how: How): Kind {
    const { when } = serializer;
    const used = when === undefined ? 'always' : when.kind === 'string' ? when.value : undefined;
    const given = this.#returned(serializer);
    if (given === undefined || used === undefined) return unread('a serializer writes it, and what that gives back is not written');
    const written = this.sideOf(given, 'sent', how);
    return used.endsWith('unless-none') && isNullable(kind) ? unionOf([written, { is: 'null' }]) : written;
  }

  #totalOf({ statement, reads }: ClassInfo): Placed | undefined {
    const value = statement.keywords.find(({ name }) => name === 'total')?.value;
    return value === undefined ? undefined : { value, reads };
  }

  /** The call a note is: `Field(…)` where it is written, or by a name given it once. */
  #madeBy({ value, reads }: Placed): { readonly call: CallExpression; readonly reads: Reads; readonly name: string } | undefined {
    const placed = value.kind === 'call' ? { value, reads } : this.annotations.valueOf(value, reads);
    if (placed?.value.kind !== 'call') return undefined;
    const name = this.annotations.named(placed.value.callee, placed.reads)?.name;
    return name === undefined ? undefined : { call: placed.value, reads: placed.reads, name };
  }

  #say(said: Said, { call, reads }: { readonly call: CallExpression; readonly reads: Reads }): void {
    const [first] = call.args;
    if (first !== undefined) said.keywords.set('default', { value: first, reads });
    for (const { name, value } of call.keywords) {
      if (name === undefined) said.spread = true;
      else said.keywords.set(name, { value, reads });
    }
  }

  /** `datetime(2020, 1, 1)`, `Decimal("0")`, `Address()`: a value, and no `Field(…)`. */
  #isPlainCall({ callee }: CallExpression, reads: Reads): boolean {
    if (this.annotations.classOf(callee, reads) !== undefined) return true;
    const name = this.annotations.named(callee, reads)?.name;
    return name !== undefined && /^(?:builtins|datetime|decimal|uuid|pathlib|os|typing|re):/.test(name);
  }

  /** The names a field has in JSON; nothing where one is worked out, and `taken` empty where it is no key. */
  #namesOf(name: string, keywords: ReadonlyMap<string, Placed>, { generator, byName, onlyByName }: { readonly generator: Generator; readonly byName: boolean; readonly onlyByName: boolean }): { readonly taken: readonly string[] | undefined; readonly given: string } | undefined {
    if (keywords.has('alias_priority')) return undefined;
    const textOf = (asked: string): string | null | undefined => {
      const placed = keywords.get(asked);
      if (placed === undefined || isConstant(placed.value, 'None')) return null;
      const read = this.annotations.modules.textOf(placed.reads.of(placed.value));
      return read === undefined || read.assumed.length > 0 ? undefined : read.text;
    };
    const alias = textOf('alias');
    const given = textOf('serialization_alias');
    if (alias === undefined || given === undefined) return undefined;
    const choices = this.#choicesOf(keywords.get('validation_alias'));
    if (choices === undefined) return undefined;
    const sent = given ?? alias ?? (generator.given ?? generator.alias)?.(name) ?? name;
    if (choices === 'path') return { taken: undefined, given: sent };
    const own = choices ?? [alias ?? (generator.taken ?? generator.alias)?.(name) ?? name];
    return { taken: [...new Set(onlyByName ? [name] : byName ? [...own, name] : own)], given: sent };
  }

  #choicesOf(placed: Placed | undefined): readonly string[] | 'path' | null | undefined {
    if (placed === undefined || isConstant(placed.value, 'None')) return null;
    const { value, reads } = placed;
    if (value.kind === 'call') {
      const name = this.annotations.named(value.callee, reads)?.name;
      if (name === 'pydantic:AliasPath') return 'path';
      if (name !== 'pydantic:AliasChoices' || value.keywords.length > 0) return undefined;
      const texts = value.args.map(literalOf);
      return texts.every((each) => typeof each === 'string') ? texts : 'path';
    }
    const read = this.annotations.modules.textOf(reads.of(value));
    return read === undefined || read.assumed.length > 0 ? undefined : [read.text];
  }

  /**
   * A kind as one side has it: what an `Annotated` in it changes is applied,
   * and what an encoder of the service writes is unread.
   */
  sideOf(kind: Kind, side: 'received' | 'sent', how: How = this.usual): Kind {
    const { encoders, strict, numbersToText } = how;
    const next = (each: Kind): Kind => this.sideOf(each, side, how);
    switch (kind.is) {
      case 'scalar':
        if (side === 'sent') return encoders.has('*') || encoders.has(kind.of) ? unread('an encoder of the service writes it') : sentAs(kind, how);
        return strict || (kind.name === 'string' && !numbersToText) ? { ...kind, strict: true } : kind;
      case 'class':
        return side === 'sent' && (encoders.has('*') || encoders.has(kind.info.id)) ? unread('an encoder of the service writes it') : kind;
      case 'array':
      case 'record':
        return { ...kind, of: next(kind.of) };
      case 'marked':
        return next(kind.of);
      case 'union':
        return unionOf(kind.members.map(next));
      case 'annotated':
        return this.#noted(kind, side, how);
      default:
        return kind;
    }
  }

  isMute({ value, reads }: Placed): boolean {
    const placed = value.kind === 'call' ? { value, reads } : this.annotations.valueOf(value, reads);
    if (placed?.value.kind !== 'call') return false;
    const info = this.annotations.classOf(placed.value.callee, placed.reads);
    if (info === undefined) return false;
    const { levels, unread: why } = this.#lineage(info, [], MAX_BASES);
    return why === undefined && !levels.some((level) => level.info.statement.body.some((each) => each.kind === 'function' && BOTH_ITSELF.includes(each.name)));
  }

  #noted({ of, with: notes }: Extract<Kind, { is: 'annotated' }>, side: 'received' | 'sent', how: How): Kind {
    let isStrict = how.strict;
    for (const note of notes) {
      const { value, reads } = note;
      if (['string', 'number', 'constant', 'fstring'].includes(value.kind)) continue;
      const made = this.#madeBy(note);
      const name = made?.name ?? this.annotations.named(value, reads)?.name;
      if (this.isMute(note)) continue;
      if (name === undefined || (!HARMLESS_NOTES.has(name) && !FIRST_VALIDATORS.has(name) && !SERIALIZERS.has(name) && !name.startsWith('annotated_types:'))) return unread('something in its Annotated was not read');
      if (FIRST_VALIDATORS.has(name) && side === 'received') return unread('a validator is handed the value before its type is asked');
      if (name === 'pydantic:Strict' && (made === undefined || !isConstant(made.call.args[0], 'False'))) isStrict = true;
      if (name === 'pydantic:Field' && made !== undefined && isConstant(made.call.keywords.find((each) => each.name === 'strict')?.value, 'True')) isStrict = true;
      if (SERIALIZERS.has(name) && side === 'sent') {
        const returns = made?.call.keywords.find((each) => each.name === 'return_type')?.value ?? made?.call.args[1];
        const isAlways = made?.call.keywords.every((each) => each.name !== 'when_used') === true;
        return returns === undefined || made === undefined || !isAlways ? unread('a serializer writes it, and what that gives back is not written') : this.sideOf(this.annotations.read(returns, made.reads), side, how);
      }
    }
    return this.sideOf(of, side, { ...how, strict: isStrict });
  }
}

interface Method {
  /** What it is called in the class. */
  readonly name: string;
  /** Not known where it is made by a call and assigned. */
  readonly fn: FunctionStatement | undefined;
  readonly level: Level;
  /** What it is written by, which is of another module where it is only assigned here. */
  readonly reads: Reads;
}

interface Serializer extends Method {
  readonly when: Expression | undefined;
  readonly returns: Expression | undefined;
}

interface Computed extends Serializer {
  readonly alias: Expression | undefined;
}

interface Hooks {
  /** Fields a validator is handed the value of first, `*` for all of them, and why. */
  readonly first: Map<string, string>;
  /** Fields a call nobody could read names, and what it is. */
  readonly changed: Map<string, string>;
  readonly serializers: Map<string, Serializer>;
  readonly computed: Map<string, Computed>;
  /** Why nothing of either side is known. */
  all: string | undefined;
  takes: string | undefined;
  gives: string | undefined;
  whole: Serializer | undefined;
}

const noHooks = (): Hooks => ({ first: new Map(), changed: new Map(), serializers: new Map(), computed: new Map(), all: undefined, takes: undefined, gives: undefined, whole: undefined });

interface Context {
  readonly how: How;
  readonly family: Family;
  readonly hooks: Hooks;
}

export interface How {
  readonly major: Major;
  readonly isSure: boolean;
  readonly encoders: ReadonlySet<string>;
  readonly strict: boolean;
  readonly numbersToText: boolean;
}

const sentAs = (kind: Extract<Kind, { is: 'scalar' }>, { major, isSure }: How): Kind => {
  if (kind.name !== 'duration' && kind.name !== 'decimal') return kind;
  if (!isSure) return unread('its form depends on the version of Pydantic, which nothing says');
  return { is: 'scalar', name: major === 1 ? 'number' : 'string', of: kind.of };
};

const writtenOtherwise = (values: ReadonlyMap<string, Placed>): readonly string[] => [
  ...(values.has('ser_json_timedelta') ? ['timedelta'] : []),
  ...(values.has('ser_json_temporal') ? ['datetime', 'date', 'time', 'timedelta'] : []),
];
const FIELD_MAKERS: ReadonlySet<string> = new Set(['pydantic:Field', 'sqlmodel:Field', 'dataclasses:field']);

const extraOf = ({ value }: Placed): 'allow' | 'forbid' | 'ignore' | undefined => {
  const said = value.kind === 'string' ? value.value : value.kind === 'attribute' ? value.name : undefined;
  return said === 'allow' || said === 'forbid' || said === 'ignore' ? said : undefined;
};

/** Version 1 takes the type of a field with none written from its value. */
const inferred = (value: Expression | undefined): Kind => {
  const read = value === undefined ? undefined : literalOf(value);
  if (typeof read === 'string') return { is: 'scalar', name: 'string', of: 'str' };
  if (typeof read === 'number') return { is: 'scalar', name: 'number', of: 'int' };
  return typeof read === 'boolean' ? { is: 'scalar', name: 'boolean', of: 'bool' } : ANY;
};

const marksOf = (kind: Kind): ReadonlySet<Mark> => {
  const marks = new Set<Mark>();
  let at = kind;
  while (at.is === 'marked' || at.is === 'annotated') {
    if (at.is === 'marked') marks.add(at.mark);
    at = at.of;
  }
  return marks;
};

/** Everything written in the `Annotated` a type is, the innermost first. */
export const notesOf = (kind: Kind): readonly Placed[] => {
  if (kind.is === 'marked') return notesOf(kind.of);
  return kind.is === 'annotated' ? [...notesOf(kind.of), ...kind.with] : [];
};

const variablesIn = (kind: Kind): readonly string[] => {
  switch (kind.is) {
    case 'variable':
      return [kind.key];
    case 'array':
    case 'record':
    case 'marked':
    case 'annotated':
      return variablesIn(kind.of);
    case 'union':
      return kind.members.flatMap(variablesIn);
    case 'class':
      return kind.args.flatMap(variablesIn);
    default:
      return [];
  }
};

/** Names of one version of Pydantic alone, in the code of a service. */
export const usedInCode = (paths: readonly string[], classes: readonly ClassInfo[]): UsedInCode => {
  const names = new Set(paths.filter((each) => each.startsWith('pydantic.') && !each.startsWith('pydantic.v1.')).map((each) => packageNameOf(each).name));
  const assigns = (body: readonly Statement[], name: string): boolean => body.some((each) => each.kind === 'assignment' && each.targets[0]?.kind === 'name' && each.targets[0].id === name);
  const second = ['ConfigDict', 'field_validator', 'model_validator', 'field_serializer', 'model_serializer', 'computed_field', 'RootModel', 'TypeAdapter'].some((each) => names.has(`pydantic:${each}`)) || classes.some(({ statement }) => assigns(statement.body, 'model_config'));
  const first = names.has('pydantic:validator') || names.has('pydantic:root_validator') || classes.some(({ statement }) => statement.name === 'Config' && assigns(statement.body, 'orm_mode'));
  return { first, second };
};
