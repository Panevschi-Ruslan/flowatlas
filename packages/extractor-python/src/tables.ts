/**
 * The tables a service declares (P441): a class SQLAlchemy or SQLModel maps to
 * one, and a `Table` of its own.
 *
 * A class has a table where its name is written out. One that a function works
 * out, or that depends on what is not read, has none here, and says why.
 *
 * The rules are those of
 * https://docs.sqlalchemy.org/en/20/orm/declarative_tables.html,
 * https://docs.sqlalchemy.org/en/20/orm/declarative_mixins.html (a name a
 * `declared_attr` gives is worked out for each class),
 * https://docs.sqlalchemy.org/en/20/orm/inheritance.html (a class built on one
 * with a table is read from both, and one with no name of its own is in that of
 * the other), and SQLModel's own source for the name it gives a class.
 */
import { literalOf } from './annotations.js';
import type { ClassInfo, FunctionInfo } from './meaning.js';
import type { Modules } from './modules.js';
import { definitionsIn } from './definitions.js';
import type { Place, Thing, Values } from './settings.js';
import { textIn } from './settings.js';
import { lastOf } from './survey.js';
import { walk, type CallExpression, type Expression } from './syntax/index.js';

/**
 * The tables of a class: its own, and before that nothing but those of the
 * classes it is built on. One without says why, and `of` is the class that has
 * a table whose name was not read: the cause is there, and not where it is asked for.
 */
export type Mapped = { readonly own: string; readonly all: readonly string[] } | { readonly why: string; readonly of?: ClassInfo };

/** Where a relationship leads: to tables, and to classes whose table was not read. */
export interface Leading {
  readonly tables: readonly string[];
  readonly hidden: readonly ClassInfo[];
}

const DECLARING = /^sqlalchemy\.(?:orm|orm\.decl_api|ext\.declarative|ext\.declarative\.api)\.(?:DeclarativeBase|DeclarativeBaseNoMeta)$/;
const MAKING_BASE = /^sqlalchemy\.(?:orm|orm\.decl_api|ext\.declarative|ext\.declarative\.api|ext\.automap)\.(?:declarative_base|automap_base)$/;
/** `registry().generate_base()`, which is known by what it is called on. */
const REGISTRY_BASE = /^sqlalchemy\.orm\.(?:decl_api\.)?registry\.generate_base\(\)$/;
const SQLMODEL =/^sqlmodel\.(?:main\.)?SQLModel$/;
const TABLE = /^(?:sqlalchemy(?:\.schema|\.sql|\.sql\.schema|\.sql\.expression)?|sqlmodel)\.(?:Table|table)$/;
const RELATION = /^(?:sqlalchemy\.orm\.(?:relationship|relation|dynamic_loader)|sqlmodel\.(?:main\.)?Relationship)$/;
/** Classes of other packages that give a class built on them no name of a table. */
const CALM = /^(?:sqlalchemy\.(?:orm|ext\.asyncio)\.(?:MappedAsDataclass|AsyncAttrs)|typing\.\w+|typing_extensions\.\w+|abc\.ABC|enum\.\w+|pydantic\.BaseModel)$/;

/** A name of a table, and nothing that may be an address or a sentence. */
const NAME = /^[\p{L}_][\p{L}\p{N}_$.-]{0,127}$/u;

const nameOf = ({ name }: ClassInfo): string => name.slice(name.lastIndexOf('.') + 1);

const assignedIn = ({ statement }: ClassInfo, name: string): readonly Expression[] =>
  statement.body.flatMap((each) => (each.kind === 'assignment' && each.value !== undefined && each.targets.some((target) => target.kind === 'name' && target.id === name) ? [each.value] : []));

/** Whether a class gives a name something in a way that is not one of its own lines: under an `if`. */
const isGivenDeeper = (info: ClassInfo, name: string): boolean => {
  const own = assignedIn(info, name).length + info.statement.body.filter((each) => each.kind === 'function' && each.name === name).length;
  return definitionsIn(info.statement.body, name).length > own;
};

const isAbstract = (info: ClassInfo): boolean => assignedIn(info, '__abstract__').some((each) => literalOf(each) !== false);

