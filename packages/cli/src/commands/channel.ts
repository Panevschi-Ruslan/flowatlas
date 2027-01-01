import { patternSelection } from '@flowatlas/linker';
import { apartSaid, buildFlowTree, inPartLines, projectDetail, projectEdge, reachedIn, type FlowNode } from '@flowatlas/mcp';
import type { Command } from 'commander';
import { openDbFromOptions, sourceRootsFor } from '../db.js';
import { withQueryOptions, type QueryOptions } from '../options.js';
import { present, processIo, settingsFor, type QueryIo } from '../query/answer.js';
import { resolveChannel } from '../query/refs.js';
import { askedCommand } from '../query/asked.js';

/** A heading in the tree, so producers and consumers are not one flat list. */
const group = (id: string, label: string, children: FlowNode[]): FlowNode => ({
  node: { id, type: 'group', label: `${label} (${children.length})` },
  children,
});

/**
 * Both ends of a channel.
 *
 * A publisher points at the channel and the channel points at a handler, so the
 * two sides are read in opposite directions and shown as one picture. A side
 * with nothing on it is the interesting case and is called out rather than
 * shown as an empty list.
 */
const answerChannel = (name: string, options: QueryOptions, io: QueryIo = processIo): void => {
  const settings = settingsFor(options, io);
  const db = openDbFromOptions(settings);
  // Closed when the answer is out (P199): on Windows an open database can
  // be neither replaced by the next build nor removed with its directory.
  try {
    const channel = resolveChannel(db, name);

    // A channel drawn for a pattern a subscription takes is fed by the
    // publishes to every channel the pattern selects (P407): none of them
    // emits onto the pattern's own channel, so read alone it said "no
    // producers" for every pattern, declared or taken as one (R222).
    const drawn = db.node(channel.id);
    const fed = [channel.id, ...(drawn === undefined ? [] : patternSelection(drawn, 'producers'))];
    const producers = fed
      .flatMap((id) => db.edgesTo(id, ['emits']))
      .flatMap((edge) => {
        const publisher = db.node(edge.from);
        return publisher === undefined
          ? []
          : [
              {
                node: projectDetail(publisher, settings.detail),
                edge: projectEdge(edge, settings.detail),
                children: [],
              } satisfies FlowNode,
            ];
      })
      .sort((a, b) => (a.node.id < b.node.id ? -1 : 1));

    // The consumer side is an ordinary forward walk from the channel, so what a
    // handler goes on to do is part of the answer.
    const forward = buildFlowTree(db, channel.id, {
      depth: settings.depth,
      maxNodes: settings.maxNodes,
      detail: settings.detail,
    });

    const warnings: string[] = [];
    const mark = settings.ascii ? '!' : '⚠';
    if (producers.length === 0) warnings.push(`${mark} no producers`);
    if (forward.root.children.length === 0) warnings.push(`${mark} no consumers`);
    const apart = apartSaid(db, channel.id);
    if (apart !== undefined) warnings.push(`${mark} ${apart}`);
    // An end in a service read in part is in neither list (R265).
    for (const line of inPartLines(db, reachedIn(db, drawn === undefined ? [] : [drawn]))) warnings.push(`${mark} ${line}`);

    present(
      db,
      settings,
      {
        tree: {
          node: forward.root.node,
          children: [
            group(`${channel.id}#producers`, 'producers', producers),
            group(`${channel.id}#consumers`, 'consumers', forward.root.children),
          ],
        },
        footer: warnings,
        extra: {
          channel: channel.id,
          producers: producers.length,
          consumers: forward.root.children.length,
          ...(warnings.length === 0 ? {} : { warnings }),
        },
        ...(forward.truncated === undefined ? {} : { truncated: forward.truncated }),
      },
      io,
      settings.detail >= 3 ? sourceRootsFor(settings) : undefined,
    );
  } finally {
    db.close();
  }
};

/** channel, logged when the question log is on (P235). */
export const runChannel = (name: string, options: QueryOptions, io: QueryIo = processIo): void =>
  askedCommand('channel', { channel: name }, options, () => answerChannel(name, options, io));

export const registerChannel = (program: Command): void => {
  withQueryOptions(
    program
      .command('channel')
      .argument('<name>', 'a channel name, with or without the "channel:" prefix')
      .description('who publishes to a channel and who handles it'),
  ).action((name: string, options: QueryOptions) => {
    runChannel(name, options);
  });
};
