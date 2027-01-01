/**
 * What the environment calls the fields of a class of settings (P439).
 *
 * Pydantic reads `orders_url` from `ORDERS_URL` whatever the case of either,
 * so the name is written in upper case unless the class says case matters.
 * The rules are those of
 * https://pydantic.dev/docs/validation/latest/concepts/pydantic_settings/ and,
 * for version 1, of its `Config.env_prefix` and `Field(env=…)`.
 *
 * That page says of an alias that it takes the place of the name with no
 * prefix, unless `env_prefix_target` is `alias` or `all`. What an
 * `alias_generator` makes is an alias like any other, and that of a field of a
 * model inside is behind the name of that model. Which of the two is taken
 * where a field has an alias as well is `alias_priority`
 * (https://pydantic.dev/docs/validation/latest/concepts/alias/).
 */
import { literalOf } from './annotations.js';
import type { ClassInfo, Reads } from './meaning.js';
import { GENERATORS } from './models.js';
import { SETTINGS, type Modules } from './modules.js';
import { lastOf } from './survey.js';
import type { CallExpression, Expression } from './syntax/index.js';

/** An expression, and the class it is written in. */
export interface InClass {
  readonly value: Expression;
  readonly info: ClassInfo;
}

/** One field of a class of settings. */
export interface SettingField {
  /** What the environment calls it, the first that is found taken; none where that is worked out as the program runs. */
  readonly keys: readonly string[];
  readonly default: InClass | undefined;
  /** `default_factory`. */
  readonly factory: Expression | undefined;
  readonly annotation: Expression;
  readonly info: ClassInfo;
}

/** Where the fields of an object are read from, when that is not said by its own class: `ORDERS__` for a model inside the settings. */
export interface Within {
  readonly prefix: string;
  readonly delimiter: string | undefined;
  readonly isCased: boolean;
  /** What goes in front of an alias, where that is not nothing: `env_prefix_target`, or the model a field is inside. */
  readonly aliasPrefix?: string;
  /** How many models deep a variable still names one field, `env_nested_max_split`; any number where it is not said. */
  readonly levels?: number;
}

const MAX_STEPS = 8;

/** What the configuration of a class says in a way this does not read. */
export const UNREAD: unique symbol = Symbol('unread');

/** A class of another package among those one is built on. */
export const OUTSIDE: unique symbol = Symbol('outside');
/** One known to give nothing by a name of its own: `ABC`. */
const BARE = '';

const FIRST: ReadonlySet<string> = new Set(['pydantic.BaseSettings', 'pydantic.v1.BaseSettings']);

export class SettingsClasses {
  constructor(private readonly modules: Modules) {}

  isSettings(info: ClassInfo): boolean {
    return this.modules.isBuiltOn(info, (path) => SETTINGS.has(path));
  }

