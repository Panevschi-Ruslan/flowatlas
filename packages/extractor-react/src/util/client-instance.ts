import { declarationOf, defaultHeadersWritten, headersAHookAdds, isPlatformProvided, joinHookHeaders, NO_HOOK_HEADERS, PLATFORM_HEADERS, quoteOfCallee, writtenHeaderNames, type HookHeaders } from '@flowatlas/core';
import type { CallExpression, Node as TsNode, ObjectLiteralExpression, SourceFile } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { CLIENT_FACTORIES, type ClientFactory } from '../clients.js';
import { declaredGlobals } from './page-globals.js';
import { branchedRewrite, functionsOf, rewriteKey, rewritesOf, type Rewrite, type RewriteReading } from './request-rewrite.js';
import { analyzeClientBase, isSomewhere, type ApiUrl, type Bindings } from './url.js';

/**
 * An instance of an installed client, and the base it was made with (P239).
 *
 * `axios.create({ baseURL: import.meta.env.VITE_API_URL })` is written once, in
 * one module, and every screen imports the result and writes `/orders` through
 * it. The address the request reaches is the two together, and until this was
 * read the graph recorded `/orders` alone - an address that joins a route only
 * by its path, and joins nothing where two services serve it. The fix is R114's:
 * the base is read where it is written and folded into the address the graph
 * records, so the linker has one string to compare.
 */
export interface ClientInstance {
  readonly factory: ClientFactory;
  /** The base every request through it is written under, when one was read. */
  readonly base?: ApiUrl;
  /**
   * Where a base was written and could not be read, and why, when that is what
   * happened. The request then keeps the path it writes, and the line is said
   * once.
   */
  readonly unread?: { readonly at: TsNode; readonly why: string };
  /**
   * What the functions the client runs before every request through it do to
   * the address, when they were read and agree (P244): an interceptor
   * registered on it afterwards, a hook among the options it was made with.
   */
  readonly rewrite?: Rewrite;
  /**
   * Where such a function rewrites the address and nothing certain could be
   * taken from it, and why. The instance keeps the base it was made with, which
   * is what every request the function leaves alone goes out under.
   */
  readonly rewriteUnread?: { readonly at: TsNode; readonly why: string };
  /** Every reading of such functions, before they are put together. */
  readonly readings?: readonly RewriteReading[];
  /**
   * The headers every request through it carries from the options it is made
   * with (P262), lower-cased; `unread` where they are written and cannot be
   * read.
   */
  readonly headers?: readonly string[] | 'unread';
  /**
   * What the functions that run before each of its requests - a hook among
   * its options, an interceptor registered on it, a call's own hook - do to
   * its headers (P265): the names they add, and whether they may add or
   * remove ones nothing here reads. Absent where nothing runs, or nothing
   * that runs touches them.
   */
  readonly hookHeaders?: HookHeaders;
}

export interface InstanceOptions {
  readonly sharedPackages?: readonly string[];
  /** The packages a page of the repository loads by a script tag, whose browser build is a global (P310): asked only where such a global is called. */
  readonly pageLoaded?: () => ReadonlySet<string>;
  /** The globals a script declares for its linter, in a comment or the linter's configuration (P310, P311): the comment alone where not said. */
  readonly declared?: (file: SourceFile) => ReadonlySet<string>;
  /** The repository's own source files, where `defaults` assignments are looked for. */
  readonly files: () => readonly SourceFile[];
}

/** The `hookHeaders` an instance keeps: nothing where its hooks do nothing to its headers. */
const withHeaders = (headers: HookHeaders): { hookHeaders?: HookHeaders } =>
  headers.unread || headers.keys.length > 0 || headers.replaces === true ? { hookHeaders: headers } : {};

/** How many names, functions and parents an instance is followed through before giving up. */
const DEPTH = 6;

const unwrap = (node: TsNode): TsNode => {
  let current = node;
  while (
    Node.isParenthesizedExpression(current) ||
    Node.isAsExpression(current) ||
    Node.isNonNullExpression(current) ||
    Node.isSatisfiesExpression(current) ||
    Node.isTypeAssertion(current)
  ) {
    current = current.getExpression();
  }
  return current;
};

/** The module a `require('…')` names, through a `.default` taken off it: `require('axios').default`. */
const requiredModule = (node: TsNode | undefined): string | undefined => {
  let at = node === undefined ? undefined : unwrap(node);
  if (at !== undefined && Node.isPropertyAccessExpression(at) && at.getName() === 'default') at = unwrap(at.getExpression());
  if (at === undefined || !Node.isCallExpression(at)) return undefined;
  const callee = at.getExpression();
  const [specifier] = at.getArguments();
  if (!Node.isIdentifier(callee) || callee.getText() !== 'require' || at.getArguments().length !== 1) return undefined;
  return specifier !== undefined && (Node.isStringLiteral(specifier) || Node.isNoSubstitutionTemplateLiteral(specifier)) ? specifier.getLiteralValue() : undefined;
};

