import {
  evaluateExpression,
  importOf,
  packageOfSpecifier,
  type SegmentsPattern,
} from '@flowatlas/core';
import { Node, SyntaxKind, VariableDeclarationKind, type CallExpression, type ClassDeclaration, type Node as TsNode, type SourceFile } from 'ts-morph';
import type { InProcessBus, InProcessSettingsSite } from './adapters/types.js';
import type { ChannelVia } from './channel-name.js';

/**
 * A bus that lives in one process, its settings read (P408).
 *
 * Such a bus decides two things about every name it is handed: whether a
 * name holding its wildcard words is a pattern at all (the library's
 * `wildcard` option; off unless set), and which character splits a name into
 * segments (`delimiter`; `.` unless set). Both are written where the bus is
 * made - a module's static call or a construction, handed an options object -
 * and both are read there, literal or through a `const`. Where an option is
 * built when the code runs, spread from elsewhere, set differently by two
 * makers, or where no maker is read at all, the option is not read, and a
 * pattern drawn under it says so (`assumed`), so the linker draws its joins
 * `heuristic`: a pattern is never assumed on in silence.
 */

/** One option, read or not. */
type Option<T> = { readonly value: T } | { readonly unread: string } | { readonly absent: true };

export interface BusSettings {
  /** Whether patterns are on, where read. */
  readonly wildcard: boolean | undefined;
  /** The separator, where read. */
  readonly delimiter: string | undefined;
  /** Why `wildcard` is not read. */
  readonly wildcardUnread?: string;
  /** Why `delimiter` is not read. */
  readonly delimiterUnread?: string;
}

/** How many `const` bindings are followed to the options object. */
const MOST_BINDINGS = 4;

const bare = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isSatisfiesExpression(at) || Node.isNonNullExpression(at)) at = at.getExpression();
  return at;
};

/** The object literal a name is a `const` of, through names bound to names. */
const objectBehind = (node: TsNode): TsNode => {
  let at = bare(node);
  for (let step = 0; step < MOST_BINDINGS && Node.isIdentifier(at); step += 1) {
    const declaration = at.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined || !Node.isVariableDeclaration(declaration)) break;
    if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) break;
    const value = declaration.getInitializer();
    if (value === undefined) break;
    at = bare(value);
  }
  return at;
};

const placeSaid = (node: TsNode, fileOf: (node: TsNode) => string): string => `${fileOf(node)}:${node.getStartLineNumber()}`;

/** Whether a binding is the named class of one of the bus's packages, imported under any name. */
const isBusClass = (binding: TsNode, name: string, packages: readonly string[]): boolean => {
  if (!Node.isIdentifier(binding)) return false;
  const imported = importOf(binding);
  if (imported === undefined) return false;
  const pkg = packageOfSpecifier(imported.module) ?? imported.module;
  if (!packages.includes(pkg)) return false;
  // A named import by the name its package gives it; a default one by the name it is bound to.
  return (imported.exported ?? binding.getText()) === name;
};

/** The calls that make the bus in one file, each with the options it is handed. */
const makersIn = (source: SourceFile, sites: readonly InProcessSettingsSite[], packages: readonly string[]): Array<{ at: TsNode; options: TsNode | undefined; said: string }> => {
  const found: Array<{ at: TsNode; options: TsNode | undefined; said: string }> = [];
  source.forEachDescendant((node) => {
    if (Node.isCallExpression(node)) {
      const callee = node.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) return;
      const site = sites.find(
        (each) => each.kind === 'static-call' && each.method === callee.getName() && isBusClass(callee.getExpression(), each.class, packages),
      );
      if (site !== undefined && site.kind === 'static-call') found.push({ at: node, options: node.getArguments()[0], said: `${site.class}.${site.method}(…)` });
      return;
    }
    if (Node.isNewExpression(node)) {
      const site = sites.find((each) => each.kind === 'construct' && isBusClass(node.getExpression(), each.class, packages));
      if (site !== undefined) found.push({ at: node, options: node.getArguments()?.[0], said: `new ${site.class}(…)` });
    }
  });
  return found;
};

/** What a property of an options object holds, by its key. */
const propertyKey = (property: TsNode): string | undefined => {
  if (Node.isPropertyAssignment(property) || Node.isShorthandPropertyAssignment(property)) {
    const name = property.getNameNode();
    if (Node.isIdentifier(name)) return name.getText();
    if (Node.isStringLiteral(name) || Node.isNoSubstitutionTemplateLiteral(name)) return name.getLiteralValue();
  }
  return undefined;
};

