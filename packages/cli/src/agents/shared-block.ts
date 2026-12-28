import { BLOCK_CLOSE, BLOCK_MARK, BLOCK_OPEN, CORE_TOOLS, hashOf } from './template.js';

/**
 * The marked block in a file a team owns (P227): found, judged, put in and
 * taken out (R238).
 *
 * Everything outside the two markers is the team's and is never changed, line
 * endings and all. What is between them is flowatlas's only while it is as
 * flowatlas wrote it: `sharedState` is the one judge of that, for `install`,
 * `status` and `remove`. A file is read with either line ending, so one that
 * git or an editor turned to CRLF still holds one block.
 */

interface Marker {
  marker: string;
  /** Where its line starts, past a byte order mark, and where the marker ends. */
  at: number;
  end: number;
  /** What stands before it on its line. */
  indent: string;
  /** Alone on its line but for spaces, and in no code block: a marker an assistant reads as one. */
  clean: boolean;
}

/** The stretches of a text inside a fenced code block, from the line that opens one to the line that closes it. */
const fencesIn = (text: string): Array<{ at: number; end: number }> => {
  const found: Array<{ at: number; end: number }> = [];
  let open: { at: number; fence: string } | undefined;
  for (const line of text.matchAll(/^[ \t]*(`{3,}|~{3,})(.*)$/gm)) {
    const fence = line[1] as string;
    const rest = line[2] as string;
    // Code written in a line between backticks opens no block.
    if (open === undefined) open = fence.startsWith('`') && rest.includes('`') ? undefined : { at: line.index, fence };
    else if (fence.startsWith(open.fence) && rest.trim() === '') {
      found.push({ at: open.at, end: line.index });
      open = undefined;
    }
  }
  // One never closed is left out: the block `install` puts at the end of such a file would be in it.
  return found;
};

/** Every marker in a text, wherever it stands in its line. */
const markersIn = (text: string): Marker[] => {
  const fences = fencesIn(text);
  return [...text.matchAll(/<!-- \/?flowatlas:agents -->/g)].map(({ 0: marker, index }) => {
    const start = Math.max(text.lastIndexOf('\n', index - 1) + 1, index > 0 && text.startsWith('\uFEFF') ? 1 : 0);
    const end = index + marker.length;
    const indent = text.slice(start, index);
    const alone = /^[ \t]*$/.test(indent) && /^[ \t]*(?:\r?\n|$)/.test(text.slice(end));
    return { marker, at: start, end, indent, clean: alone && !fences.some((fence) => fence.at < start && start < fence.end) };
  });
};

interface Found {
  /** Where the block starts and ends in the text, its markers and indentation included, the last line's ending not. */
  at: number;
  end: number;
  /** What stands before each of its lines; undefined where they are not indented alike, which flowatlas never wrote. */
  indent: string | undefined;
  /** What is between the markers, without the indentation, its lines ended by `\n`. */
  inside: string;
}

/**
 * The one block a text holds; what is wrong where its markers are not one
 * pair, each on a line of its own; undefined where there is no marker at all.
 */
const blockIn = (text: string): Found | 'two blocks' | 'broken block' | undefined => {
  const markers = markersIn(text);
  if (markers.length === 0) return undefined;
  const opens = markers.filter((found) => found.marker === BLOCK_OPEN).length;
  if (opens > 1 && markers.length - opens > 1) return 'two blocks';
  const [open, close] = markers as [Marker, Marker | undefined];
  if (markers.length > 2 || close === undefined || open.marker !== BLOCK_OPEN || close.marker !== BLOCK_CLOSE || !open.clean || !close.clean) return 'broken block';
  const lines = unixLines(text.slice(open.end, close.at)).replace(/^[ \t]*\n/, '').split('\n');
  const alike = close.indent === open.indent && lines.every((line) => line === '' || line.startsWith(open.indent));
  return {
    at: open.at,
    end: close.end,
    indent: alike ? open.indent : undefined,
    inside: (alike ? lines.map((line) => line.slice(open.indent.length)) : lines).join('\n'),
  };
};

const unixLines = (text: string): string => text.replaceAll('\r\n', '\n');

/**
 * Whose a file's block is: none there; as flowatlas wrote it, indented as a
 * whole or not; edited; or markers that are not one clean pair - two blocks,
 * one without its pair, one quoted, in other text or in a code block - which
 * nothing here can take for a block, nor for none.
 */
export type SharedState = 'none' | 'ours' | 'edited' | 'two blocks' | 'broken block';

export const sharedState = (text: string): SharedState => {
  const found = blockIn(text);
  if (found === undefined) return 'none';
  if (typeof found === 'string') return found;
  if (found.indent === undefined) return 'edited';
  const mark = BLOCK_MARK.exec(found.inside);
  if (mark === null) return isReleased(found.inside) ? 'ours' : 'edited';
  return hashOf(found.inside.slice(0, mark.index) + found.inside.slice(mark.index + mark[0].length)) === mark[1] ? 'ours' : 'edited';
};

/**
 * The hashes of every block released up to 0.8.1, which carried no mark, with
 * the project's own words taken out (`releasedShape`). Made by each tag's own
 * template and texts; `released-blocks.json` holds the blocks themselves, and
 * the test beside this file says how they were made and holds these to them.
 * Nothing is added here for a later release: its blocks carry their hash.
 */
export const RELEASED: ReadonlySet<string> = new Set([
  'b6ae110661a2', // 0.7.0, plain
  '4e04cf157199', // 0.7.0, no tool upfront
  '613a2520fcae', // 0.7.0, one tool upfront
  'e85f2270ea50', // 0.7.0, some tools upfront
  '3b8a00dfadea', // 0.7.0, server registered; 0.7.0, server registered, an empty upfront list
  '0d228ecbcc0c', // 0.7.0, server registered, no tool upfront
  '4b5ce6066337', // 0.7.0, terminal
  '1fa687885f83', // 0.8.1, plain; 0.8.1, one tool upfront; 0.8.1, some tools upfront
  '47904e7205d9', // 0.8.1, no tool upfront
  '999365daaeae', // 0.8.1, server registered
  'dd4241383de7', // 0.8.1, server registered, no tool upfront; 0.8.1, server registered, an empty upfront list
  '039941ae709b', // 0.8.1, terminal
]);

const isReleased = (inside: string): boolean => {
  const shape = releasedShape(inside);
  return shape !== undefined && RELEASED.has(hashOf(shape));
};

/**
 * A block's text with what the project put into it taken out, so that what
 * is left is the release's own words: the services, the name the graph server
 * is registered under and the tools `mcp.upfront` names. Undefined where
 * those could not have been written: a count that is not the services' or a
 * repository of a service not among them.
 */
export const releasedShape = (inside: string): string | undefined => {
  const said = /^This repository \((.*)\) is one of (\d+) that the flowatlas graph joins \((.*?)\)\. (?=Ask )/m.exec(inside);
  if (said === null) return undefined;
  const services = (said[3] as string).split(', ');
  if (services.length !== Number(said[2]) || !(said[1] as string).split(', ').every((name) => services.includes(name))) return undefined;
  let shape = `${inside.slice(0, said.index)}{services} ${inside.slice(said.index + said[0].length)}`;
  const server = /`select:(mcp__[\w-]+?__)who_calls,/.exec(shape)?.[1];
  if (server !== undefined) shape = shape.replaceAll(server, '{server}');
  const upfront = /^- In Claude Code (\w+(?:, \w+)*(?: and \w+)?) (?:is|are) loaded already;/m.exec(shape);
  if (upfront !== null && (upfront[1] as string).split(/, | and /).every((tool) => CORE_TOOLS.some((core) => core === tool))) {
    // At the line itself: a tool's name (`dead`) may be a word of the questions above it.
    shape = shape.slice(0, upfront.index) + upfront[0].replace(upfront[1] as string, '{tools}') + shape.slice(upfront.index + upfront[0].length);
  }
  return shape;
};

/** The line ending most of a text's lines have. */
const endingOf = (text: string): string => {
  const windows = text.split('\r\n').length - 1;
  return windows * 2 > text.split('\n').length - 1 ? '\r\n' : '\n';
};

/**
 * A shared file's text with the block put in: in place of the one there, or
 * at its end after one empty line, in the file's own line ending. A block
 * that says the same already is left as it is, whatever its line endings. A
 * text whose markers are not one clean pair is given back as it was.
 */
export const withGuideBlock = (existing: string | undefined, block: string): string => {
  if (existing === undefined || existing === '') return `${block}\n`;
  const found = blockIn(existing);
  if (typeof found === 'string') return existing;
  const ending = endingOf(existing);
  // One line ending before it, always, so that taking the block out takes out exactly that.
  if (found === undefined) return `${existing}${ending}${block.replaceAll('\n', ending)}${ending}`;
  if (found.indent !== undefined && `${BLOCK_OPEN}\n${found.inside}${BLOCK_CLOSE}` === block) return existing;
  // As far in as its opening marker is, so a block in a list stays in it.
  const indent = found.indent ?? (/^[ \t]*/.exec(existing.slice(found.at)) as RegExpExecArray)[0];
  const own = block.replace(/^(?=.)/gm, indent).replaceAll('\n', ending);
  return `${existing.slice(0, found.at)}${own}${existing.slice(found.end)}`;
};

/** A shared file's text with the block taken out, as it was before; undefined when nothing else is left. */
export const withoutGuideBlock = (existing: string): string | undefined => {
  const found = blockIn(existing);
  if (found === undefined || typeof found === 'string') return existing;
  const after = existing.slice(found.end).replace(/^[ \t]*\r?\n/, '');
  let before = existing.slice(0, found.at);
  // The line ending put in with the block; kept where it is the end of the team's own line and more follows.
  if (after === '' || /\n\r?\n$/.test(before)) before = before.replace(/\r?\n$/, '');
  return before + after === '' ? undefined : before + after;
};
