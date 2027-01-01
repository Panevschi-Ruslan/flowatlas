import type { Node as TsNode } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { isPlatformProvided } from './platform-fetch.js';
import { deref } from './trace.js';

/** The two things the platform makes an address of: `new URL(written, base)`. */
export interface UrlMade {
  readonly written: TsNode;
  readonly base?: TsNode;
}

/** What of a `URL` can be set later so that it goes elsewhere; its query cannot. */
const MOVES: ReadonlySet<string> = new Set(['href', 'protocol', 'host', 'hostname', 'port', 'pathname']);

/** The names of the calls and the property that write a `URL` out as text. */
const AS_TEXT: ReadonlySet<string> = new Set(['toString', 'toJSON']);

/** What a `URL` written out as text is made from: `url.href`, `url.toString()`, `String(url)`. */
const shownBy = (node: TsNode): TsNode | undefined => {
  if (Node.isPropertyAccessExpression(node)) return node.getName() === 'href' ? node.getExpression() : undefined;
  if (!Node.isCallExpression(node)) return undefined;
  const callee = node.getExpression();
  if (Node.isPropertyAccessExpression(callee)) return AS_TEXT.has(callee.getName()) && node.getArguments().length === 0 ? callee.getExpression() : undefined;
  return Node.isIdentifier(callee) && callee.getText() === 'String' ? node.getArguments()[0] : undefined;
};

/** Whether the block a name is given a `URL` in sets another host or path on it: `url.pathname = …`. */
const isMovedLater = (name: TsNode): boolean => {
  if (!Node.isIdentifier(name)) return false;
  const declaration = name.getSymbol()?.getDeclarations()[0];
  const block = declaration?.getFirstAncestor((each) => Node.isBlock(each) || Node.isSourceFile(each));
  return (
    block?.getDescendantsOfKind(SyntaxKind.BinaryExpression).some((each) => {
      const set = each.getLeft();
      return each.getOperatorToken().getText().endsWith('=') && Node.isPropertyAccessExpression(set) && MOVES.has(set.getName()) && set.getExpression().getText() === name.getText();
    }) ?? false
  );
};

/**
 * What an address is made of where the platform's `URL` makes it (R245, R248),
 * as it is, written out as text or kept under a name; `moved` where its host or
 * its path is set later, which leaves nothing known of it. Nothing for
 * anything else, a class named `URL` of the repository's own among it.
 */
export const urlMadeOf = (node: TsNode): UrlMade | 'moved' | undefined => {
  const value = deref(node);
  const shown = shownBy(value);
  const holder = shown ?? node;
  const made = deref(holder);
  if (!Node.isNewExpression(made)) return undefined;
  const callee = made.getExpression();
  if (!Node.isIdentifier(callee) || callee.getText() !== 'URL' || !isPlatformProvided(callee)) return undefined;
  const [written, base] = made.getArguments();
  if (written === undefined) return undefined;
  if (isMovedLater(holder)) return 'moved';
  return { written, ...(base === undefined ? {} : { base }) };
};

/** How the code writes what a base is read from, where a row and `services[].baseUrlAt` can name it: a name, or names behind dots. */
export const nameOfBase = (node: TsNode): string | undefined => {
  const text = node.getText().replace(/[?!](?=\.|$)/g, '');
  return /^[\w$]+(?:\.[\w$#]+)*$/.test(text) && text.length <= 80 ? text : undefined;
};
