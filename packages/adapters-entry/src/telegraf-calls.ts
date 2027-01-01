import type { EntryAdapter, EntryHandler, EntryKind, EntryNode, ExtractContext } from '@flowatlas/core';
import { hasAnyDependency, makeEntryId, quoteOf, resolveTypeOrigin, startLineOf, tableDispatchOf, tableKeyOf, tableMemberOf } from '@flowatlas/core';
import type { CallExpression, Node as TsNode } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { handlerOfTarget, isSplitTableCall, tableAt, tableRouteEntries, tableRoutesIn, type TableRoutes } from './bot-table-routes.js';
import { resolveTriggerArg } from './nestjs-telegraf/triggers.js';
import {
  enclosingClass,
  enclosingHandler,
  fileOfNode,
  handlerOf,
  handlerOfFunction,
  handlerInside,
  inlineHandlerOf,
  repoSources,
} from './shared.js';

const ADAPTER = 'telegraf-calls';

/** The package whose type on the receiver is what makes a call a registration. */
const TELEGRAF = 'telegraf';

interface Registration {
  name: string;
  kind: EntryKind;
  /** The command, for a method whose own name is the command since it takes no trigger. */
  implied?: string;
}

/**
 * Registration methods, and the kind of way in each one opens.
 *
 * A bot written against the library directly installs its handlers by calling
 * these rather than by decorating a class, which is the older and still the more
 * common of the two styles.
 *
 * A `Map`, because it is asked about every method name in the repository and a
 * plain object answers `toString` or `__proto__` with the language's own value:
 * one `bot.toString()` gave an entry a function for its kind, the id threw, and
 * the whole repository read as nothing (R130).
 */
const REGISTRATIONS: ReadonlyMap<string, Registration> = new Map(
  (
    [
      { name: 'start', kind: 'bot_command', implied: 'start' },
      { name: 'help', kind: 'bot_command', implied: 'help' },
      { name: 'settings', kind: 'bot_command', implied: 'settings' },
      { name: 'command', kind: 'bot_command' },
      { name: 'hears', kind: 'bot_command' },
      { name: 'action', kind: 'bot_callback' },
      { name: 'inlineQuery', kind: 'bot_callback' },
      { name: 'on', kind: 'bot_event' },
    ] satisfies Registration[]
  ).map((registration) => [registration.name, registration]),
);

/**
 * The registration a call makes on a bot, or `undefined` when it makes none.
 *
 * The one place that decides it, read by the adapter and by the report of an
 * unreadable trigger alike, so the two cannot disagree about what counts.
 */
const registrationOf = (call: CallExpression): Registration | undefined => {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return undefined;
  const registration = REGISTRATIONS.get(callee.getName());
  if (registration === undefined) return undefined;
  // The receiver's type is the only signal that separates a bot from any other
  // object with a method called `on`, which is a great many objects.
  if (resolveTypeOrigin(callee.getExpression())?.package !== TELEGRAF) return undefined;
  return registration;
};

/** What a registration is given as its trigger, for its way in to quote. */
const quotedTrigger = (written: TsNode | undefined): string => (written === undefined ? '' : quoteOf(written, 80));

/** The same for a row about one that is not read. */
const triggerOf = (call: CallExpression): string | undefined => {
  const [written] = call.getArguments();
  return written === undefined ? undefined : quoteOf(written);
};

/**
 * Every trigger a registration installs, as written.
 *
 * `bot.command(['orders', 'o'], h)` registers two commands and a person may type
 * either. Keeping only the first said the second did not exist, with nothing to
 * say anything had been dropped.
 *
 * A pattern keeps its source and flags, spelled the way the decorator adapter
 * spells it, so the same bot read either way lands on the same ids.
 */
const triggersOf = (argument: TsNode | undefined): string[] => {
  if (argument === undefined) return [];
  const resolved = resolveTriggerArg(argument);
  if (!resolved.resolved) return [];
  const keys: string[] = [];
  for (const trigger of resolved.triggers) {
    if (trigger.kind === 'regex') keys.push(`/${trigger.source}/${trigger.flags}`);
    else if (trigger.kind === 'text') keys.push(trigger.value);
  }
  return keys;
};