/**
 * The package a name is imported from, read off its import rather than its
 * type: an `import`, an `import x = require('…')`, or a CommonJS script's
 * `const axios = require('axios')` (P317), which is the same import spelled
 * the older way.
 */
const importedFrom = (node: TsNode): string | undefined => {
  if (!Node.isIdentifier(node)) return undefined;
  for (const declaration of node.getSymbol()?.getDeclarations() ?? []) {
    const statement = declaration.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
    if (statement !== undefined) return statement.getModuleSpecifierValue();
    if (Node.isImportEqualsDeclaration(declaration)) {
      const reference = declaration.getModuleReference();
      if (Node.isExternalModuleReference(reference)) {
        const specifier = reference.getExpression();
        if (specifier !== undefined && Node.isStringLiteral(specifier)) return specifier.getLiteralValue();
      }
    }
    // The module itself, kept under a name; never a member destructured out of it.
    if (Node.isVariableDeclaration(declaration) && Node.isIdentifier(declaration.getNameNode())) {
      const module = requiredModule(declaration.getInitializer());
      if (module !== undefined) return module;
    }
  }
  return undefined;
};

/**
 * The client a name is the module of, when it is: imported from the client's
 * package, one of the names the framework provides without an import, or the
 * global a page loads its browser build as (P310).
 *
 * Read off the import and not the type, so a clone with nothing installed reads
 * the same instance a built one does. A name declared in the repository is never
 * the module, whatever it is called.
 */
export const moduleFactory = (
  node: TsNode,
  pageLoaded: () => ReadonlySet<string> = () => NOTHING_LOADED,
  declared: (file: SourceFile) => ReadonlySet<string> = declaredGlobals,
  depth = 0,
): ClientFactory | undefined => {
  const target = unwrap(node);
  if (!Node.isIdentifier(target)) return undefined;
  const from = importedFrom(target);
  if (from !== undefined) return CLIENT_FACTORIES.find((factory) => factory.modules.includes(from));
  // A wrapper's parameter is what the wrapper is run with (P311): `$` in
  // `(function ($) { … })(jQuery)`.
  const handed = depth < 2 ? wrapperArgument(target) : undefined;
  if (handed !== undefined) return moduleFactory(handed, pageLoaded, declared, depth + 1);
  const name = target.getText();
  // The global a page's script tag loads, or the script or its linter's configuration declares (P310, P311).
  const loaded = (factory: ClientFactory): boolean =>
    factory.pageGlobals?.includes(name) === true && (factory.modules.some((module) => pageLoaded().has(module)) || declared(target.getSourceFile()).has(name));
  return CLIENT_FACTORIES.find((factory) => (factory.globals?.includes(name) === true || loaded(factory)) && isPlatformProvided(target));
};

/**
 * The client whose browser build leaves a name on the page, where a script
 * calls the name with nothing saying the page has it (P323): no import, no
 * script tag of a page loading the client, no `/* global *\/` comment and no
 * linter configuration declaring it, and nothing in the repository declaring
 * the name. `moduleFactory` reads no such call; it is said rather than left
 * silent. A wrapper's parameter is read as what the wrapper is handed.
 */
export const undeclaredPageGlobal = (
  node: TsNode,
  pageLoaded: () => ReadonlySet<string> = () => NOTHING_LOADED,
  declared: (file: SourceFile) => ReadonlySet<string> = declaredGlobals,
  depth = 0,
): { factory: ClientFactory; name: string } | undefined => {
  const target = unwrap(node);
  if (!Node.isIdentifier(target) || importedFrom(target) !== undefined) return undefined;
  const handed = depth < 2 ? wrapperArgument(target) : undefined;
  if (handed !== undefined) return undeclaredPageGlobal(handed, pageLoaded, declared, depth + 1);
  const name = target.getText();
  const factory = CLIENT_FACTORIES.find((each) => each.pageGlobals?.includes(name) === true);
  if (factory === undefined || !declaredNowhere(target)) return undefined;
  return moduleFactory(target, pageLoaded, declared) === undefined ? { factory, name } : undefined;
};

/**
 * Whether a call's name is a client's browser global, taken from no import
 * and declared by nothing of the repository (P334): `ky(url)` with no `import
 * ky`. Such a name is the client's only where the page has it - a script tag,
 * a `/* global *\/` comment, a linter global - so it is read through
 * {@link moduleFactory} like `ky.get(url)`, never by its name alone.
 */
export const isBarePageGlobal = (node: TsNode): boolean => {
  const target = unwrap(node);
  if (!Node.isIdentifier(target) || importedFrom(target) !== undefined) return false;
  const name = target.getText();
  return CLIENT_FACTORIES.some((factory) => factory.pageGlobals?.includes(name) === true) && declaredNowhere(target);
};

/** Whether nothing of the repository declares a name: no declaration, or only an installed package's typings. */
const declaredNowhere = (name: TsNode): boolean =>
  (name.getSymbol()?.getDeclarations() ?? []).every((declaration) => declaration.getSourceFile().isDeclarationFile() || declaration.getSourceFile().isInNodeModules());