/** One option of the object a maker is handed. */
const optionIn = <T>(options: TsNode | undefined, key: string, accept: (value: unknown) => value is T, said: string): Option<T> => {
  if (options === undefined) return { absent: true };
  const object = objectBehind(options);
  if (Node.isObjectLiteralExpression(object)) {
    let spread: string | undefined;
    let found: Option<T> | undefined;
    for (const property of object.getProperties()) {
      if (Node.isSpreadAssignment(property)) {
        spread = property.getExpression().getText().slice(0, 60);
        // A key written before the spread may be overwritten by it.
        found = undefined;
        continue;
      }
      if (propertyKey(property) !== key) continue;
      const written = Node.isPropertyAssignment(property) ? property.getInitializer() : Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : undefined;
      const value = written === undefined ? undefined : evaluateExpression(written);
      found =
        value !== undefined && value.resolved && accept(value.value)
          ? { value: value.value }
          : { unread: `${said} sets ${key} to ${(written ?? property).getText().slice(0, 60)}, which is worked out when the code runs` };
    }
    if (found !== undefined) return found;
    return spread === undefined ? { absent: true } : { unread: `${said} spreads ${spread} into its options, which may set ${key}` };
  }
  const value = evaluateExpression(object);
  if (value.resolved && value.value !== null && typeof value.value === 'object' && !Array.isArray(value.value)) {
    const held = (value.value as Record<string, unknown>)[key];
    if (held === undefined) return { absent: true };
    return accept(held) ? { value: held } : { unread: `${said} sets ${key} to a value that is not one` };
  }
  return { unread: `${said} is handed ${object.getText().slice(0, 60)}, options built when the code runs` };
};

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isString = (value: unknown): value is string => typeof value === 'string';

/** Every maker's reading of one option, made one answer: read where they all agree, else why not. */
const settle = <T>(readings: ReadonlyArray<{ option: Option<T>; said: string }>, fallback: T, key: string, none: string): { value: T } | { unread: string } => {
  if (readings.length === 0) return { unread: none };
  const unread = readings.find((each) => 'unread' in each.option);
  if (unread !== undefined && 'unread' in unread.option) return { unread: unread.option.unread };
  const values = readings.map((each) => ('value' in each.option ? each.option.value : fallback));
  const distinct = [...new Set(values)];
  if (distinct.length === 1) return { value: distinct[0] as T };
  const said = readings.map((each, index) => `${JSON.stringify(values[index])} at ${each.said}`).join(', ');
  return { unread: `the bus is made more than once with ${key} set differently (${said}), and which one a name goes through is not read` };
};

/**
 * The settings of the bus in one service, read off every call that makes it;
 * where `pick` is given, off the calls it picks alone - the service's bus
 * leaving out the emitters classes make for themselves, a class's own bus
 * its own construction (R203).
 */
export const readBusSettings = (
  sources: Iterable<SourceFile>,
  bus: InProcessBus,
  fileOf: (node: TsNode) => string,
  pick?: (maker: TsNode) => boolean,
): BusSettings => {
  const makers = [...sources].flatMap((source) => makersIn(source, bus.settingsAt, bus.packages)).filter((maker) => pick === undefined || pick(maker.at));
  const sites = bus.settingsAt.map((site) => (site.kind === 'static-call' ? `${site.class}.${site.method}(…)` : `new ${site.class}(…)`)).join(' or ');
  const none = `no ${sites} was read in the service, so its settings are not known`;
  const at = (maker: (typeof makers)[number]): string => `${maker.said} at ${placeSaid(maker.at, fileOf)}`;
  const wildcard = settle(
    makers.map((maker) => ({ option: optionIn(maker.options, bus.wildcardKey, isBoolean, at(maker)), said: at(maker) })),
    bus.defaults.wildcard,
    bus.wildcardKey,
    none,
  );
  const delimiter = settle(
    makers.map((maker) => ({ option: optionIn(maker.options, bus.delimiterKey, isString, at(maker)), said: at(maker) })),
    bus.defaults.delimiter,
    bus.delimiterKey,
    none,
  );
  return {
    wildcard: 'value' in wildcard ? wildcard.value : undefined,
    delimiter: 'value' in delimiter ? delimiter.value : undefined,
    ...('unread' in wildcard ? { wildcardUnread: wildcard.unread } : {}),
    ...('unread' in delimiter ? { delimiterUnread: delimiter.unread } : {}),
  };
};

