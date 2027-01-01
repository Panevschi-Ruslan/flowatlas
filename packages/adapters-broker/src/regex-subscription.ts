import { evaluateExpression, type LocatorContext, type LocatorSite, type NameLocator, locatedSlots } from '@flowatlas/core';
import type { Node as TsNode } from 'ts-morph';
import { Node, VariableDeclarationKind } from 'ts-morph';
import { foldedNames, isResolved, resolveChannelName, type ChannelResolution, type UnresolvedChannel } from './channel-name.js';
import { quoteOnOneLine } from './row-site.js';

/**
 * A regular expression a subscription is written with (P412): the source and
 * the flags as the code states them, or what was written where it is built
 * from something not read.
 */
export type WrittenRegex = { readonly source: string; readonly flags: string } | { readonly unread: string };

/** How many `const` bindings are followed to the expression a name holds. */
const MOST_BINDINGS = 4;

const peel = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at) || Node.isSatisfiesExpression(at)) at = at.getExpression();
  return at;
};

/** `/source/flags`, split. */
const LITERAL = /^\/(.*)\/([a-z]*)$/s;

/** The text an unread expression is named by in a row. */
const said = (node: TsNode): string => quoteOnOneLine(node);

/** The declaration a name is bound to, through an import. */
const declarationOf = (name: TsNode): TsNode | undefined => {
  const symbol = name.getSymbol();
  const target = symbol?.isAlias() === true ? symbol.getAliasedSymbol() : symbol;
  return target?.getDeclarations()[0];
};

/** A string the code states: a literal, or a `const` the checker settles. */
const stated = (node: TsNode | undefined): string | undefined => {
  if (node === undefined) return undefined;
  const value = evaluateExpression(node);
  return value.resolved && typeof value.value === 'string' ? value.value : undefined;
};

/** Whether the checker types an expression as a regular expression. */
const typedAsRegex = (node: TsNode): boolean => {
  const type = node.getType();
  return (type.getSymbol() ?? type.getAliasSymbol())?.getName() === 'RegExp';
};

/**
 * The regular expression an expression is, where it is one: a literal, a
 * `const` holding one (followed through imports), `new RegExp(source, flags?)`
 * or `RegExp(source, flags?)` with each argument a string the code states.
 * Anything else the checker types as a `RegExp` is one not read; anything
 * else is no regular expression at all (`undefined`).
 */
export const readRegex = (expression: TsNode): WrittenRegex | undefined => {
  let at = peel(expression);
  for (let step = 0; step <= MOST_BINDINGS; step += 1) {
    if (Node.isRegularExpressionLiteral(at)) {
      const literal = LITERAL.exec(at.getLiteralText());
      return literal === null ? { unread: said(expression) } : { source: literal[1] ?? '', flags: literal[2] ?? '' };
    }
    if ((Node.isNewExpression(at) || Node.isCallExpression(at)) && peel(at.getExpression()).getText() === 'RegExp') {
      const [source, flags, ...rest] = at.getArguments();
      const sourceText = stated(source);
      const flagsText = flags === undefined ? '' : stated(flags);
      if (sourceText === undefined || flagsText === undefined || rest.length > 0) return { unread: said(expression) };
      return { source: sourceText, flags: flagsText };
    }
    if (!Node.isIdentifier(at)) break;
    const declaration = declarationOf(at);
    if (
      declaration === undefined ||
      !Node.isVariableDeclaration(declaration) ||
      declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const
    ) {
      break;
    }
    const value = declaration.getInitializer();
    if (value === undefined) break;
    at = peel(value);
  }
  return typedAsRegex(expression) ? { unread: said(expression) } : undefined;
};

/**
 * A regular expression the code writes, compiled once with its flags, `g`
 * and `y` dropped so that one test does not depend on the last; `undefined`
 * where it does not compile (the linker's `pattern-unreadable` says so).
 */
export const compiledRegex = (source: string, flags: string): RegExp | undefined => {
  try {
    return new RegExp(source, flags.replace(/[gy]/g, ''));
  } catch {
    return undefined;
  }
};

/**
 * What a subscription on a transport that subscribes by regular expressions
 * names (P412): the names it subscribes to exactly, each regular expression
 * it subscribes by, and each one built from something not read.
 */
export interface WrittenTopics {
  /** The names written as strings, read as any channel name is. */
  readonly resolution: ChannelResolution;
  readonly regexes: readonly { readonly source: string; readonly flags: string }[];
  readonly unread: readonly string[];
  /** Something was written, and every element of it was a regular expression. */
  readonly onlyRegexes: boolean;
}

/**
 * Every element a subscription's locators reach, each read as a regular
 * expression where it is one and as a name otherwise (P412). The first
 * locator that reaches anything is the one read, as a channel's locators are
 * tried in order: `{ topic }` before `{ topics: [...] }`.
 *
 * Names are folded as a channel's always are: those read are the channels,
 * and where none is, the first refusal is what the row says - unless every
 * element was a regular expression, when there is no name to refuse.
 */
export const readWrittenTopics = (
  site: LocatorSite,
  locators: readonly NameLocator[],
  context: LocatorContext,
  config: Parameters<typeof resolveChannelName>[1],
  fallback: string,
): WrittenTopics => {
  const slots = locators.map((locator) => locatedSlots(site, locator, context).flatMap((slot) => slot ?? [])).find((each) => each.some(({ reached }) => reached)) ?? [];
  const elements = slots.flatMap(({ reached, expression }) => (reached ? [expression] : []));
  const lost = slots.flatMap(({ reached, expression }): UnresolvedChannel[] => (reached ? [] : [{ unresolved: 'channel-dynamic', text: said(expression) }]));
  const regexes: { source: string; flags: string }[] = [];
  const unread: string[] = [];
  const names: ChannelResolution[] = [];
  for (const element of elements) {
    const regex = readRegex(element);
    if (regex === undefined) names.push(resolveChannelName(element, config));
    else if ('unread' in regex) unread.push(regex.unread);
    else if (!regexes.some((each) => each.source === regex.source && each.flags === regex.flags)) regexes.push(regex);
  }
  const together = foldedNames([...names, ...lost]);
  const resolution: ChannelResolution =
    together !== undefined && isResolved(together)
      ? together
      : (names[0] ?? { unresolved: 'channel-dynamic', text: elements.length === 0 ? fallback : '' });
  return { resolution, regexes, unread, onlyRegexes: elements.length > 0 && names.length === 0 };
};
