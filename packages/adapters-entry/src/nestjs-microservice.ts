import type { EntryAdapter, EntryKind, EntryNode } from '@flowatlas/core';
import {
  decoratorArgs,
  evaluateExpression,
  findDecorators,
  hasAnyDependency,
  listedAt,
  makeEntryId,
  stableKey,
  startLineOf,
} from '@flowatlas/core';
import { fileOfNode, handlerOf, repoClasses } from './shared.js';

const NEST_MICROSERVICES = ['@nestjs/microservices'] as const;

/**
 * Decorator to entry kind. An event is fire and forget; a message expects a reply.
 *
 * A `Map` so that the lookup is safe by construction rather than by the filter
 * in front of it: a name read from source is never asked of an object literal,
 * which answers `toString` with the language's own function (R130).
 */
const PATTERN_DECORATORS: ReadonlyMap<string, EntryKind> = new Map([
  ['EventPattern', 'event'],
  ['MessagePattern', 'rpc'],
]);

/** An empty text names nothing, by itself or in a list. */
const isUnnamed = (pattern: unknown): boolean => (Array.isArray(pattern) ? pattern.some(isUnnamed) : typeof pattern === 'string' && pattern.trim() === '');

/**
 * Handlers bound to a message pattern.
 *
 * An object pattern is turned into a key with its properties sorted, so the same
 * pattern always produces the same id no matter how it was written.
 */
export const nestjsMicroserviceAdapter: EntryAdapter = {
  name: 'nestjs-microservice',
  detect: (pkg) => hasAnyDependency(pkg, ['@nestjs/microservices']),
  extractEntries: (ctx) => {
    const entries: EntryNode[] = [];

    for (const declaration of repoClasses(ctx)) {
      const file = fileOfNode(declaration, ctx);
      for (const method of declaration.getMethods()) {
        for (const decorator of findDecorators(method, {
          names: [...PATTERN_DECORATORS.keys()],
          fromModules: NEST_MICROSERVICES,
        })) {
          const kind = PATTERN_DECORATORS.get(decorator.getName());
          if (kind === undefined) continue;
          const [patternArg, transportArg] = decoratorArgs(decorator);

          if (patternArg === undefined || !patternArg.resolved || isUnnamed(patternArg.value)) {
            // Of a list some names of which are read the broker reader draws an entry for each, and says which are not (R254).
            const [written] = decorator.getArguments();
            const names = written === undefined ? [] : (listedAt(written) ?? []).map((each) => evaluateExpression(each));
            if (names.some((each) => each.resolved && !isUnnamed(each.value))) continue;
            ctx.builder.addUnresolved({
              file,
              line: startLineOf(method),
              reason: 'decorator-arg-dynamic',
              hint:
                patternArg?.resolved === true
                  ? 'The pattern is an empty text, which no producer sends. Write the name it is to take.'
                  : 'Use a literal or a const pattern; a computed one cannot be matched to a producer.',
              symbol: `${declaration.getName() ?? '<anonymous>'}.${method.getName()}`,
              adapter: 'nestjs-microservice',
            });
            continue;
          }

          // A string pattern is its own key. Quoting it would put punctuation
          // into the id that the producer side would have to reproduce exactly.
          const key =
            typeof patternArg.value === 'string' ? patternArg.value : stableKey(patternArg.value);
          entries.push({
            id: makeEntryId(ctx.repo, kind, key),
            kind,
            label: `${kind} ${key}`,
            key,
            handler: handlerOf(method, ctx),
            file,
            line: startLineOf(method),
            meta: {
              pattern: patternArg.value,
              // The transport the decorator binds the handler to, which the
              // broker reader gives the handler's description by (P410). An
              // object in its place is the extras (`{ queue }`), no transport.
              ...(transportArg?.resolved === true && (typeof transportArg.value === 'number' || typeof transportArg.value === 'string')
                ? { transport: transportArg.value }
                : {}),
            },
          });
        }
      }
    }
    return entries;
  },
};