/**
 * The pattern a name is under the bus's settings, or `undefined` where it is
 * a plain name.
 *
 * A name is a pattern where patterns are on (or not known to be off) and one
 * of its segments is a wildcard word, split on the separator read (or the
 * bus's own default, said as assumed). A name with a part the reader could
 * not read (`${…}`, via `template`) is never one, what the code wrote around
 * it being only part of the pattern (P407 #7), and a symbol is compared by
 * identity, never split.
 */
export const patternOfName = (
  name: string,
  via: ChannelVia,
  bus: InProcessBus,
  settings: BusSettings,
  scope: { adapter: string; service: string; bus?: string },
): SegmentsPattern | undefined => {
  if (settings.wildcard === false || via === 'template' || via === 'symbol') return undefined;
  const delimiter = settings.delimiter ?? bus.defaults.delimiter;
  const { one, many, manyAt, manyMayBeEmpty, walk } = bus.pattern;
  // An empty separator splits nothing the bus can use: the pattern is drawn, and the linker says it cannot be read.
  const segments = delimiter === '' ? [...name] : name.split(delimiter);
  if (!segments.some((segment) => segment === one || segment === many)) return undefined;
  const assumed = [
    ...(settings.wildcardUnread === undefined ? [] : [`patterns taken as on: ${settings.wildcardUnread}`]),
    ...(settings.delimiterUnread === undefined ? [] : [`segments taken as split on ${JSON.stringify(delimiter)}: ${settings.delimiterUnread}`]),
  ];
  return {
    kind: 'segments',
    text: name,
    delimiter,
    one,
    many,
    manyAt,
    manyMayBeEmpty,
    ...(walk === undefined ? {} : { walk }),
    scope,
    ...(assumed.length === 0 ? {} : { assumed: assumed.join('; ') }),
  };
};

/**
 * Whether the bus registers a listener on a token (a symbol) under its
 * settings (P408 D1): yes with patterns off; never with them on, which is
 * said; and, where the setting is not read, yes with the doubt said.
 */
export const tokenListener = (bus: InProcessBus, settings: BusSettings, token: string): { registered: true; doubt?: string } | { never: string } => {
  if (bus.tokenListenersNeedPatternsOff !== true || settings.wildcard === false) return { registered: true };
  if (settings.wildcard === true) {
    return { never: `the emitter has wildcards on, and with them on it never registers a listener on a symbol (${token}): it keeps listeners by the segments of their names, and a symbol has none` };
  }
  return { registered: true, doubt: `with the emitter's wildcards on, a listener on a symbol is never registered, and whether they are on is not read: ${settings.wildcardUnread ?? 'unknown'}` };
};

/** A list handed where a name goes, read: its entries, or why they are not read. */
export type ListRead = { readonly list: readonly string[] } | { readonly unread: string };

/**
 * The list an argument holds, where it is one (P408 D1): a literal array or a
 * `const` holding one. `undefined` where the argument is no list.
 */
export const listAt = (node: TsNode | undefined): ListRead | undefined => {
  if (node === undefined) return undefined;
  const held = objectBehind(node);
  const value = evaluateExpression(held);
  if (value.resolved && Array.isArray(value.value)) {
    const entries = value.value as unknown[];
    return entries.every((entry): entry is string => typeof entry === 'string')
      ? { list: entries }
      : { unread: `the list ${held.getText().slice(0, 60)} holds something other than text` };
  }
  if (Node.isArrayLiteralExpression(held)) return { unread: `an entry of the list ${held.getText().slice(0, 60)} is worked out when the code runs, or is a symbol` };
  return undefined;
};

/**
 * The one name a list handed as the name stands for under the bus's settings
 * (P408 D1): with patterns on, the entries are its segments, joined by the
 * separator; with them off, the list's text. Not read where the setting is
 * not (the two readings differ), where the list is empty, or where an entry
 * holds the separator - a name no text can spell.
 */
export const nameOfList = (list: readonly string[], bus: InProcessBus, settings: BusSettings): { name: string } | { unread: string } => {
  const joiner = bus.listName?.offJoiner ?? ',';
  const said = JSON.stringify(list);
  if (list.length === 0) return { unread: `the list ${said} is empty, so it names no event` };
  if (settings.wildcard === false) return { name: list.join(joiner) };
  const delimiter = settings.delimiter ?? bus.defaults.delimiter;
  if (settings.wildcard === undefined) {
    return {
      unread: `the list ${said} is the segments of one name (${list.join(delimiter)}) with the emitter's wildcards on and the name ${list.join(joiner)} with them off, and whether they are on is not read: ${settings.wildcardUnread ?? 'unknown'}`,
    };
  }
  if (settings.delimiter === undefined) {
    return { unread: `the list ${said} is the segments of one name, and the separator they are joined by is not read: ${settings.delimiterUnread ?? 'unknown'}` };
  }
  if (delimiter !== '' && list.some((entry) => entry.includes(delimiter))) {
    return { unread: `the list ${said} is the segments of one name, and an entry holds the separator ${JSON.stringify(delimiter)}, so no name written as text is that name` };
  }
  return { name: list.join(delimiter) };
};