/** `return cls.__name__.lower()`, and nothing else. */
const isLoweredName = ({ fn }: FunctionInfo): boolean => {
  const lines = fn.body.filter((each) => !(each.kind === 'expression' && each.value.kind === 'string'));
  const [only] = lines;
  const value = lines.length === 1 && only?.kind === 'return' ? only.value : undefined;
  if (value?.kind !== 'call' || value.args.length > 0 || value.callee.kind !== 'attribute' || value.callee.name !== 'lower') return false;
  const on = value.callee.object;
  return on.kind === 'attribute' && on.name === '__name__' && on.object.kind === 'name' && on.object.id === fn.parameters[0]?.name;
};

export class Tables {
  readonly #known = new Map<string, Mapped>();
  /** The classes with a table, by the last of their names, which is how a text names one. */
  #named: ReadonlyMap<string, readonly ClassInfo[]> | undefined;
  /** The classes built on each, by its id. */
  #under: ReadonlyMap<string, readonly ClassInfo[]> | undefined;

  constructor(
    private readonly values: Values,
    private readonly modules: Modules,
    private readonly classes: readonly ClassInfo[],
  ) {}

  of(info: ClassInfo): Mapped {
    const known = this.#known.get(info.id);
    if (known !== undefined) return known;
    // While it is being found out: a class built on itself has no table.
    this.#known.set(info.id, { why: `${nameOf(info)} is built on itself` });
    const found = this.values.asking.ask<Mapped>(() => this.#find(info), { why: `what ${nameOf(info)} is takes more steps to say than are given to one question` });
    this.#known.set(info.id, found);
    return found;
  }

  /** Whether a class has a table, one whose name was not read too. */
  isMapped(info: ClassInfo): boolean {
    const found = this.of(info);
    return 'own' in found || found.of !== undefined;
  }

  /** The class with a table a class is; none where it may be one of several with tables of their own. */
  classOf({ info, isOpen }: Extract<Thing, { is: 'class' }>): ClassInfo | undefined {
    return this.isMapped(info) && (isOpen !== true || !('shared' in this.ofAny(info))) ? info : undefined;
  }

  /**
   * The tables of a class that may be one built on it, `cls` in a method of a
   * class: only where all of those are in the same tables. `shared`
   * are the tables each of them is in. One that nobody can have made is none
   * of them, unless nothing says that of any other.
   */
  ofAny(info: ClassInfo): Mapped & { readonly shared?: readonly string[] } {
    const own = this.of(info);
    if (!('own' in own)) return own;
    const used = this.values.usedUnder(info);
    const under = (used.length === 0 ? this.#classesUnder(info) : used).map((each) => this.of(each)).filter((each) => 'own' in each || each.of !== undefined);
    if (under.every((each) => 'own' in each && each.own === own.own && each.all.length === own.all.length)) return own;
    return {
      why: `it is on the table of ${nameOf(info)} or of a class built on it, and those are not all the same`,
      shared: own.all.filter((table) => under.every((each) => 'own' in each && each.all.includes(table))),
    };
  }

  /** Whether what is said to be of a class may be of one built on it, in a table of its own. */
  mayBeUnder(info: ClassInfo): boolean {
    return this.values.usedUnder(info).some((each) => this.isMapped(each)) && 'shared' in this.ofAny(info);
  }

  #classesUnder(info: ClassInfo): readonly ClassInfo[] {
    if (this.#under === undefined) {
      const under = new Map<string, ClassInfo[]>();
      for (const each of this.classes) {
        for (const above of this.values.classes.lineOf(each).slice(1)) {
          const known = under.get(above.id) ?? [];
          under.set(above.id, known);
          known.push(each);
        }
      }
      this.#under = under;
    }
    return this.#under.get(info.id) ?? [];
  }

  /** The table a thing is, where it is one written out: `Table("orders", metadata, …)`. */
  named(thing: Thing): string | undefined {
    if (thing.is !== 'made' || !TABLE.test(thing.path)) return undefined;
    const { call, place } = thing;
    const said = call.args[0] ?? call.keywords.find(({ name }) => name === 'name')?.value;
    return said === undefined ? undefined : this.#nameIn(this.values.of(said, place));
  }

  isTable(thing: Thing): boolean {
    return thing.is === 'made' && TABLE.test(thing.path);
  }

  #nameIn(thing: Thing): string | undefined {
    const text = textIn(thing);
    return text !== undefined && NAME.test(text) ? text : undefined;
  }