  #isFirst(info: ClassInfo): boolean {
    return this.modules.isBuiltOn(info, (path) => FIRST.has(path));
  }

  readonly #orders = new Map<string, readonly (ClassInfo | typeof OUTSIDE)[] | undefined>();
  readonly #merged = new Map<string, readonly (ClassInfo | string)[] | undefined>();
  readonly #lines = new Map<string, readonly ClassInfo[]>();

  /**
   * The class and those it is built on, in the order Python looks a name up in
   * (https://docs.python.org/3/howto/mro.html), with {@link OUTSIDE} for one
   * of another package that may have any name; `undefined` where there is no
   * such order, or one is not worked out.
   */
  orderOf(info: ClassInfo): readonly (ClassInfo | typeof OUTSIDE)[] | undefined {
    if (this.#orders.has(info.id)) return this.#orders.get(info.id);
    const found = this.#ordered(info, MAX_STEPS)?.map((each): ClassInfo | typeof OUTSIDE => (typeof each === 'string' ? OUTSIDE : each));
    this.#orders.set(info.id, found);
    return found;
  }

  /** By the class, or by the path of one that is not read here; {@link BARE} has nothing of its own to give. */
  #ordered(info: ClassInfo, steps: number): readonly (ClassInfo | string)[] | undefined {
    if (steps === 0) return undefined;
    // Several bases built on the same ones ask for the order of each many times.
    const key = `${steps} ${info.id}`;
    if (!this.#merged.has(key)) this.#merged.set(key, this.#merge(info, steps));
    return this.#merged.get(key);
  }

  #merge(info: ClassInfo, steps: number): readonly (ClassInfo | string)[] | undefined {
    const bases = info.bases.map((each, i): ClassInfo | string => {
      const base = this.modules.follow(each);
      if (base.kind === 'class') return base.info;
      const written = info.statement.bases[i];
      if (written?.kind === 'name' && written.id === 'object' && info.reads.isFree('object')) return BARE;
      return base.kind !== 'import' ? `${info.id} ${i}` : this.modules.isBareBase(base.path) ? BARE : base.path;
    });
    const above = bases.flatMap((each) => (each === BARE ? [] : [typeof each === 'string' ? [each] : this.#ordered(each, steps - 1)]));
    const left = [...above, bases.filter((each) => each !== BARE)].map((each) => (each === undefined ? undefined : [...each]));
    const order: (ClassInfo | string)[] = [info];
    for (;;) {
      const lines = left.flatMap((each) => (each === undefined || each.length > 0 ? [each] : []));
      if (lines.length === 0) return order;
      if (lines.includes(undefined)) return undefined;
      const known = lines as (ClassInfo | string)[][];
      // The first of a line that comes later in none.
      const next = known.map(([first]) => first).find((first) => known.every((line) => line.indexOf(first ?? '') < 1));
      if (next === undefined) return undefined;
      order.push(next);
      for (const line of known) if (line[0] === next) line.shift();
    }
  }

  /** The class and those of this service it is built on, in that order; in the order they are written where there is none. */
  lineOf(info: ClassInfo): readonly ClassInfo[] {
    const known = this.#lines.get(info.id);
    if (known !== undefined) return known;
    const found = this.orderOf(info)?.flatMap((each) => (each === OUTSIDE ? [] : [each])) ?? this.#writtenOf(info, MAX_STEPS);
    this.#lines.set(info.id, found);
    return found;
  }

  #writtenOf(info: ClassInfo, steps: number, seen = new Map<ClassInfo, number>()): readonly ClassInfo[] {
    if (steps === 0) return [info];
    // All that is above it is in the list already.
    if ((seen.get(info) ?? 0) >= steps) return [];
    seen.set(info, steps);
    const bases = info.bases.flatMap((each) => {
      const base = this.modules.follow(each);
      return base.kind === 'class' ? this.#writtenOf(base.info, steps - 1, seen) : [];
    });
    return [...new Set([info, ...bases])];
  }

  /** How a class says its settings are read; `undefined` where part of that is not written out. */
  withinOf(info: ClassInfo): Within | undefined {
    const [prefix, delimiter, cased, target = 'variable'] = ['env_prefix', 'env_nested_delimiter', 'case_sensitive', 'env_prefix_target'].map((name) => this.saidOf(info, name));
    if (prefix === UNREAD || cased === UNREAD || (target !== 'variable' && target !== 'alias' && target !== 'all')) return undefined;
    const levels = this.saidOf(info, 'env_nested_max_split');
    if (levels === UNREAD) return undefined;
    const front = typeof prefix === 'string' ? prefix : '';
    return {
      ...(typeof levels === 'number' && levels > 0 ? { levels } : {}),
      prefix: target === 'alias' ? '' : front,
      delimiter: typeof delimiter === 'string' ? delimiter : undefined,
      isCased: cased === true,
      ...(target === 'variable' || front === '' ? {} : { aliasPrefix: front }),
    };
  }

  /** One word of the configuration of a class; {@link UNREAD} where it is not written out. */
  saidOf(info: ClassInfo, name: string): string | number | boolean | null | typeof UNREAD | undefined {
    const placed = this.#placed(info, name);
    if (placed === undefined || placed === UNREAD) return placed;
    const read = literalOf(placed.value);
    return read === undefined ? UNREAD : read;
  }

  /**
   * `model_config = SettingsConfigDict(env_prefix="SHOP_")`, a dict of that
   * name, `class Config`, or a keyword of the class. Of two classes one is
   * built on, the versions of Pydantic do not take the same one's word, so
   * what they say differently is {@link UNREAD}.
   */
  #placed(info: ClassInfo, name: string, steps = MAX_STEPS): InClass | typeof UNREAD | undefined {
    if (steps === 0) return UNREAD;
    const { statement } = info;
    const found: (Expression | undefined)[] = statement.keywords.filter((each) => each.name === name).map(({ value }) => value);
    for (const each of statement.body) {
      if (each.kind === 'assignment' && each.value !== undefined && each.targets.some((target) => target.kind === 'name' && target.id === 'model_config')) {
        const { value } = each;
        if (value.kind === 'call') found.push(...value.keywords.filter((keyword) => keyword.name === name).map((keyword) => keyword.value));
        else if (value.kind === 'dict') found.push(...value.entries.filter(({ key }) => key?.kind === 'string' && key.value === name).map((entry) => entry.value));
      }
      if (each.kind !== 'class' || each.name !== 'Config') continue;
      for (const inner of each.body) if (inner.kind === 'assignment' && inner.targets.some((target) => target.kind === 'name' && target.id === name)) found.push(inner.value);
    }
    const last = found.at(-1);
    if (last !== undefined) return { value: last, info };
    const above = info.bases.flatMap((each): (InClass | typeof UNREAD | undefined)[] => {
      const base = this.modules.follow(each);
      return base.kind === 'class' ? [this.#placed(base.info, name, steps - 1)] : [];
    });
    const [first, ...rest] = above.filter((each) => each !== undefined);
    if (first === undefined || first === UNREAD) return first;
    const said = literalOf(first.value);
    return rest.every((each) => each !== UNREAD && (each.value === first.value || (said !== undefined && literalOf(each.value) === said))) ? first : UNREAD;
  }

  /**
   * The alias a generator gives a field that has none; `null` where the class
   * has no generator, `undefined` where what it makes is not worked out: one
   * that comes with Pydantic, and a function of one line over the name, are.
   */
  #generated(info: ClassInfo, name: string): string | null | undefined {
    const placed = this.#placed(info, 'alias_generator');
    if (placed === UNREAD) return undefined;
    if (placed === undefined || literalOf(placed.value) === null) return null;
    return this.#made(placed.value, placed.info.reads, name);
  }

  #hasGenerator(info: ClassInfo): boolean {
    const placed = this.#placed(info, 'alias_generator');
    return placed === UNREAD || (placed !== undefined && literalOf(placed.value) !== null);
  }

  /** `null` where the generator is of another use alone, `AliasGenerator(serialization_alias=…)`: the field is read by its name. */
  #made(by: Expression, reads: Reads, name: string): string | null | undefined {
    if (by.kind === 'other' && by.what === 'LambdaExpression') {
      const [parameter, body, more] = by.children;
      return parameter?.kind === 'name' && body !== undefined && more === undefined ? this.#textOf(body, reads, parameter.id, name) : undefined;
    }
    if (by.kind === 'call' && lastOf(by.callee) === 'AliasGenerator') {
      if (by.keywords.some((each) => each.name === undefined) || by.args.some((each) => each.kind === 'starred')) return undefined;
      // `AliasGenerator(alias, validation_alias, serialization_alias)`, one of them `None` where it is not said.
      const said = (word: string, at: number): Expression | undefined => {
        const found = by.args[at] ?? by.keywords.find((each) => each.name === word)?.value;
        return found === undefined || literalOf(found) === null ? undefined : found;
      };
      const own = said('validation_alias', 1) ?? said('alias', 0);
      return own === undefined ? null : this.#made(own, reads, name);
    }
    if (by.kind !== 'name' && by.kind !== 'attribute') return undefined;
    const found = this.modules.follow(reads.of(by));
    if (found.kind === 'import') return GENERATORS.get(found.path)?.(name);
    if (found.kind !== 'function' || found.info.decorated) return undefined;
    const { fn } = found.info;
    const lines = fn.body.filter((each) => !(each.kind === 'expression' && each.value.kind === 'string'));
    const [parameter, more] = fn.parameters;
    const [only] = lines;
    if (lines.length !== 1 || only?.kind !== 'return' || only.value === undefined || parameter === undefined || more !== undefined) return undefined;
    return this.#textOf(only.value, found.info.reads, parameter.name, name);
  }

  /** The text of an expression over one name whose text is known. */
  #textOf(expression: Expression, reads: Reads, parameter: string, name: string): string | undefined {
    const go = (each: Expression): string | undefined => {
      if (each.kind === 'name') return each.id === parameter ? name : undefined;
      if (each.kind === 'string') return each.bytes ? undefined : each.value;
      if (each.kind === 'fstring') {
        const parts = each.parts.map((part) => (typeof part === 'string' ? part : go(part)));
        return parts.includes(undefined) ? undefined : parts.join('');
      }
      if (each.kind === 'binary' && each.operator === '+') {
        const [left, right] = [go(each.left), go(each.right)];
        return left === undefined || right === undefined ? undefined : left + right;
      }
      if (each.kind !== 'call' || each.keywords.length > 0) return undefined;
      const args = each.args.map(go);
      if (args.includes(undefined)) return undefined;
      const on = each.callee.kind === 'attribute' ? go(each.callee.object) : undefined;
      const [first = '', second = ''] = args as string[];
      if (each.callee.kind === 'attribute' && on !== undefined) {
        if (each.callee.name === 'upper' && args.length === 0) return on.toUpperCase();
        if (each.callee.name === 'lower' && args.length === 0) return on.toLowerCase();
        return each.callee.name === 'replace' && args.length === 2 && first !== '' ? on.split(first).join(second) : undefined;
      }
      return args.length === 1 ? (this.#made(each.callee, reads, first) ?? undefined) : undefined;
    };
    return go(expression);
  }

  /** Version 1's `class Config: fields = {"orders_url": {"env": "ORDERS_BASE"}}`. */
  #listed(info: ClassInfo, name: string): Expression | undefined {
    for (const { statement } of this.lineOf(info)) {
      for (const each of statement.body) {
        if (each.kind !== 'class' || each.name !== 'Config') continue;
        for (const inner of each.body) {
          if (inner.kind !== 'assignment' || !inner.targets.some((target) => target.kind === 'name' && target.id === 'fields')) continue;
          const own = valueIn(inner.value, name);
          const env = valueIn(own, 'env');
          if (own !== undefined) return env ?? (own.kind === 'dict' ? undefined : own);
        }
      }
    }
    return undefined;
  }

  /** A field as declared, with no regard to what the environment calls it. */
  declaredIn(info: ClassInfo, name: string): { readonly annotation: Expression; readonly value: Expression | undefined; readonly info: ClassInfo } | undefined {
    // `base = "…"` in a class built on the one that says `base: str`.
    let nearer: InClass | undefined;
    for (const own of this.lineOf(info)) {
      for (const each of own.statement.body) {
        if (each.kind === 'function' && each.name === name && nearer === undefined) return undefined;
        if (each.kind !== 'assignment' || !each.targets.some((target) => target.kind === 'name' && target.id === name)) continue;
        if (each.annotation !== undefined) return { annotation: each.annotation, value: nearer?.value ?? each.value, info: nearer?.info ?? own };
        if (each.value !== undefined) nearer ??= { value: each.value, info: own };
      }
    }
    return undefined;
  }

  /** Every name a class of settings of the service gives a field. */
  namesOf(info: ClassInfo): readonly string[] {
    return this.lineOf(info).flatMap(({ statement }) =>
      statement.body.flatMap((each) => (each.kind === 'assignment' && each.annotation !== undefined ? each.targets.flatMap((target) => (target.kind === 'name' ? [target.id] : [])) : [])),
    );
  }

  /** A field of the settings, or of a model inside them, where `within` says how that is reached. */
  fieldOf(info: ClassInfo, name: string, within: Within | undefined = this.withinOf(info)): SettingField | undefined {
    const declared = this.declaredIn(info, name);
    if (declared === undefined || name === 'model_config' || isShared(declared.annotation)) return undefined;
    const { annotation, value } = declared;
    const calls = [...fieldCallsIn(annotation), ...(value?.kind === 'call' && isField(value) ? [value] : [])];
    const said = (word: string): Expression | undefined => calls.flatMap(({ keywords }) => keywords.filter((each) => each.name === word)).at(-1)?.value;
    const own = value?.kind === 'call' && isField(value) ? (said('default') ?? value.args[0]) : (value ?? said('default'));
    const isRequired = own === undefined || (own.kind === 'constant' && own.text === '...');
    const field = { default: isRequired ? undefined : { value: own, info: declared.info }, factory: said('default_factory'), annotation, info: declared.info };
    if (within === undefined) return { ...field, keys: [] };
    const cased = (key: string): string => (within.isCased ? key : key.toUpperCase());
    const isFirst = this.#isFirst(info);
    const other = isFirst ? (this.#listed(info, name) ?? said('env')) : (said('validation_alias') ?? said('alias'));
    const front = within.aliasPrefix ?? '';
    // An alias of the lowest priority gives way to a generator, and to there being none of it for what comes in.
    const priority = said('alias_priority');
    const rank = priority === undefined ? 2 : literalOf(priority);
    const isWeak = !isFirst && rank === 1 && this.#hasGenerator(info);
    if (!isFirst && rank !== null && typeof rank !== 'number') return { ...field, keys: [] };
    if (!isWeak && other !== undefined && !(other.kind === 'constant' && other.text === 'None')) return { ...field, keys: aliasesOf(other).map((each) => cased(`${front}${each}`)) };
    const made = isFirst ? null : this.#generated(info, name);
    if (made === undefined) return { ...field, keys: [] };
    return { ...field, keys: [cased(made === null ? `${within.prefix}${name}` : `${front}${made}`)] };
  }
}

