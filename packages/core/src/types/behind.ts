/**
 * What lies behind the place where a type is not read any further (R259).
 *
 * Two revisions that both end there have the same to say of it, whatever
 * changed behind it. So the place keeps a hash of what the source declares
 * there: of a type written in place its fields, of a named one its
 * declaration, and of those everything they name. A name, an order, a comment
 * and a file are not in it: a type that only moved is the same one.
 */
import { createHash } from 'node:crypto';
import { Node, ts, type Node as TsNode, type Symbol as TsSymbol, type Type } from 'ts-morph';
import type { TypeEntry } from '../model/types.js';
import { patternKeysOf } from './pattern-keys.js';

/** Where an entry holds those hashes, each by the path of the field its reading ends at; `''` is the type itself. */
export const BEHIND_META = 'behind';

/** The hashes an entry holds, by path. */
export const behindOf = (entry: TypeEntry | undefined): Readonly<Record<string, string>> => {
  const found = entry?.meta?.[BEHIND_META];
  return typeof found === 'object' && found !== null ? (found as Record<string, string>) : {};
};

export const hashOf =(text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** What the names of such entries begin with. No source can declare a type of that name. */
export const IN_PLACE = 'in-place-';

/** The name of the entry that holds them for a shape written in place, which has no name of its own: what is known of it is its text. */
export const inPlaceName = (ref: string): string => `${IN_PLACE}${hashOf(ref)}`;

/** The ids of the types somebody declared, which is what is listed and counted: one written in place is no type of the project. */
export const declaredTypesIn = (types: Readonly<Record<string, unknown>>): string[] => Object.keys(types).filter((id) => !id.includes(`#${IN_PLACE}`));

/** How far a shape written in place is followed, and how many are: one a generic makes may nest for ever. */
const MOST_NESTED = 24;
const MOST_IN_PLACE = 5000;

/** How often what a declaration names is put in the place of the names. Which ones there are is counted apart, however far. */
const ROUNDS = 4;

/** A text longer than this is its hash, since each step may write the last one twice. */
const MOST_TEXT = 256;

const short = (text: string): string => (text.length > MOST_TEXT ? `~${hashOf(text)}` : text);

type Kept = Map<unknown, { text: string; named: ReadonlySet<TsSymbol> }>;

/** One declaration, or one place, being written: what was written of it, and what it names. */
interface Writing {
  /** How many rounds of names are left. */
  readonly round: number;
  readonly kept: Kept;
  readonly open: Set<unknown>;
  readonly frames: Array<Set<TsSymbol>>;
  /** The type parameters met, by the order they were met in: their names say nothing. */
  readonly parameters: Map<TsNode, string>;
  left: number;
}

const isTypeDeclaration = (node: TsNode): boolean =>
  Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node) || Node.isClassDeclaration(node) || Node.isEnumDeclaration(node);

/** Hashes of what is behind a place; `placeOf` names a declaration that is known by its name alone, one of a package or the language. */
export class Behind {
  readonly #placeOf: (declaration: TsNode) => string | undefined;
  readonly #declared = new Map<TsSymbol, Map<number, { text: string; named: ReadonlySet<TsSymbol> }>>();
  readonly #reach = new Map<TsSymbol, string>();

  constructor(placeOf: (declaration: TsNode) => string | undefined) {
    this.#placeOf = placeOf;
  }

  /** The hash of what `type` is, as far as the source says. */
  of(type: Type, site: TsNode): string {
    const { text, named } = this.#written(ROUNDS, (writing) => this.#type(writing, type, site, 0));
    return hashOf([text, ...[...named].map((symbol) => this.#reachOf(symbol)).sort()].join('\n'));
  }

  #written(round: number, write: (writing: Writing) => string): { text: string; named: ReadonlySet<TsSymbol> } {
    const named = new Set<TsSymbol>();
    const text = write({ round, kept: new Map(), open: new Set(), frames: [named], parameters: new Map(), left: MOST_IN_PLACE });
    return { text, named };
  }

  /** Every declaration one leads to, however far, itself among them. */
  #reachOf(symbol: TsSymbol): string {
    const known = this.#reach.get(symbol);
    if (known !== undefined) return known;
    const found = new Set([symbol]);
    for (const each of found) for (const next of this.#declaration(each, 0).named) found.add(next);
    const reach = hashOf([...found].map((each) => this.#declaration(each, ROUNDS).text).sort().join('\n'));
    this.#reach.set(symbol, reach);
    return reach;
  }

  #declaration(symbol: TsSymbol, round: number): { text: string; named: ReadonlySet<TsSymbol> } {
    const rounds = this.#declared.get(symbol) ?? new Map<number, { text: string; named: ReadonlySet<TsSymbol> }>();
    this.#declared.set(symbol, rounds);
    const known = rounds.get(round);
    if (known !== undefined) return known;
    const { text, named } = this.#written(round, (writing) =>
      symbol
        .getDeclarations()
        .filter(isTypeDeclaration)
        .map((declaration) => this.#declarationText(writing, declaration))
        .sort()
        .join('+'),
    );
    const found = { text: hashOf(text), named };
    rounds.set(round, found);
    return found;
  }

  /** A type the project declares, by what it is and not by its name. */
  #named(writing: Writing, symbol: TsSymbol): string {
    writing.frames.at(-1)?.add(symbol);
    return writing.round === 0 ? '@' : `@${this.#declaration(symbol, writing.round - 1).text}`;
  }

  /** What a symbol that names a type is written as; nothing for one that names none. */
  #symbol(writing: Writing, symbol: TsSymbol | undefined): string | undefined {
    const target = symbol?.getAliasedSymbol() ?? symbol;
    const declarations = target?.getDeclarations() ?? [];
    const parameter = declarations.find(Node.isTypeParameterDeclaration);
    if (parameter !== undefined) return this.#parameter(writing, parameter);
    const declaration = declarations.find(isTypeDeclaration);
    if (target === undefined || declaration === undefined) return undefined;
    const place = this.#placeOf(declaration);
    return place === undefined ? this.#named(writing, target) : place;
  }

  #parameter({ parameters }: Writing, declaration: TsNode): string {
    const known = parameters.get(declaration);
    if (known !== undefined) return known;
    const name = `$${parameters.size}`;
    parameters.set(declaration, name);
    return name;
  }