  #find(info: ClassInfo): Mapped {
    const { classes } = this.values;
    const name = nameOf(info);
    if (isAbstract(info) || this.#isBase(info)) return { why: `${name} is abstract, so it has no table of its own` };
    if (classes.orderOf(info) === undefined) return { why: `the order of the classes ${name} is built on was not worked out` };
    const line = classes.lineOf(info);
    const isModel = this.modules.isBuiltOn(info, (path) => SQLMODEL.test(path));
    if (isModel && !isTableModel(info)) return { why: `${name} is a model of SQLModel with no table=True, so it has no table` };
    if (!isModel && !this.#isDeclared(info)) return { why: `${name} is not known to be a class with a table` };
    if (isModel && line.slice(1).some(isTableModel)) return { why: `${name} is built on another class with table=True` };
    const own = this.#nameFor(info, line, isModel);
    if (typeof own !== 'string') return own;
    // What a class shares with one it is built on is in that one's table.
    if (isModel || this.#isConcrete(info)) return { own, all: [own] };
    const all = [own];
    for (const above of line.slice(1)) {
      if (isAbstract(above) || this.#isBase(above) || !this.#isDeclared(above) || !this.#hasName(above)) continue;
      const found = this.of(above);
      if ('why' in found) return found;
      all.push(...found.all);
    }
    return { own, all: [...new Set(all)] };
  }

  /** The class others are mapped by, `class Base(DeclarativeBase)`: SQLAlchemy maps those built on it, and never it. */
  #isBase({ bases, statement }: ClassInfo): boolean {
    if (statement.decorators.some((mark) => lastOf(mark.kind === 'call' ? mark.callee : mark) === 'as_declarative')) return true;
    return bases.some((each) => {
      const base = this.modules.follow(each);
      return base.kind === 'import' && DECLARING.test(base.path);
    });
  }

  #hasName(info: ClassInfo): boolean {
    return this.values.classes.lineOf(info).some((each) => gives(each, '__tablename__') || gives(each, '__table__'));
  }

  #nameFor(info: ClassInfo, line: readonly ClassInfo[], isModel: boolean): string | { readonly why: string; readonly of?: ClassInfo } {
    const name = nameOf(info);
    if (line.some((each) => isGivenDeeper(each, '__tablename__') || isGivenDeeper(each, '__table__'))) return { why: `the table of ${name} depends on a condition`, of: info };
    const giver = line.find((each) => gives(each, '__table__') || gives(each, '__tablename__'));
    // A class of another package may have a name of its own to give.
    if (giver !== info && !this.#isCalm(line)) return { why: `${name} is built on a class that is not read, which may name its table`, of: info };
    if (giver === undefined) return isModel ? name.toLowerCase() : { why: `${name} says no __tablename__` };
    const on: Thing = { is: 'class', info };
    if (gives(giver, '__table__')) {
      const table = this.values.attributeOf(on, '__table__');
      return this.named(table) ?? { why: `the __table__ of ${name} was not read`, of: info };
    }
    const found = this.values.attributeOf(on, '__tablename__');
    if (found.is === 'function') return isLoweredName(found.info) ? name.toLowerCase() : { why: `the __tablename__ of ${name} is worked out by a function`, of: info };
    return this.#nameIn(found) ?? { why: `the __tablename__ of ${name} is not written out`, of: info };
  }

  /** Whether a class is built on what maps it, or on something that is not read and may. */
  #isDeclared(info: ClassInfo): boolean {
    return this.values.classes.lineOf(info).some((each) => {
      if (each.statement.decorators.some((mark) => /^(?:mapped|mapped_as_dataclass|as_declarative)$/.test(lastOf(mark.kind === 'call' ? mark.callee : mark)))) return true;
      return each.statement.bases.some((written, i) => {
        const base = this.modules.follow(each.bases[i] ?? { kind: 'unread' });
        if (base.kind === 'class') return false;
        if (base.kind === 'import' && DECLARING.test(base.path)) return true;
        if (this.#baseMadeBy(written, each) !== undefined) return true;
        if (this.values.of(written, this.values.moduleOf(each.file)).is === 'made') return false;
        // `from shared.models import Base`: only a class that says its own table is taken for one.
        const isShared = base.kind === 'import' && this.modules.isOutside(base) && !this.modules.isElsewhere(base.path) && !this.modules.isBareBase(base.path) && !CALM.test(base.path);
        return isShared && assignedIn(info, '__tablename__').length > 0;
      });
    });
  }

  /** The call that makes a base, `declarative_base()`: on one way of several too, since the other is `Any` for a type checker. */
  #baseMadeBy(written: Expression, { file }: ClassInfo): CallExpression | undefined {
    const place = this.values.moduleOf(file);
    const thing = this.values.of(written, place);
    if (thing.is === 'made' && MAKING_BASE.test(thing.path)) return thing.call;
    if (written.kind !== 'name') return undefined;
    for (const given of this.values.givenTo(written, place)) {
      if (given === undefined || given === 'handed' || given.value.kind !== 'call') continue;
      const by = this.values.of(given.value, given.place);
      if ((by.is === 'made' && MAKING_BASE.test(by.path)) || (by.is === 'unread' && by.type !== undefined && REGISTRY_BASE.test(by.type))) return given.value;
    }
    return undefined;
  }