const valueIn = (dict: Expression | undefined, name: string): Expression | undefined =>
  dict?.kind === 'dict' ? dict.entries.find(({ key }) => key?.kind === 'string' && key.value === name)?.value : undefined;

const isField = ({ callee }: CallExpression): boolean => lastOf(callee) === 'Field';

/** `ClassVar[str]`, which no setting fills. */
const isShared = (annotation: Expression): boolean => lastOf(annotation) === 'ClassVar';

/** `Annotated[str, Field(alias="SHOP")]`. */
const fieldCallsIn = (annotation: Expression): readonly CallExpression[] =>
  annotation.kind === 'subscript' && lastOf(annotation.object) === 'Annotated' ? annotation.indexes.flatMap((each) => (each.kind === 'call' && isField(each) ? [each] : [])) : [];

/** `"SHOP"`, `AliasChoices("SHOP", "STORE")`, and version 1's list; none where one of them is not text. */
const aliasesOf = (value: Expression): readonly string[] => {
  const all = value.kind === 'call' && lastOf(value.callee) === 'AliasChoices' ? value.args : value.kind === 'list' || value.kind === 'tuple' ? value.items : [value];
  const read = all.map(literalOf);
  return read.every((each) => typeof each === 'string') ? (read as string[]) : [];
};