interface Site {
  method: string;
  kind: EntryKind;
  /** One per way in that this one registration opens. */
  keys: string[];
  /** Absent when neither the inline function nor what surrounds it has a name. */
  handler: EntryHandler | undefined;
  /** True when the handler is whatever the registration is written inside. */
  viaRegistration: boolean;
  /** True when the handler is the function written in the registration. */
  inline?: boolean;
  line: number;
  text: string;
  /** Class the registration is written in, when it is written in one. */
  updateClass?: string;
  /** The handler of each key, for a registration made over a table of elements (P398). */
  handlers?: Map<string, EntryHandler | undefined>;
  /** Elements of that table whose trigger is not written out, and every element. */
  unread?: number;
  total?: number;
  /** A listener of every update of a type whose table of handlers is split into a way in per element (P399). */
  split?: TableRoutes;
}

/** The member of `element` a call or a reference in the handler names: `handler` of `(ctx) => route.handler(ctx)` or of `route.handler`. */
const memberCalledOn = (handlerArg: TsNode | undefined, element: string): string | undefined => {
  if (handlerArg === undefined) return undefined;
  const named = (access: TsNode): string | undefined =>
    Node.isPropertyAccessExpression(access) && access.getExpression().getText() === element ? access.getName() : undefined;
  const direct = named(handlerArg);
  if (direct !== undefined) return direct;
  for (const call of handlerArg.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const found = named(call.getExpression());
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * A registration made in a loop over a table the code writes out (P398):
 * `for (const route of this.routes()) bot.action(route.pattern, (ctx) =>
 * route.handler(ctx))` opens one way in per element, keyed by the element's
 * trigger and handled by what its handler member runs. Elements whose trigger
 * is not written out are counted.
 */
const tableSiteOf = (
  call: CallExpression,
  trigger: TsNode | undefined,
  handlerArg: TsNode | undefined,
  name: string,
  ctx: ExtractContext,
): { keys: string[]; handlers: Map<string, EntryHandler | undefined>; unread: number; total: number } | undefined => {
  if (trigger === undefined || !Node.isPropertyAccessExpression(trigger)) return undefined;
  const element = trigger.getExpression();
  const dispatch = tableDispatchOf(element, trigger.getName(), call);
  if (dispatch === undefined) return undefined;
  const handlerMember = memberCalledOn(handlerArg, element.getText());
  const keys: string[] = [];
  const handlers = new Map<string, EntryHandler | undefined>();
  let unread = dispatch.unread;
  for (const row of dispatch.rows) {
    const key = tableKeyOf(row.element, trigger.getName());
    if (key === undefined) {
      unread += 1;
      continue;
    }
    keys.push(key);
    handlers.set(key, handlerMember === undefined ? undefined : handlerOfTarget(tableMemberOf(row.element, handlerMember), `${name} ${key}`, ctx));
  }
  return keys.length === 0 ? undefined : { keys, handlers, unread, total: dispatch.total };
};

/**
 * Whether a call is the one a registration over a table hands each update to
 * (P399): `command.run(ctx)` in `bot.command(command.name, (ctx) =>
 * command.run(ctx))` in a loop over a table whose every element's trigger is
 * written out. Each element is a way in handled by what its member runs, so
 * the call is theirs, not a call the method around the loop makes.
 */
const isTableRegistrationCall = (call: TsNode): boolean => {
  const callee = Node.isCallExpression(call) ? call.getExpression() : undefined;
  if (callee === undefined || !Node.isPropertyAccessExpression(callee)) return false;
  const fn = call.getFirstAncestor((node) => Node.isArrowFunction(node) || Node.isFunctionExpression(node) || Node.isFunctionDeclaration(node) || Node.isMethodDeclaration(node));
  const registration = fn?.getParent();
  if (fn === undefined || registration === undefined || !Node.isCallExpression(registration) || registration.getArguments()[1] !== fn) return false;
  const found = registrationOf(registration);
  if (found === undefined || found.implied !== undefined) return false;
  const trigger = registration.getArguments()[0];
  if (trigger === undefined || !Node.isPropertyAccessExpression(trigger)) return false;
  const element = trigger.getExpression();
  if (callee.getExpression().getText() !== element.getText()) return false;
  const dispatch = tableDispatchOf(element, trigger.getName(), registration);
  return dispatch !== undefined && dispatch.unread === 0 && dispatch.rows.every((row) => tableKeyOf(row.element, trigger.getName()) !== undefined);
};

const siteOf = (call: CallExpression, ctx: ExtractContext): Site | null => {
  const registration = registrationOf(call);
  if (registration === undefined) return null;
  const { name, kind, implied } = registration;

  const args = call.getArguments();
  // A table written out first: `route.pattern` read as a constant names the first element's alone.
  const table = implied === undefined ? tableSiteOf(call, args[0], args[1], name, ctx) : undefined;
  const written = implied === undefined ? (table === undefined ? triggersOf(args[0]) : []) : [implied];
  if (table !== undefined) {
    return {
      method: name,
      kind,
      keys: table.keys,
      handler: undefined,
      handlers: table.handlers,
      viaRegistration: false,
      line: startLineOf(call),
      text: quotedTrigger(args[0]),
      ...(table.unread === 0 ? {} : { unread: table.unread, total: table.total }),
      ...(enclosingClass(call) === undefined ? {} : { updateClass: enclosingClass(call)?.getName() ?? '<anonymous>' }),
    };
  }
  const keys = written;
  if (keys.length === 0) return null;

  const handlerArg = implied === undefined ? args[1] : args[0];
  const owner = enclosingClass(call);
  // `bot.on('callback_query', (ctx) => { ... route.handler(ctx, data) })` over a table: a way in per element (P399).
  const split = name === 'on' && keys.length === 1 && handlerArg !== undefined ? tableRoutesIn(handlerArg, keys[0]!) : undefined;
  const behind = handlerInside(handlerArg, owner, ctx);
  // A function written in the registration that hands over to no one thing is
  // still the code the update runs, and is nearer the truth than whatever the
  // registration happens to be written inside.
  const inline =
    behind === undefined ? inlineHandlerOf(handlerArg, `${name} ${keys[0] ?? ''}`.trim(), ctx) : undefined;
  return {
    method: name,
    kind,
    keys,
    handler: behind ?? inline ?? enclosingHandler(call, ctx),
    viaRegistration: behind === undefined && inline === undefined,
    ...(inline === undefined ? {} : { inline: true }),
    line: startLineOf(call),
    text: implied === undefined ? quotedTrigger(args[0]) : name.slice(0, 80),
    ...(owner === undefined ? {} : { updateClass: owner.getName() ?? '<anonymous>' }),
    ...(split === undefined ? {} : { split }),
  };
};

/**
 * Ways into a bot written against the library directly.
 *
 * A command typed at a bot and a button pressed under a message are the first
 * hop of a flow exactly as a route is, so both are ordinary entry points with a
 * kind of their own and nothing downstream knows a bot was involved (I8).
 *
 * Every call in the repository is looked at, not only the ones inside a class.
 * A bot that hands its `Telegraf` to `registerMenuHandlers(bot)` registers just
 * as many buttons as one that does it in a method, and reading only classes lost
 * every one of them without saying so.
 */
export const telegrafCallsAdapter: EntryAdapter = {
  name: ADAPTER,
  // The bot library dispatches updates itself; no request pipeline wraps them.
  outsideApplication: true,
  detect: (pkg) => hasAnyDependency(pkg, [TELEGRAF]),
  standsForCall: (call) => isSplitTableCall(call, 'call') || isTableRegistrationCall(call),
  extractEntries: (ctx: ExtractContext) => {
    const entries: EntryNode[] = [];
    const seen = new Set<string>();
    let registrations = 0;

    for (const sourceFile of repoSources(ctx)) {
      for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const site = siteOf(call, ctx);
        if (site === null) {
          if (reportUnreadable(ctx, call)) registrations += 1;
          continue;
        }
        registrations += 1;
        if (site.unread !== undefined) reportTableUnread(ctx, call, site.unread, site.total ?? site.unread);

        const split = site.split;
        if (split !== undefined) {
          const update = site.keys[0] ?? '';
          for (const entry of tableRouteEntries(ctx, split, update, {
            adapter: ADAPTER,
            trigger: site.text,
            ...(site.updateClass === undefined ? {} : { updateClass: site.updateClass }),
          })) {
            if (seen.has(entry.id)) continue;
            seen.add(entry.id);
            entries.push(entry);
          }
          // The listener chooses and does nothing else: its elements are the whole of it.
          if (!split.rest) continue;
        }

        for (const key of site.keys) {
          const id = makeEntryId(ctx.repo, site.kind, key);
          if (seen.has(id)) continue;
          seen.add(id);
          const handler = site.handlers === undefined ? site.handler : site.handlers.get(key);

          entries.push({
            id,
            kind: site.kind,
            label: `${site.kind} ${key}`,
            key,
            ...(handler === undefined ? {} : { handler }),
            file: fileOfNode(call, ctx),
            line: site.line,
            meta: {
              // How a person names this entry: `bot:orders`.
              key,
              adapter: ADAPTER,
              registration: site.method,
              trigger: site.text,
              ...(site.updateClass === undefined ? {} : { updateClass: site.updateClass }),
              // Said plainly, because a walk from this entry is only as narrow
              // as the answer to "which code does the handler run".
              handlerVia: site.handlers !== undefined ? 'table' : site.viaRegistration ? 'registration' : site.inline === true ? 'inline' : 'call',
              // Its table's elements are ways in of their own (P399): this one is what runs for every update besides.
              ...(split === undefined ? {} : { splitByTable: tableAt(split, ctx), ...(split.restReadsData ? { restReadsData: true } : {}) }),
            },
          });
        }
      }
    }

    if (registrations === 0) reportNoHandlers(ctx);
    return entries;
  },
};

const DYNAMIC_HINT = 'Register with a string literal or a constant, so the command can be named.';

/**
 * A registration whose trigger cannot be read.
 *
 * Recorded rather than skipped: a bot with a command nobody can name is a gap
 * in the map, and inventing a name for it would be worse. Returns whether this
 * was a registration at all, so that a bot whose every trigger is computed does
 * not also read as a bot with no handlers.
 */
const reportUnreadable = (ctx: ExtractContext, call: CallExpression): boolean => {
  const registration = registrationOf(call);
  if (registration === undefined || registration.implied !== undefined) return false;
  if (triggersOf(call.getArguments()[0]).length > 0) return false;

  ctx.builder.addUnresolved({
    file: fileOfNode(call, ctx),
    line: startLineOf(call),
    reason: 'dynamic-bot-trigger',
    hint: DYNAMIC_HINT,
    symbol: triggerOf(call) ?? registration.name,
    adapter: ADAPTER,
  });
  return true;
};

/**
 * A registration over a table some of whose elements' triggers are not written
 * out (P398): the ones written out are ways in, the rest a row with the count.
 */
const reportTableUnread = (ctx: ExtractContext, call: CallExpression, unread: number, total: number): void => {
  ctx.builder.addUnresolved({
    file: fileOfNode(call, ctx),
    line: startLineOf(call),
    reason: 'dynamic-bot-trigger',
    hint: `${unread} of ${total} elements of the table this registers are not written out, so their triggers cannot be named; the rest are ways in.`,
    symbol: triggerOf(call) ?? 'table',
    adapter: ADAPTER,
  });
};

/**
 * A bot with no way in.
 *
 * The worst property of a bot this tool cannot read is not that its handlers are
 * missing but that nothing says so: the graph looks complete and the missing
 * layer has to be noticed by hand. One row, once, naming what was looked for.
 */
const reportNoHandlers = (ctx: ExtractContext): void => {
  ctx.builder.addUnresolved({
    file: 'package.json',
    line: 1,
    reason: 'bot-handlers-not-found',
    message: `${ctx.repo} depends on ${TELEGRAF} and registers no handler this can read.`,
    hint: `Handlers installed through a table of the project's own go under adapters.entry.registries; ones registered on a value whose type is not ${TELEGRAF} cannot be told from any other call.`,
    symbol: TELEGRAF,
    adapter: ADAPTER,
  });
};