  /** Whether no class of another package among these may give a name of a table. */
  #isCalm(line: readonly ClassInfo[]): boolean {
    return line.every((each) =>
      each.statement.bases.every((written, i) => {
        const base = this.modules.follow(each.bases[i] ?? { kind: 'unread' });
        if (base.kind === 'class') return true;
        if (base.kind === 'import') return DECLARING.test(base.path) || SQLMODEL.test(base.path) || CALM.test(base.path);
        if (written.kind === 'name' && written.id === 'object') return true;
        // `declarative_base(cls=Named)`: a class of the service that is no base written here.
        const made = this.#baseMadeBy(written, each);
        return made !== undefined && !made.keywords.some(({ name }) => name === 'cls' || name === undefined);
      }),
    );
  }

  /** `__mapper_args__ = {"concrete": True}`: a class whose rows are all in its own table. */
  #isConcrete({ statement }: ClassInfo): boolean {
    let isConcrete = false;
    walk(
      statement.body.filter((each) => (each.kind === 'function' && each.name === '__mapper_args__') || (each.kind === 'assignment' && each.targets.some((target) => target.kind === 'name' && target.id === '__mapper_args__'))),
      (node) => {
        const said = node.kind === 'dict' ? node.entries.find(({ key }) => key?.kind === 'string' && key.value === 'concrete')?.value : node.kind === 'call' ? node.keywords.find(({ name }) => name === 'concrete')?.value : undefined;
        isConcrete ||= said !== undefined && literalOf(said) !== false;
      },
    );
    return isConcrete;
  }

  // Relationships.

  /** What an attribute of a class leads to where it is a relationship, `Order.items`; `undefined` where it is none that is read. */
  relation(info: ClassInfo, name: string): Leading | undefined {
    for (const each of this.values.classes.lineOf(info)) {
      for (const line of each.statement.body) {
        if (line.kind !== 'assignment' || !line.targets.some((target) => target.kind === 'name' && target.id === name)) continue;
        const { value, annotation } = line;
        const place = this.values.placeIn(each);
        const by = value?.kind === 'call' ? this.values.of(value.callee, place) : undefined;
        if (value?.kind !== 'call' || by?.is !== 'package' || !RELATION.test(by.path)) return undefined;
        const target = this.#targetOf(value, annotation, place);
        const to = target === undefined ? undefined : this.#ledTo(target);
        const between = this.#between(value, place);
        return to === undefined || between === undefined ? undefined : { tables: [...between.tables, ...to.tables], hidden: [...between.hidden, ...to.hidden] };
      }
    }
    return undefined;
  }

  #ledTo(info: ClassInfo): Leading | undefined {
    const mapped = this.of(info);
    if ('own' in mapped) return { tables: mapped.all, hidden: [] };
    return mapped.of === undefined ? undefined : { tables: [], hidden: [mapped.of] };
  }

  #targetOf({ args, keywords }: CallExpression, annotation: Expression | undefined, place: Place): ClassInfo | undefined {
    const said = args[0] ?? keywords.find(({ name }) => name === 'argument')?.value;
    if (said !== undefined) return this.#classIn(said, place);
    const found = new Set<ClassInfo>();
    if (annotation === undefined) return undefined;
    // `Mapped[list["Item"]]`: the one class with a table in it.
    walk([annotation], (node) => {
      if (node.kind === 'string') for (const [word] of node.value.matchAll(/[A-Za-z_]\w*/g)) for (const each of this.#byName(word)) found.add(each);
      if (node.kind !== 'name' && node.kind !== 'attribute') return true;
      const each = this.#classIn(node, place);
      if (each !== undefined) found.add(each);
      return each === undefined;
    });
    const [only] = found;
    return found.size === 1 ? only : undefined;
  }

  #byName(name: string): readonly ClassInfo[] {
    if (this.#named === undefined) {
      const named = new Map<string, ClassInfo[]>();
      for (const each of this.classes) if (this.isMapped(each)) named.set(nameOf(each), [...(named.get(nameOf(each)) ?? []), each]);
      this.#named = named;
    }
    return this.#named.get(name) ?? [];
  }

  #classIn(value: Expression, place: Place): ClassInfo | undefined {
    if (value.kind === 'other' && value.what === 'LambdaExpression' && value.children.length === 1 && value.children[0] !== undefined) return this.#classIn(value.children[0], place);
    if (value.kind === 'string') {
      const [only, more] = this.#byName(value.value.slice(value.value.lastIndexOf('.') + 1));
      return more === undefined ? only : undefined;
    }
    const thing = this.values.of(value, place);
    if (thing.is === 'class') return this.isMapped(thing.info) ? thing.info : undefined;
    // Imported for a type checker alone, which is how two modules name each other's classes.
    const [only, more] = value.kind === 'name' && thing.is === 'unread' ? this.#byName(value.id) : [];
    return more === undefined ? only : undefined;
  }

  /** The table between the two of a relationship of many to many; none where it has none, `undefined` where that is not read. */
  #between({ args, keywords }: CallExpression, place: Place): Leading | undefined {
    const link = keywords.find(({ name }) => name === 'link_model')?.value;
    if (link !== undefined) {
      const found = this.#classIn(link, place);
      return found === undefined ? undefined : this.#ledTo(found);
    }
    if (keywords.some(({ name }) => name === undefined)) return undefined;
    const said = args[1] ?? keywords.find(({ name }) => name === 'secondary')?.value;
    if (said === undefined || literalOf(said) === null) return { tables: [], hidden: [] };
    const inner = said.kind === 'other' && said.what === 'LambdaExpression' && said.children.length === 1 ? said.children[0] : said;
    if (inner === undefined) return undefined;
    if (inner.kind === 'string') return NAME.test(inner.value) ? { tables: [inner.value.slice(inner.value.lastIndexOf('.') + 1)], hidden: [] } : undefined;
    const table = this.tableIn(inner, place);
    return table === undefined ? undefined : { tables: [table], hidden: [] };
  }

  /** `Order.__table__`, where the class is known and its table was not read. */
  hiddenIn(value: Expression, place: Place): ClassInfo | undefined {
    if (value.kind !== 'attribute' || value.name !== '__table__') return undefined;
    const on = this.values.of(value.object, place);
    const mapped = on.is === 'class' ? this.of(on.info) : undefined;
    return mapped === undefined || 'own' in mapped ? undefined : mapped.of;
  }

  /** The one table an expression names itself: a `Table`, or `Order.__table__`. */
  tableIn(value: Expression, place: Place): string | undefined {
    if (value.kind === 'attribute' && value.name === '__table__') {
      const on = this.values.of(value.object, place);
      const mapped = on.is !== 'class' ? undefined : on.isOpen === true ? this.ofAny(on.info) : this.of(on.info);
      if (mapped !== undefined && 'own' in mapped) return mapped.own;
      // `cls.__table__`, which a class built on this one has another of.
      if (on.is === 'class' && on.isOpen === true) return undefined;
    }
    return this.named(this.values.of(value, place));
  }
}

const gives = ({ statement }: ClassInfo, name: string): boolean =>
  statement.body.some((each) => (each.kind === 'function' && each.name === name) || (each.kind === 'assignment' && each.value !== undefined && each.targets.some((target) => target.kind === 'name' && target.id === name)));

/** `class Order(SQLModel, table=True)`. */
const isTableModel = ({ statement }: ClassInfo): boolean => statement.keywords.some(({ name, value }) => name === 'table' && literalOf(value) === true);