/**
 * Which emitter a call on an in-process bus goes through (R203).
 *
 * The framework's emitter, injected, is the service's one bus, and so is one
 * made once and shared - exported, or held by a module. An emitter a class
 * makes for itself - `private bus = new EventEmitter2()`, or assigned in its
 * constructor - and never hands out is that class's own: an emit on it reaches
 * listeners on it alone, each instance its own, so its channels are the
 * class's (`owner`, `file:Class`) and join only inside it. Where the class
 * hands it out - returns it, passes it on, lets another class reach it - or
 * sets the field to something else as well, which emitter a call goes
 * through is not read: the service's bus, as before, and why (`unread`).
 *
 * Inside the class every instance runs the same code, so a join between the
 * class's own emit and its own listener is right for each instance. Only a
 * call the class's methods make for a caller - a listener or a name handed
 * in, read at each call (R199, P267) - goes through one instance the caller
 * names: where the caller tells it apart (a `const` or a field made with
 * `new Class()`, or the construction itself), its channels are that
 * instance's (`instance`, R209); elsewhere the class's, said (`instanceUnread`).
 */
export type BusOwnership =
  | { readonly service: true; readonly unread?: string }
  | {
      readonly owner: string;
      /** The class whose own it is, as the code names it. */
      readonly className: string;
      /** The constructions that make it, whose options are its settings. */
      readonly makers: readonly TsNode[];
      /** The class itself, to tell its instances apart by (R209). */
      readonly declaration: ClassDeclaration;
      /**
       * The instance a call read at a caller goes through, where the caller
       * tells it apart (R209): the `const`, field or construction holding it.
       * Its channels are that instance's, `file:Class@holder`.
       */
      readonly instance?: string;
      /** Why a call read at a caller is on the class's emitter: which instance it goes through is not told apart (R209). */
      readonly instanceUnread?: string;
    };

/**
 * Which instance of a class's own emitter a call goes through (R209): the
 * holder that tells it apart, or why none does. `undefined` where the call is
 * the class's own, reached through `this` alone.
 */
export type BusInstance = { readonly instance: string } | { readonly instanceUnread: string } | undefined;

/**
 * The instances of a class's own emitter a call the class makes goes through,
 * where every call of its method from outside tells one apart (R211); or the
 * class's, every instance's, because a call from outside is on an instance
 * not told apart, and why (`instanceUnread`, R214); or `undefined`: the
 * class's, every instance's, as the method is simply the class's (a
 * constructor, a framework's hook, a method handed on).
 */
export type BusInstances = { readonly instances: readonly string[] } | { readonly instanceUnread: string } | undefined;

const SERVICE: BusOwnership = { service: true };

/** The operators that set what a field holds. */
const ASSIGNMENTS = new Set<SyntaxKind>([SyntaxKind.EqualsToken, SyntaxKind.BarBarEqualsToken, SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.AmpersandAmpersandEqualsToken]);

/** How many classes up a field is looked for, the class a call is written in first. */
const MOST_BASES = 8;

/** Whether a class is the one named, or extends it. */
const isOrExtends = (cls: ClassDeclaration | undefined, owner: ClassDeclaration): boolean => {
  let at = cls;
  for (let depth = 0; at !== undefined && depth < MOST_BASES; depth += 1) {
    if (at === owner) return true;
    at = at.getBaseClass();
  }
  return false;
};

/** How many methods of a class one call is followed out through, to the calls from outside it (R211). */
const MOST_METHODS = 16;

/**
 * The member of a class a node is written in - a callback in it included, as
 * it runs on the same instance - or `undefined` where a function declared in
 * between has a `this` of its own.
 */
const memberOf = (node: TsNode): TsNode | undefined => {
  const member = node.getFirstAncestor(
    (each) =>
      Node.isMethodDeclaration(each) ||
      Node.isConstructorDeclaration(each) ||
      Node.isGetAccessorDeclaration(each) ||
      Node.isSetAccessorDeclaration(each) ||
      Node.isPropertyDeclaration(each) ||
      Node.isClassStaticBlockDeclaration(each) ||
      Node.isFunctionDeclaration(each) ||
      Node.isFunctionExpression(each),
  );
  return member === undefined || Node.isFunctionDeclaration(member) || Node.isFunctionExpression(member) ? undefined : member;
};