  /** What is written of a type once is written again, with what it names; one inside itself is not kept, since it is not whole. */
  #once(writing: Writing, type: Type, write: () => string): string {
    const key = type.compilerType;
    const kept = writing.kept.get(key);
    if (kept !== undefined) {
      for (const symbol of kept.named) writing.frames.at(-1)?.add(symbol);
      return kept.text;
    }
    if (writing.open.has(key)) return '#';
    writing.open.add(key);
    const named = new Set<TsSymbol>();
    writing.frames.push(named);
    const text = short(write());
    writing.frames.pop();
    writing.open.delete(key);
    for (const symbol of named) writing.frames.at(-1)?.add(symbol);
    writing.kept.set(key, { text, named });
    return text;
  }

  #type(writing: Writing, type: Type, site: TsNode, nested: number): string {
    const intrinsic = (type.compilerType as { intrinsicName?: string }).intrinsicName;
    if (type.isBoolean()) return 'boolean';
    if (intrinsic !== undefined) return intrinsic;
    if (type.isStringLiteral() || type.isNumberLiteral()) return JSON.stringify(type.getLiteralValue());
    const of = (each: Type): string => this.#type(writing, each, site, nested + 1);
    return this.#once(writing, type, () => {
      const alias = type.getAliasSymbol();
      const byName = (symbol: TsSymbol | undefined, args: readonly Type[]): string | undefined => {
        const name = this.#symbol(writing, symbol);
        return name === undefined ? undefined : args.length === 0 ? name : `${name}<${args.map(of).join(',')}>`;
      };
      const named = alias === undefined ? undefined : byName(alias, type.getAliasTypeArguments());
      if (named !== undefined) return named;
      if (type.isUnion()) return `(${type.getUnionTypes().map(of).sort().join('|')})`;
      if (type.isIntersection()) return `(${type.getIntersectionTypes().map(of).sort().join('&')})`;
      if (type.isTuple()) return `[${type.getTupleElements().map(of).join(',')}]`;
      const own = byName(type.getSymbol(), type.getTypeArguments());
      if (own !== undefined) return own;
      if (!type.isObject()) return type.getText(site);
      return this.#inPlace(writing, type, site, nested);
    });
  }

  #inPlace(writing: Writing, type: Type, site: TsNode, nested: number): string {
    writing.left -= 1;
    if (nested > MOST_NESTED || writing.left < 0) {
      const written = (type.getSymbol()?.getDeclarations() ?? []).map((declaration) => this.#node(writing, declaration));
      return `…${written.sort().join('+')}`;
    }
    const fields = type.getApparentProperties().map((property) => {
      const at = property.getValueDeclaration() ?? property.getDeclarations()[0] ?? site;
      return `${JSON.stringify(property.getName())}${property.hasFlags(ts.SymbolFlags.Optional) ? '?' : ''}:${this.#type(writing, property.getTypeAtLocation(at), at, nested + 1)}`;
    });
    const index = [type.getStringIndexType(), type.getNumberIndexType()].map((each) => (each === undefined ? '' : `[]:${this.#type(writing, each, site, nested + 1)}`));
    index.push(...patternKeysOf(type).map(({ key, value }) => `[${key}]:${this.#type(writing, value, site, nested + 1)}`));
    return `{${fields.sort().join(';')}${index.join('')}${type.getCallSignatures().length > 0 ? '()' : ''}}`;
  }

  #declarationText(writing: Writing, declaration: TsNode): string {
    const node = (each: TsNode): string => this.#node(writing, each);
    if (Node.isEnumDeclaration(declaration)) {
      return `enum(${declaration.getMembers().map((member) => JSON.stringify(member.getValue() ?? member.getName())).sort().join('|')})`;
    }
    if (Node.isTypeAliasDeclaration(declaration)) {
      return `${declaration.getTypeParameters().map(node).join(',')}${node(declaration.getTypeNodeOrThrow())}`;
    }
    if (Node.isInterfaceDeclaration(declaration)) {
      // One with nothing it extends is written as the same shape under a `type`.
      const [parameters, bases] = [declaration.getTypeParameters().map(node), declaration.getExtends().map(node)];
      return `${parameters.join(',')}${bases.length === 0 ? '' : `<:${bases.sort().join('&')}`}{${this.#members(writing, declaration.getMembers())}}`;
    }
    if (Node.isClassDeclaration(declaration)) {
      const [parameters, base] = [declaration.getTypeParameters().map(node), declaration.getExtends()];
      const inConstructor = declaration.getConstructors().flatMap((each) => each.getParameters().filter((parameter) => parameter.isParameterProperty()));
      return `${parameters.join(',')}<:${base === undefined ? '' : node(base)}{${this.#members(writing, [...declaration.getInstanceProperties(), ...inConstructor])}}`;
    }
    return node(declaration);
  }

  /** The members of a shape in the order of what they say. One that is a method is no field. */
  #members(writing: Writing, members: readonly TsNode[]): string {
    return members
      .filter((member) => !Node.isMethodSignature(member) && !Node.isSetAccessorDeclaration(member))
      .map((member) => this.#node(writing, member))
      .sort()
      .join(';');
  }

  /** What a list is of, as `T[]` and as `Array<T>`, which is one type written twice; whether it may be written to says nothing. */
  #elementOf(node: TsNode): TsNode | undefined {
    if (Node.isArrayTypeNode(node)) return node.getElementTypeNode();
    if (!Node.isTypeReference(node)) return undefined;
    const [element, ...others] = node.getTypeArguments();
    if (others.length > 0 || !['Array', 'ReadonlyArray'].includes(node.getTypeName().getText())) return undefined;
    const isOwn = node.getTypeName().getSymbol()?.getDeclarations().some((declaration) => isTypeDeclaration(declaration) && this.#placeOf(declaration) === undefined);
    return isOwn === true ? undefined : element;
  }

  #node(writing: Writing, node: TsNode): string {
    const of = (each: TsNode): string => this.#node(writing, each);
    if (Node.isIdentifier(node)) return this.#symbol(writing, node.getSymbol()) ?? node.getText();
    if (Node.isQualifiedName(node)) return of(node.getRight());
    if (Node.isPropertyAccessExpression(node)) return this.#symbol(writing, node.getNameNode().getSymbol()) ?? node.getText();
    if (Node.isParenthesizedTypeNode(node)) return of(node.getTypeNode());
    if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) return JSON.stringify(node.getLiteralValue());
    const element = this.#elementOf(node);
    if (element !== undefined) return `${of(element)}[]`;
    if (Node.isTypeOperatorTypeNode(node) && node.getOperator() === ts.SyntaxKind.ReadonlyKeyword) return of(node.getTypeNode());
    if (Node.isTypeQuery(node) || Node.isImportTypeNode(node)) return this.#type(writing, node.getType(), node, 0);
    if (Node.isTypeLiteral(node)) return `{${this.#members(writing, node.getMembers())}}`;
    if (Node.isUnionTypeNode(node)) return `(${node.getTypeNodes().map(of).sort().join('|')})`;
    if (Node.isIntersectionTypeNode(node)) return `(${node.getTypeNodes().map(of).sort().join('&')})`;
    if (Node.isPropertySignature(node) || Node.isPropertyDeclaration(node) || Node.isParameterDeclaration(node) || Node.isGetAccessorDeclaration(node)) {
      const written = Node.isGetAccessorDeclaration(node) ? node.getReturnTypeNode() : node.getTypeNode();
      const isOptional = !Node.isGetAccessorDeclaration(node) && node.hasQuestionToken();
      const decorators = Node.isPropertySignature(node) ? [] : node.getDecorators().map(of);
      return `${decorators.sort().join('')}${JSON.stringify(node.getName())}${isOptional ? '?' : ''}:${written === undefined ? this.#type(writing, node.getType(), node, 0) : of(written)}`;
    }
    if (Node.isTypeParameterDeclaration(node)) {
      const [constraint, preset] = [node.getConstraint(), node.getDefault()];
      return `${this.#parameter(writing, node)}${constraint === undefined ? '' : `:${of(constraint)}`}${preset === undefined ? '' : `=${of(preset)}`}`;
    }
    const children = node.getChildren().filter((child) => !Node.isJSDoc(child));
    // The comma after the last of a list says nothing.
    const parts = node.getKind() === ts.SyntaxKind.SyntaxList && children.at(-1)?.getKind() === ts.SyntaxKind.CommaToken ? children.slice(0, -1) : children;
    return parts.length === 0 ? node.getText() : parts.map(of).join(' ');
  }
}