/** What a parameter of a function run at once is handed, where the name is one (P311). */
const wrapperArgument = (name: TsNode): TsNode | undefined => {
  const declarations = name.getSymbol()?.getDeclarations() ?? [];
  const [parameter] = declarations;
  if (declarations.length !== 1 || parameter === undefined || !Node.isParameterDeclaration(parameter)) return undefined;
  const fn = parameter.getParent();
  if (!Node.isFunctionExpression(fn) && !Node.isArrowFunction(fn)) return undefined;
  let callee: TsNode = fn;
  let call = fn.getParent();
  while (call !== undefined && Node.isParenthesizedExpression(call)) {
    callee = call;
    call = call.getParent();
  }
  if (call === undefined || !Node.isCallExpression(call)) return undefined;
  if (call.getExpression() === callee) return call.getArguments()[fn.getParameters().indexOf(parameter)];
  // jQuery hands a function it runs once the page is ready jQuery itself
  // (P317): `$` in `jQuery(function ($) { … })` and `jQuery(document).ready(function ($) { … })`.
  return fn.getParameters().indexOf(parameter) === 0 && call.getArguments()[0] === callee ? readyCallee(call) : undefined;
};

/** The module a call running a function once the page is ready is made on: `jQuery` of `jQuery(fn)` or `jQuery(document).ready(fn)`. */
const readyCallee = (call: CallExpression): TsNode | undefined => {
  const callee = unwrap(call.getExpression());
  if (Node.isIdentifier(callee)) return call.getArguments().length === 1 ? callee : undefined;
  if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'ready') return undefined;
  const selection = unwrap(callee.getExpression());
  const root = Node.isCallExpression(selection) ? unwrap(selection.getExpression()) : selection;
  return Node.isIdentifier(root) ? root : undefined;
};

const NOTHING_LOADED: ReadonlySet<string> = new Set();

/** The one expression a function of the repository answers with, when it has one. */
const returnedBy = (fn: TsNode): TsNode | undefined => {
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn) && !Node.isFunctionDeclaration(fn)) return undefined;
  const body = fn.getBody();
  if (body === undefined) return undefined;
  if (!Node.isBlock(body)) return body;
  const returned = body
    .getDescendantsOfKind(SyntaxKind.ReturnStatement)
    .filter((statement) => statement.getFirstAncestor((node) => Node.isFunctionLikeDeclaration(node)) === fn)
    .map((statement) => statement.getExpression());
  return returned.length === 1 ? returned[0] : undefined;
};

/** The function a declaration holds, when it is one. */
const functionOf = (declaration: TsNode | undefined): TsNode | undefined => {
  if (declaration === undefined) return undefined;
  if (Node.isFunctionDeclaration(declaration)) return declaration;
  if (Node.isVariableDeclaration(declaration)) {
    const value = declaration.getInitializer();
    return value !== undefined && (Node.isArrowFunction(value) || Node.isFunctionExpression(value)) ? value : undefined;
  }
  return undefined;
};

/** The expression a field of a class is given, at its declaration or once in the constructor. */
const fieldValue = (declaration: TsNode): TsNode | undefined => {
  if (!Node.isPropertyDeclaration(declaration)) return undefined;
  const written = declaration.getInitializer();
  if (written !== undefined) return written;
  const cls = declaration.getParent();
  if (!Node.isClassDeclaration(cls) && !Node.isClassExpression(cls)) return undefined;
  const name = declaration.getName();
  const assigned = cls
    .getConstructors()
    .flatMap((constructor) => constructor.getDescendantsOfKind(SyntaxKind.BinaryExpression))
    .filter((binary) => {
      const left = binary.getLeft();
      return (
        binary.getOperatorToken().getKind() === SyntaxKind.EqualsToken &&
        Node.isPropertyAccessExpression(left) &&
        Node.isThisExpression(left.getExpression()) &&
        left.getName() === name
      );
    });
  return assigned.length === 1 ? assigned[0]?.getRight() : undefined;
};

/**
 * The expression a declaration stands for: a `const`, a field, a key of an
 * object, a default export. A parameter, or anything else handed in from
 * outside, stands for nothing that can be read here.
 */
const valueOfDeclaration = (declaration: TsNode): TsNode | undefined => {
  if (Node.isVariableDeclaration(declaration)) return declaration.getInitializer();
  if (Node.isPropertyAssignment(declaration)) return declaration.getInitializer();
  if (Node.isExportAssignment(declaration)) return declaration.getExpression();
  return fieldValue(declaration);
};

/** The value written for a key of an object, read through the spreads in it (the last one written wins). */
type Found = { readonly kind: 'value'; readonly node: TsNode } | { readonly kind: 'absent' } | { readonly kind: 'unread'; readonly at: TsNode };

/**
 * The object an options argument is, when it is one that can be read: written
 * in place, a `const` holding one, or a parameter a caller handed one to.
 */
