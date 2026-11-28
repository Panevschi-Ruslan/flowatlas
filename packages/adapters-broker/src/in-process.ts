import {
  evaluateExpression,
  importOf,
  packageOfSpecifier,
  type SegmentsPattern,
} from '@flowatlas/core';
import { Node, VariableDeclarationKind, type Node as TsNode, type SourceFile } from 'ts-morph';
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

/** The settings of the bus in one service, read off every call that makes it. */
export const readBusSettings = (sources: Iterable<SourceFile>, bus: InProcessBus, fileOf: (node: TsNode) => string): BusSettings => {
  const makers = [...sources].flatMap((source) => makersIn(source, bus.settingsAt, bus.packages));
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
  scope: { adapter: string; service: string },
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