/** The class a node is written in, a class expression's included. */
const classOf = (node: TsNode): ClassDeclaration | undefined => node.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);

/** `this.<name>`, the field of the class a node is written in. */
const thisField = (node: TsNode): string | undefined => {
  const at = bare(node);
  return Node.isPropertyAccessExpression(at) && Node.isThisExpression(at.getExpression()) ? at.getName() : undefined;
};

/** Reads which emitter calls on an in-process bus go through, each field read once. */
export const busReader = (bus: InProcessBus, fileOf: (node: TsNode) => string) => {
  const known = new Map<TsNode, BusOwnership>();

  const isMaker = (node: TsNode): boolean => {
    const at = bare(node);
    return Node.isNewExpression(at) && bus.settingsAt.some((site) => site.kind === 'construct' && isBusClass(at.getExpression(), site.class, bus.packages));
  };

  /** What a field of a class holds, by every value the class writes to it. */
  const ofField = (written: ClassDeclaration, name: string): BusOwnership => {
    let owner: ClassDeclaration | undefined = written;
    let declaration: TsNode | undefined;
    for (let depth = 0; owner !== undefined && depth < MOST_BASES; depth += 1) {
      declaration =
        owner.getProperty(name) ??
        owner.getConstructors().flatMap((each) => each.getParameters()).find((parameter) => parameter.isParameterProperty() && parameter.getName() === name);
      if (declaration !== undefined) break;
      owner = owner.getBaseClass();
    }
    // Handed in - the framework injects it - or not declared where it is read.
    if (owner === undefined || declaration === undefined || !Node.isPropertyDeclaration(declaration) || declaration.isStatic()) return SERVICE;
    const cached = known.get(declaration);
    if (cached !== undefined) return cached;
    const found = readField(owner, declaration);
    known.set(declaration, found);
    return found;
  };

  const readField = (owner: ClassDeclaration, declaration: TsNode & { getName(): string; getInitializer(): TsNode | undefined; findReferencesAsNodes(): TsNode[] }): BusOwnership => {
    const name = declaration.getName();
    const className = owner.getName() ?? 'the class';
    const writes: TsNode[] = [];
    const initializer = declaration.getInitializer();
    if (initializer !== undefined) writes.push(initializer);
    owner.forEachDescendant((node) => {
      if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.EqualsToken && thisField(node.getLeft()) === name && classOf(node) === owner) writes.push(node.getRight());
    });
    const made = writes.filter(isMaker);
    if (made.length === 0) return SERVICE;
    const at = (node: TsNode): string => placeSaid(node, fileOf);
    if (made.length !== writes.length) {
      const other = writes.find((each) => !isMaker(each)) as TsNode;
      return {
        service: true,
        unread: `${className}.${name} is set to an emitter the class makes at ${at(made[0] as TsNode)} and to ${other.getText().slice(0, 60)} at ${at(other)}, so which emitter a call on it goes through is not read`,
      };
    }
    // Handed out: anything but a call on it or a write to it, in the class or one extending it.
    for (const reference of declaration.findReferencesAsNodes()) {
      const access = reference.getParent();
      if (access === undefined || access === declaration) continue;
      const own = Node.isPropertyAccessExpression(access) && access.getNameNode() === reference && Node.isThisExpression(access.getExpression()) && isOrExtends(classOf(access), owner);
      const use = access.getParent();
      const called = use !== undefined && Node.isPropertyAccessExpression(use) && use.getExpression() === access && Node.isCallExpression(use.getParent()) && (use.getParent() as TsNode & { getExpression(): TsNode }).getExpression() === use;
      const written = use !== undefined && Node.isBinaryExpression(use) && use.getLeft() === access && use.getOperatorToken().getKind() === SyntaxKind.EqualsToken;
      if (own && (called || written)) continue;
      return {
        service: true,
        unread: `${className}.${name} is an emitter the class makes, and ${(use ?? access).getText().slice(0, 60)} at ${at(reference)} hands it out, so which listeners share it is not read`,
      };
    }
    return { owner: `${fileOf(owner)}:${className}`, className, makers: made.map(bare), declaration: owner };
  };

  /** Whether an expression makes an instance of the class, or of one extending it: `new Board()`. */
  const makesInstance = (node: TsNode | undefined, owner: ClassDeclaration): boolean => {
    const at = node === undefined ? undefined : bare(node);
    if (at === undefined || !Node.isNewExpression(at)) return false;
    const made = at.getExpression();
    let symbol = made.getSymbol();
    if (symbol?.isAlias() === true) symbol = symbol.getAliasedSymbol() ?? symbol;
    const declaration = symbol?.getDeclarations().find((each) => Node.isClassDeclaration(each));
    return declaration !== undefined && Node.isClassDeclaration(declaration) && isOrExtends(declaration, owner);
  };

  /**
   * Whether a method is called by its name anywhere the checker's references
   * do not reach (R211): `<value>.<name>(…)` on a value whose type is not
   * a class unrelated to the owner - an interface or a shape it fits, `any`,
   * a value not typed. Such a call may be on any instance.
   */
  const calledLoosely = (name: string, references: readonly TsNode[], owner: ClassDeclaration): boolean => {
    const known = new Set(references.map((reference) => reference.compilerNode));
    for (const source of owner.getProject().getSourceFiles()) {
      if (source.isInNodeModules() || source.isDeclarationFile() || !source.getFullText().includes(name)) continue;
      let loose = false;
      source.forEachDescendant((node, walk) => {
        if (!Node.isPropertyAccessExpression(node) || node.getName() !== name || known.has(node.getNameNode().compilerNode)) return;
        const call = node.getParent();
        if (call === undefined || !Node.isCallExpression(call) || call.getExpression() !== node) return;
        const type = node.getExpression().getType();
        const classes = (type.isUnion() ? type.getUnionTypes() : [type]).map((each) => each.getSymbol()?.getDeclarations().find((one) => Node.isClassDeclaration(one)));
        // On a class of its own that is not this one, nor extends it: another method of that name.
        if (classes.every((cls) => cls !== undefined && Node.isClassDeclaration(cls) && !isOrExtends(cls, owner))) return;
        loose = true;
        walk.stop();
      });
      if (loose) return true;
    }
    return false;
  };

  /** Each field's write from outside its class, looked for once (R211). */
  const writtenElsewhere = new Map<TsNode, TsNode | null>();

  /**
   * A write to a field of a holder made other than through `this` in the
   * class that declares it (R211): `other.<field> = …` on a value whose type
   * is that class or one extending it - or whose type is not read, which may
   * be it - or `this.<field> = …` in a class extending it. The first found,
   * or `undefined`.
   */
  const setElsewhere = (declaring: ClassDeclaration, declaration: TsNode, field: string): TsNode | undefined => {
    const known = writtenElsewhere.get(declaration);
    if (known !== undefined) return known ?? undefined;
    let found: TsNode | undefined;
    const mayBeHolder = (object: TsNode): boolean => {
      if (Node.isThisExpression(object)) {
        const around = classOf(object);
        return around !== declaring && isOrExtends(around, declaring);
      }
      const type = object.getType();
      if (type.isAny() || type.isUnknown()) return true;
      return (type.isUnion() ? type.getUnionTypes() : [type]).some((each) => {
        const cls = (each.getSymbol() ?? each.getAliasSymbol())?.getDeclarations().find((one) => Node.isClassDeclaration(one));
        return cls !== undefined && Node.isClassDeclaration(cls) && isOrExtends(cls, declaring);
      });
    };
    for (const source of declaring.getProject().getSourceFiles()) {
      if (found !== undefined) break;
      if (source.isInNodeModules() || source.isDeclarationFile() || !source.getFullText().includes(field)) continue;
      source.forEachDescendant((node, walk) => {
        if (!Node.isBinaryExpression(node) || !ASSIGNMENTS.has(node.getOperatorToken().getKind())) return;
        const left = bare(node.getLeft());
        const argument = Node.isElementAccessExpression(left) ? left.getArgumentExpression() : undefined;
        const named = Node.isPropertyAccessExpression(left) ? left.getName() : argument !== undefined && Node.isStringLiteral(argument) ? argument.getLiteralText() : undefined;
        if (named !== field || !(Node.isPropertyAccessExpression(left) || Node.isElementAccessExpression(left))) return;
        if (!mayBeHolder(bare(left.getExpression()))) return;
        found = node;
        walk.stop();
      });
    }
    writtenElsewhere.set(declaration, found ?? null);
    return found;
  };

  /**
   * The holder a receiver is, where it tells one instance apart (R209): a
   * `const` made with `new Class()` - the module's, `file:name`, or a
   * function's, `file:name:line` - a field set once, to one, `file:Holder.field`,
   * or the construction itself, `file:line`. Else why not.
   */
  const holderOf = (receiver: TsNode, owner: ClassDeclaration, className: string): BusInstance => {
    const at = bare(receiver);
    const said = at.getText().slice(0, 60);
    const not = (why: string): BusInstance => ({
      instanceUnread: `the ${className} it goes through, ${said} at ${placeSaid(at, fileOf)}, ${why}, so which instance's emitter it is is not told apart: read on the class's emitter, every instance's`,
    });
    if (makesInstance(at, owner)) return { instance: `${fileOf(at)}:${at.getStartLineNumber()}` };
    if (Node.isIdentifier(at)) {
      let symbol = at.getSymbol();
      if (symbol?.isAlias() === true) symbol = symbol.getAliasedSymbol() ?? symbol;
      const declaration = symbol?.getDeclarations()[0];
      if (declaration !== undefined && Node.isParameterDeclaration(declaration)) return not('is a parameter, handed in by its callers');
      if (declaration === undefined || !Node.isVariableDeclaration(declaration)) return not('is not a variable');
      if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return not('is a variable that may be set again');
      if (!makesInstance(declaration.getInitializer(), owner)) return not(`is not made with new ${className}() where it is declared`);
      const topLevel = Node.isSourceFile(declaration.getVariableStatement()?.getParent());
      return { instance: topLevel ? `${fileOf(declaration)}:${declaration.getName()}` : `${fileOf(declaration)}:${declaration.getName()}:${declaration.getStartLineNumber()}` };
    }
    const field = thisField(at);
    const holder = field === undefined ? undefined : classOf(at);
    if (field !== undefined && holder !== undefined) {
      let declaring: ClassDeclaration | undefined = holder;
      let declaration: TsNode | undefined;
      for (let depth = 0; declaring !== undefined && depth < MOST_BASES; depth += 1) {
        declaration = declaring.getProperty(field);
        if (declaration !== undefined) break;
        declaring = declaring.getBaseClass();
      }
      if (declaring === undefined || declaration === undefined || !Node.isPropertyDeclaration(declaration) || declaration.isStatic()) {
        return not('is a field handed in, or not declared where it is read');
      }
      const writes: TsNode[] = [];
      const initializer = declaration.getInitializer();
      if (initializer !== undefined) writes.push(initializer);
      const declaringClass = declaring;
      declaringClass.forEachDescendant((node) => {
        if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.EqualsToken && thisField(node.getLeft()) === field && classOf(node) === declaringClass) {
          writes.push(node.getRight());
        }
      });
      if (writes.length !== 1 || !makesInstance(writes[0], owner)) return not(`is a field not set once, to a new ${className}()`);
      const elsewhere = setElsewhere(declaringClass, declaration, field);
      if (elsewhere !== undefined) return not(`is a field set again through ${elsewhere.getText().slice(0, 60)} at ${placeSaid(elsewhere, fileOf)}`);
      return { instance: `${fileOf(declaringClass)}:${declaringClass.getName() ?? 'the class'}.${field}` };
    }
    return not(`is not a const, a field or a construction`);
  };

  /** The instances of `instancesThrough`, from the member a call is written in (R211). */
  const readThrough = (own: Extract<BusOwnership, { owner: string }>, start: TsNode): BusInstances => {
    const instances = new Set<string>();
    // The first call from outside on an instance not told apart, and why (R214):
    // said only where nothing else keeps the method the class's.
    let unread: string | undefined;
    const seen = new Set<TsNode>();
    const queue: Array<TsNode | undefined> = [start];
    while (queue.length > 0) {
      const member = queue.shift();
      if (member === undefined || !Node.isMethodDeclaration(member) || member.isStatic()) return undefined;
      const cls = member.getParent();
      if (!Node.isClassDeclaration(cls) || !isOrExtends(cls, own.declaration)) return undefined;
      if (seen.has(member)) continue;
      seen.add(member);
      if (seen.size > MOST_METHODS) return undefined;
      const name = member.getNameNode();
      // A computed or private name: who calls it is not looked for.
      if (!Node.isIdentifier(name)) return undefined;
      const references = name.findReferencesAsNodes().filter((reference) => reference !== name && !reference.getSourceFile().isInNodeModules());
      // Nothing in the code read calls it: the framework may, on any instance.
      if (references.length === 0) return undefined;
      // Called by its name on a value the checker does not tie to it - a
      // shape it fits, a value not typed - which may be any instance.
      if (calledLoosely(name.getText(), references, own.declaration)) return undefined;
      for (const reference of references) {
        const access = reference.getParent();
        // Another declaration of it - an override, an interface's - may be called on anything.
        if (access === undefined || !Node.isPropertyAccessExpression(access) || access.getNameNode() !== reference) return undefined;
        const call = access.getParent();
        if (call === undefined || !Node.isCallExpression(call) || call.getExpression() !== access) return undefined;
        const receiver = bare(access.getExpression());
        if (Node.isThisExpression(receiver)) {
          if (!isOrExtends(classOf(call), own.declaration)) return undefined;
          queue.push(memberOf(call));
          continue;
        }
        const held = holderOf(receiver, own.declaration, own.className);
        if (held === undefined) return undefined;
        if ('instance' in held) instances.add(held.instance);
        else unread ??= held.instanceUnread;
      }
    }
    if (unread !== undefined) return { instanceUnread: unread };
    return instances.size === 0 ? undefined : { instances: [...instances].sort() };
  };
  /** Each member's instances, read once: `null` where it stays the class's. */
  const through = new Map<TsNode, BusInstances | null>();

  return {
    /** The emitter a call on this receiver goes through. */
    ofReceiver: (receiver: TsNode): BusOwnership => {
      const name = thisField(receiver);
      const cls = name === undefined ? undefined : classOf(receiver);
      return name === undefined || cls === undefined ? SERVICE : ofField(cls, name);
    },
    /** The class whose own emitter a construction makes, where it is one. */
    ownerOfMaker: (maker: TsNode): BusOwnership | undefined => {
      let at: TsNode = maker;
      let parent = at.getParent();
      while (parent !== undefined && (Node.isParenthesizedExpression(parent) || Node.isAsExpression(parent) || Node.isSatisfiesExpression(parent) || Node.isNonNullExpression(parent))) {
        at = parent;
        parent = at.getParent();
      }
      if (parent === undefined) return undefined;
      const field = Node.isPropertyDeclaration(parent) && parent.getInitializer() === at ? parent.getName() : Node.isBinaryExpression(parent) && parent.getRight() === at ? thisField(parent.getLeft()) : undefined;
      const cls = field === undefined ? undefined : classOf(parent);
      if (field === undefined || cls === undefined) return undefined;
      const found = ofField(cls, field);
      return 'owner' in found ? found : undefined;
    },
    /**
     * The instance of a class's own emitter a call read at its callers goes
     * through (R209), by the calls it was followed out through, innermost
     * first: the first one made from outside the class - on anything but
     * `this` - names the instance, where it tells one apart. Calls inside the
     * class keep it the class's: `undefined`.
     */
    instanceAt: (own: Extract<BusOwnership, { owner: string }>, hops: readonly CallExpression[]): BusInstance => {
      for (const hop of hops) {
        const callee = bare(hop.getExpression());
        const receiver = Node.isPropertyAccessExpression(callee) ? bare(callee.getExpression()) : undefined;
        // Still the same instance: a call on `this`, or a function's, made inside the class.
        if ((receiver === undefined || Node.isThisExpression(receiver)) && isOrExtends(classOf(hop), own.declaration)) continue;
        if (receiver === undefined) {
          return { instanceUnread: `${own.className}'s emitter is reached through ${hop.getText().slice(0, 60)} at ${placeSaid(hop, fileOf)}, a call on no instance, so which one it is is not told apart: read on the class's emitter, every instance's` };
        }
        return holderOf(receiver, own.declaration, own.className);
      }
      return undefined;
    },
    /**
     * The instances a call the class makes on its own emitter goes through,
     * where nothing a caller hands in decides it (R211): the method it is
     * written in - and any method of the class that calls that one through
     * `this`, as far as they go - is called only from outside the class, on
     * instances each told apart, so what it subscribes or publishes is on
     * those instances' emitters alone. `undefined` where it stays the class's,
     * every instance's: written in a constructor, a field or a static member,
     * a method nothing in the code read calls, or one also handed on or
     * called by another name. Called from outside on an instance not told
     * apart, and nothing else keeping it the class's, it is the class's too,
     * and says why (`instanceUnread`, R214).
     */
    instancesThrough: (own: Extract<BusOwnership, { owner: string }>, at: TsNode): BusInstances => {
      const start = memberOf(at);
      if (start === undefined) return undefined;
      const cached = through.get(start);
      if (cached !== undefined) return cached ?? undefined;
      const found = readThrough(own, start);
      through.set(start, found ?? null);
      return found;
    },
  };
};

/** Whether two nodes are one place in the source. */
export const sameNode = (a: TsNode, b: TsNode): boolean => a.compilerNode === b.compilerNode;