const objectOf = (node: TsNode, bindings: Bindings | undefined, depth: number): ObjectLiteralExpression | undefined => {
  if (depth > DEPTH) return undefined;
  const target = unwrap(node);
  if (Node.isObjectLiteralExpression(target)) return target;
  if (!Node.isIdentifier(target)) return undefined;
  const declaration = target.getSymbol()?.getDeclarations()[0];
  if (declaration === undefined) return undefined;
  const bound = bindings?.values.get(declaration);
  if (bound !== undefined) return objectOf(bound, bindings?.under, depth + 1);
  const value = Node.isVariableDeclaration(declaration) ? declaration.getInitializer() : undefined;
  return value === undefined ? undefined : objectOf(value, bindings, depth + 1);
};

const keyIn = (object: ObjectLiteralExpression, key: string, bindings: Bindings | undefined, depth: number): Found => {
  const properties = object.getProperties();
  for (let index = properties.length - 1; index >= 0; index -= 1) {
    const property = properties[index];
    if (property === undefined) continue;
    if (Node.isPropertyAssignment(property) && property.getName().replace(/^['"]|['"]$/g, '') === key) {
      const value = property.getInitializer();
      return value === undefined ? { kind: 'unread', at: property } : { kind: 'value', node: value };
    }
    if (Node.isShorthandPropertyAssignment(property) && property.getName() === key) {
      return { kind: 'value', node: property.getNameNode() };
    }
    // A hook written as a method, `onRequest({ options }) { ... }` (P244).
    if (Node.isMethodDeclaration(property) && property.getName() === key) return { kind: 'value', node: property };
    if (Node.isSpreadAssignment(property)) {
      const spread = objectOf(property.getExpression(), bindings, depth + 1);
      if (spread === undefined) return { kind: 'unread', at: property };
      const inner = keyIn(spread, key, bindings, depth + 1);
      if (inner.kind !== 'absent') return inner;
    }
  }
  return { kind: 'absent' };
};

/**
 * What a name written for a base stands for, through what callers bound it to.
 *
 * `{ baseURL }` written short names a binding of the same name, which the
 * checker answers for under a symbol of its own; and a factory of the
 * repository's own, `createApi(import.meta.env.VITE_API)`, hands its base in as
 * a parameter. Both are settled here so the base reader is asked about the
 * expression that was actually written.
 */
const settled = (node: TsNode, bindings: Bindings | undefined): { node: TsNode; bindings?: Bindings } => {
  let current = unwrap(node);
  let under = bindings;
  for (let depth = 0; depth < DEPTH; depth += 1) {
    const parent = current.getParent();
    const symbol =
      parent !== undefined && Node.isShorthandPropertyAssignment(parent) && parent.getNameNode() === current
        ? parent.getValueSymbol()
        : Node.isIdentifier(current)
          ? current.getSymbol()
          : undefined;
    const declaration = symbol?.getDeclarations()[0];
    const bound = declaration === undefined ? undefined : under?.values.get(declaration);
    if (bound === undefined) {
      // A short key naming a `const` is the `const`'s value, read as one.
      if (parent !== undefined && Node.isShorthandPropertyAssignment(parent) && declaration !== undefined && Node.isVariableDeclaration(declaration)) {
        const value = declaration.getInitializer();
        if (value !== undefined) return { node: value, ...(under === undefined ? {} : { bindings: under }) };
      }
      return { node: current, ...(under === undefined ? {} : { bindings: under }) };
    }
    current = unwrap(bound);
    under = under?.under;
  }
  return { node: current, ...(under === undefined ? {} : { bindings: under }) };
};

/**
 * The declaration a call that makes an instance is the value of: a `const`, a
 * field (at its declaration or assigned once in the constructor), a key of an
 * object, a default export. The same declaration a name of the instance leads
 * back to, which is how a `defaults` assignment finds the instance it sets.
 */
const holderAt = (made: CallExpression): TsNode | undefined => {
  let at: TsNode = made;
  let parent = at.getParent();
  while (
    parent !== undefined &&
    (Node.isParenthesizedExpression(parent) || Node.isAsExpression(parent) || Node.isSatisfiesExpression(parent) || Node.isNonNullExpression(parent))
  ) {
    at = parent;
    parent = at.getParent();
  }
  if (parent === undefined) return undefined;
  if (Node.isVariableDeclaration(parent) || Node.isPropertyDeclaration(parent) || Node.isPropertyAssignment(parent) || Node.isExportAssignment(parent)) {
    return parent;
  }
  if (Node.isBinaryExpression(parent) && parent.getRight() === at && parent.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
    return declarationOf(parent.getLeft());
  }
  return undefined;
};

/**
 * What a member chain is called on, when a callee spells the chain:
 * `api.interceptors.request.use` is `api` for `interceptors / request / use`.
 */
const ownerOfChain = (callee: TsNode, chain: readonly string[]): TsNode | undefined => {
  let current = unwrap(callee);
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    if (!Node.isPropertyAccessExpression(current) || current.getName() !== chain[index]) return undefined;
    current = unwrap(current.getExpression());
  }
  return current;
};

/** The bindings a call to a function of the repository makes of its parameters. */
const bindingsAt = (call: CallExpression, fn: TsNode, under: Bindings | undefined): Bindings | undefined => {
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn) && !Node.isFunctionDeclaration(fn)) return under;
  const values = new Map<TsNode, TsNode>();
  const args = call.getArguments();
  fn.getParameters().forEach((parameter, index) => {
    const argument = args[index];
    if (argument !== undefined) values.set(parameter, argument);
  });
  return values.size === 0 ? under : { values, ...(under === undefined ? {} : { under }) };
};

/**
 * The instances a repository makes, and the base of each, asked once.
 *
 * Reached from every request written through an instance, so a declaration is
 * answered once and the whole repository is searched for `defaults` assignments
 * once, and only the first time any instance is asked.
 */
export const clientInstances = (options: InstanceOptions) => {
  const { sharedPackages = [] } = options;
  const byDeclaration = new Map<TsNode, ClientInstance | null>();
  const factoryOfModule = (node: TsNode): ClientFactory | undefined => moduleFactory(node, options.pageLoaded, options.declared);

  /**
   * `x.defaults.baseURL = ...` and `x.interceptors.request.use(fn)` anywhere in
   * the repository, by the declaration `x` holds: what is done to an instance
   * after it is made (P239, P244).
   */
  let assignments: Map<TsNode | ClientFactory, TsNode[]> | undefined;
  /**
   * What the repository writes to each client's default headers
   * (`axios.defaults.headers.common[...] = ...`), by the client written to
   * (P276), and whether a write lands on a client nothing here places, which
   * any instance may then be.
   */
  const headerDefaults = new Map<TsNode | ClientFactory, HookHeaders[]>();
  let headerDefaultsUnplaced = false;
  let registrations: Map<TsNode | ClientFactory, Array<{ factory: ClientFactory; fn: TsNode }>> | undefined;
  const scan = (): void => {
    if (assignments !== undefined) return;
    assignments = new Map();
    const registered = new Map<TsNode | ClientFactory, Array<{ factory: ClientFactory; fn: TsNode }>>();
    registrations = registered;
    const keys = new Set(CLIENT_FACTORIES.flatMap((factory) => (factory.defaults === undefined ? [] : [`${factory.defaults}.${factory.baseKey}`])));
    const chains = CLIENT_FACTORIES.flatMap((factory) => (factory.rewrites?.registeredAt === undefined ? [] : [{ factory, chain: factory.rewrites.registeredAt }]));
    for (const file of options.files()) {
      const text = file.getFullText();
      if (/\.defaults\.headers\b/.test(text)) {
        for (const node of [...file.getDescendantsOfKind(SyntaxKind.BinaryExpression), ...file.getDescendantsOfKind(SyntaxKind.DeleteExpression)]) {
          const written = defaultHeadersWritten(node);
          if (written === undefined) continue;
          const key = factoryOfModule(written.owner) ?? holderOf(written.owner);
          if (key === undefined) headerDefaultsUnplaced = true;
          else headerDefaults.set(key, [...(headerDefaults.get(key) ?? []), written.headers]);
        }
      }
      if (chains.some(({ chain }) => chain.every((name) => text.includes(name)))) {
        for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
          for (const { factory, chain } of chains) {
            const owner = ownerOfChain(call.getExpression(), chain);
            if (owner === undefined) continue;
            const module = factoryOfModule(owner);
            if (module !== undefined && module !== factory) continue;
            const key = module ?? holderOf(owner);
            const [handed] = call.getArguments();
            if (key === undefined || handed === undefined) continue;
            for (const fn of functionsOf(handed)) registered.set(key, [...(registered.get(key) ?? []), { factory, fn }]);
          }
        }
      }
      if ([...keys].some((key) => text.includes(key))) {
        for (const binary of file.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
          if (binary.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
          const left = binary.getLeft();
          if (!Node.isPropertyAccessExpression(left)) continue;
          const defaults = left.getExpression();
          if (!Node.isPropertyAccessExpression(defaults)) continue;
          const owner = defaults.getExpression();
          const module = factoryOfModule(owner);
          const factory = module ?? CLIENT_FACTORIES.find((each) => each.defaults === defaults.getName());
          if (factory?.defaults !== defaults.getName() || factory.baseKey !== left.getName()) continue;
          const key = module ?? holderOf(owner);
          if (key === undefined) continue;
          assignments.set(key, [...(assignments.get(key) ?? []), binary.getRight()]);
        }
      }
    }
  };
  const defaultsOf = (holder: TsNode | ClientFactory): readonly TsNode[] => {
    scan();
    return assignments?.get(holder) ?? [];
  };
  /** What the functions registered on an instance afterwards do to its headers (P265). */
  const registeredHeaders = (holder: TsNode | ClientFactory, factory: ClientFactory): HookHeaders => {
    scan();
    const handed = factory.rewrites?.handed;
    const fns = (registrations?.get(holder) ?? []).filter((each) => each.factory === factory);
    return handed === undefined ? NO_HOOK_HEADERS : joinHookHeaders(fns.map((each) => headersAHookAdds(each.fn, handed, [PLATFORM_HEADERS])));
  };
  /** What the functions registered on an instance afterwards do to its address (P244). */
  const registeredOn = (holder: TsNode | ClientFactory, factory: ClientFactory): RewriteReading[] => {
    scan();
    return (registrations?.get(holder) ?? [])
      .filter((each) => each.factory === factory)
      .flatMap((each) => rewritesOf(each.fn, factory, (node) => readBase(node, undefined)));
  };

  /** The declaration that holds an instance a name is, the one whose value makes it. */
  const holderOf = (node: TsNode): TsNode | undefined => {
    let current = unwrap(node);
    for (let depth = 0; depth < DEPTH; depth += 1) {
      if (!Node.isIdentifier(current) && !Node.isPropertyAccessExpression(current)) return undefined;
      const declaration = declarationOf(current);
      if (declaration === undefined) return undefined;
      const value = valueOfDeclaration(declaration);
      if (value === undefined) return undefined;
      const inner = unwrap(value);
      if (!Node.isIdentifier(inner) && !Node.isPropertyAccessExpression(inner)) return declaration;
      current = inner;
    }
    return undefined;
  };

  /** A base written for an instance, read as every other base is. */
  const readBase = (written: TsNode, bindings: Bindings | undefined): ApiUrl | 'unread' => {
    const at = settled(written, bindings);
    const base = analyzeClientBase(at.node, { sharedPackages, ...(at.bindings === undefined ? {} : { bindings: at.bindings }) });
    return isSomewhere(base) ? base : 'unread';
  };

  /** The base the options an instance is made with write, or what stopped them being read. */
  const baseIn = (
    factory: ClientFactory,
    call: CallExpression,
    bindings: Bindings | undefined,
  ): { base?: ApiUrl; unread?: ClientInstance['unread']; written: boolean } => {
    const [config] = call.getArguments();
    if (config === undefined) return { written: false };
    const object = objectOf(config, bindings, 0);
    if (object === undefined) {
      return { written: true, unread: { at: call, why: `the options ${quoteOfCallee(call.getExpression())} is made with could not be read` } };
    }
    const found = keyIn(object, factory.baseKey, bindings, 0);
    if (found.kind === 'absent') return { written: false };
    if (found.kind === 'unread') {
      return { written: true, unread: { at: found.at, why: `${factory.baseKey} may be written in what is spread here, and that could not be read` } };
    }
    const base = readBase(found.node, bindings);
    return base === 'unread'
      ? { written: true, unread: { at: found.node, why: `${factory.baseKey} is written and could not be read` } }
      : { written: true, base };
  };

  /** The headers the options an instance is made with write (P262): their names, or `unread`. */
  const headersIn = (call: CallExpression, bindings: Bindings | undefined): ClientInstance['headers'] => {
    const [config] = call.getArguments();
    if (config === undefined) return undefined;
    const object = objectOf(config, bindings, 0);
    if (object === undefined) return 'unread';
    const found = keyIn(object, 'headers', bindings, 0);
    if (found.kind === 'absent') return undefined;
    if (found.kind === 'unread') return 'unread';
    const names = writtenHeaderNames(settled(found.node, bindings).node, [PLATFORM_HEADERS]);
    return names === undefined ? 'unread' : names;
  };

  /** An instance's headers and its parent's together, as `extend` merges them. */
  const mergedHeaders = (own: ClientInstance['headers'], parent: ClientInstance['headers']): ClientInstance['headers'] => {
    if (own === 'unread' || parent === 'unread') return 'unread';
    if (own === undefined) return parent;
    if (parent === undefined) return own;
    return [...new Set([...parent, ...own])].sort();
  };

  /**
   * What is done to an instance after it is made: `defaults` assignments to
   * its base (P239), and the functions registered to run before each of its
   * requests (P244), which are kept beside the ones it was made with.
   */
  const withDefaults = (instance: ClientInstance, holder: TsNode | ClientFactory | undefined): ClientInstance => {
    if (holder === undefined) return instance;
    const registered = registeredOn(holder, instance.factory);
    const readings = registered.length === 0 ? instance.readings : [...(instance.readings ?? []), ...registered];
    // What an interceptor registered on it does to its headers (P265), and what
    // is written to its default headers and to its module's, whose defaults an
    // instance is made with (P276); a write to a client nothing here places may
    // be to this one, and is not read.
    const defaultsAt = instance.factory.defaults === undefined ? [] : [...(headerDefaults.get(holder) ?? []), ...(holder === instance.factory ? [] : (headerDefaults.get(instance.factory) ?? []))];
    const hookHeaders = withHeaders(
      joinHookHeaders([
        instance.hookHeaders ?? NO_HOOK_HEADERS,
        registeredHeaders(holder, instance.factory),
        ...defaultsAt,
        headerDefaultsUnplaced && instance.factory.defaults !== undefined ? { keys: [], unread: true } : NO_HOOK_HEADERS,
      ]),
    );
    const kept = {
      ...(readings === undefined ? {} : { readings }),
      ...(instance.headers === undefined ? {} : { headers: instance.headers }),
      ...hookHeaders,
    };
    const based = instance.factory.defaults === undefined ? [] : defaultsOf(holder);
    if (based.length === 0) return { ...instance, ...kept };
    const read = based.map((value) => ({ value, base: readBase(value, undefined) }));
    const unread = read.find((each) => each.base === 'unread');
    if (unread !== undefined) {
      return { factory: instance.factory, ...kept, unread: { at: unread.value, why: `${instance.factory.defaults}.${instance.factory.baseKey} is assigned a value that could not be read` } };
    }
    const bases = [...new Set(read.map((each) => (each.base as ApiUrl).url))];
    if (bases.length > 1) {
      return {
        factory: instance.factory,
        ...kept,
        unread: { at: based[1] as TsNode, why: `${instance.factory.defaults}.${instance.factory.baseKey} is assigned ${bases.length} different values, and which one a request goes out under depends on what ran last` },
      };
    }
    return { factory: instance.factory, ...kept, base: read[0]?.base as ApiUrl };
  };

  /**
   * What the functions among the options an instance is made with do to the
   * address (P244): `onRequest`, `hooks.beforeRequest`. `written` says whether
   * the options name any, which decides what an instance made from an instance
   * keeps of its parent's.
   */
  const hooksIn = (
    factory: ClientFactory,
    call: CallExpression,
    bindings: Bindings | undefined,
    at = 0,
    who?: string,
  ): { readings: RewriteReading[]; written: boolean; headers: HookHeaders } => {
    const path = factory.rewrites?.optionAt;
    const config = call.getArguments()[at];
    const none = { readings: [], written: false, headers: NO_HOOK_HEADERS };
    if (path === undefined || config === undefined || factory.rewrites === undefined) return none;
    const { handed } = factory.rewrites;
    let object = objectOf(config, bindings, 0);
    let found: Found = { kind: 'absent' };
    for (const [index, key] of path.entries()) {
      if (object === undefined) return none;
      found = keyIn(object, key, bindings, 0);
      if (found.kind !== 'value') return none;
      if (index < path.length - 1) object = objectOf(found.node, bindings, 0);
    }
    if (found.kind !== 'value') return none;
    const fns = functionsOf(found.node);
    const readings = fns.flatMap((fn) => rewritesOf(fn, factory, (node) => readBase(node, bindings), who));
    // A hook written as code is one whose headers are not read either (P265).
    const headers = fns.length === 0 ? { keys: [], unread: true } : joinHookHeaders(fns.map((fn) => headersAHookAdds(fn, handed, [PLATFORM_HEADERS])));
    return { readings, written: true, headers };
  };

  /** What an instance made from an instance keeps of its parent's hooks' headers, beside its own (P265). */
  const inheritHeaders = (factory: ClientFactory, own: { headers: HookHeaders; written: boolean }, parent: ClientInstance | undefined): HookHeaders => {
    const inherited = parent?.hookHeaders ?? NO_HOOK_HEADERS;
    switch (factory.rewrites?.inherited ?? 'none') {
      case 'merged':
        return joinHookHeaders([inherited, own.headers]);
      case 'replaced':
        return own.written ? own.headers : inherited;
      case 'none':
        return own.headers;
    }
  };

  /** The readings an instance made from an instance keeps of its parent's, beside its own. */
  const inherit = (factory: ClientFactory, own: { readings: RewriteReading[]; written: boolean }, parent: ClientInstance | undefined): readonly RewriteReading[] => {
    const inherited = parent?.readings ?? [];
    switch (factory.rewrites?.inherited ?? 'none') {
      case 'merged':
        return [...inherited, ...own.readings];
      case 'replaced':
        return own.written ? own.readings : inherited;
      case 'none':
        return own.readings;
    }
  };

  /**
   * The readings of every function an instance runs before a request, put
   * together: one rewrite where they agree, a row where any could not be read
   * or two disagree (which runs last is not read).
   */
  const finished = (instance: ClientInstance | undefined): ClientInstance | undefined => {
    const readings = instance?.readings;
    if (instance === undefined || readings === undefined || readings.length === 0) return instance;
    const unread = readings.find((reading) => reading.kind === 'unread');
    if (unread !== undefined && unread.kind === 'unread') return { ...instance, rewriteUnread: { at: unread.at, why: unread.why } };
    const rewrites = readings.flatMap((reading) => (reading.kind === 'rewrite' ? [reading.rewrite] : []));
    const distinct = [...new Map(rewrites.map((rewrite) => [rewriteKey(rewrite), rewrite])).values()];
    // Rewrites each made under a test of the address are one the address chooses among (P285).
    const branched = distinct.length > 1 && distinct.every((rewrite) => rewrite.test !== undefined) ? branchedRewrite(distinct) : undefined;
    if (branched !== undefined) return { ...instance, rewrite: branched };
    if (distinct.length > 1) {
      return {
        ...instance,
        rewriteUnread: {
          at: distinct[1]?.at as TsNode,
          why: `${distinct.length} functions ${instance.factory.client.name} runs before every request rewrite the address differently, and which one runs last is not read`,
        },
      };
    }
    const [rewrite] = distinct;
    return rewrite === undefined ? instance : { ...instance, rewrite };
  };

  /** The instance an expression is, followed through names, functions and parents. */
  const instanceOf = (node: TsNode, bindings: Bindings | undefined, depth: number): ClientInstance | undefined => {
    if (depth > DEPTH) return undefined;
    const target = unwrap(node);

    const module = factoryOfModule(target);
    if (module !== undefined) return withDefaults({ factory: module }, module);

    if (Node.isIdentifier(target) || Node.isPropertyAccessExpression(target)) {
      const declaration = declarationOf(target);
      if (declaration === undefined) return undefined;
      if (bindings === undefined && byDeclaration.has(declaration)) return byDeclaration.get(declaration) ?? undefined;
      // Settled before it is read, so a name reached twice on the way is not read twice.
      if (bindings === undefined) byDeclaration.set(declaration, null);
      const value = valueOfDeclaration(declaration);
      const found = value === undefined ? undefined : instanceOf(value, bindings, depth + 1);
      if (bindings === undefined) byDeclaration.set(declaration, found ?? null);
      return found;
    }

    if (!Node.isCallExpression(target)) return undefined;
    const callee = unwrap(target.getExpression());

    // A factory: `axios.create(options)` on the module, or `api.extend(options)`
    // on an instance, which keeps the base it does not write again.
    if (Node.isPropertyAccessExpression(callee)) {
      const receiver = callee.getExpression();
      const fromModule = factoryOfModule(receiver);
      const parent = fromModule === undefined ? instanceOf(receiver, bindings, depth + 1) : undefined;
      const factory = fromModule ?? parent?.factory;
      if (factory === undefined || !factory.methods.includes(callee.getName())) return undefined;
      const own = baseIn(factory, target, bindings);
      const hooks = hooksIn(factory, target, bindings);
      const readings = inherit(factory, hooks, parent);
      const headers = mergedHeaders(headersIn(target, bindings), parent?.headers);
      const made: ClientInstance = {
        ...(own.written
          ? { factory, ...(own.base === undefined ? {} : { base: own.base }), ...(own.unread === undefined ? {} : { unread: own.unread }) }
          : { factory, ...(parent?.base === undefined ? {} : { base: parent.base }), ...(parent?.unread === undefined ? {} : { unread: parent.unread }) }),
        ...(readings.length === 0 ? {} : { readings }),
        ...(headers === undefined ? {} : { headers }),
        ...withHeaders(inheritHeaders(factory, hooks, parent)),
      };
      return withDefaults(made, holderAt(target));
    }

    // A function of the repository's own that makes one, read with what this
    // call hands it: `createApi(import.meta.env.VITE_API)`.
    if (Node.isIdentifier(callee)) {
      const fn = functionOf(declarationOf(callee));
      const returned = fn === undefined ? undefined : returnedBy(fn);
      if (fn === undefined || returned === undefined) return undefined;
      const made = instanceOf(returned, bindingsAt(target, fn, bindings), depth + 1);
      return made === undefined ? undefined : withDefaults(made, holderAt(target));
    }
    return undefined;
  };

  /**
   * What runs before one request, where the call writes a hook of its own
   * among its options (P250): `useFetch(url, { onRequest })`, `$fetch(url, {
   * onRequest })`, `ky.get(url, { hooks: { beforeRequest } })`. Composed with
   * the instance's as an instance made from it would be - ofetch's call
   * options replace the instance's hook, ky's run after them - and nothing
   * where the call writes none, which leaves the instance's as they are.
   */
  const atCall = (call: CallExpression, factory: ClientFactory, optionsAt: number, instance: ClientInstance | undefined): ClientInstance | undefined => {
    const own = hooksIn(factory, call, undefined, optionsAt, 'a hook this call runs before its request');
    if (!own.written) return undefined;
    const readings = inherit(factory, own, instance);
    const { rewrite: _rewrite, rewriteUnread: _unread, readings: _readings, hookHeaders: _headers, ...made } = instance ?? { factory };
    return finished({ ...made, ...(readings.length === 0 ? {} : { readings }), ...withHeaders(inheritHeaders(factory, own, instance)) });
  };

  return {
    /** The instance an expression is, when it is one this reader can follow to where it is made. */
    of: (node: TsNode): ClientInstance | undefined => finished(instanceOf(node, undefined, 0)),
    atCall,
  };
};

export type ClientInstances = ReturnType<typeof clientInstances>;
