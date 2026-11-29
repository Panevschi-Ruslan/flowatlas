import type { DescriptionCondition } from './conditions.js';
import type { NameLocator } from './locator.js';
import type { FlowatlasConfig } from '../config.js';
import type { PackageJson } from './manifest.js';
import type { DeployedEntryKind } from '../ids.js';

/** What the transport calls the thing a message is addressed to. */
export type ChannelKind = 'topic' | 'queue' | 'exchange' | 'channel';

/**
 * One part of an address written in several.
 *
 * Most transports address a message with one name. Some address it with
 * several that only together say where it goes - a bus, a source within it and
 * a kind of event from that source - and a channel named by one of them alone
 * would join publishers that never meet. So an address is a list of parts,
 * joined with `/` into the channel's name, and each part is either a word the
 * description states or a place in the call where the code writes it.
 */
export type AddressPart =
  /** A word every address of the pattern starts with, whatever the call says. */
  | { readonly literal: string }
  | {
      /** Where the part is written, tried in order, as for `channel`. */
      readonly at: readonly NameLocator[];
      /**
       * What the part is when the call writes nothing there.
       *
       * A library that fills in a value when it is left out has still been told
       * where to send the message, and the address it reaches is that value's.
       * Only for nothing written: a value that is written and cannot be read is
       * never replaced by this, because that would be a guess.
       */
      readonly absent?: string;
      /**
       * Longer spellings the name may be written inside, each a regular
       * expression whose first group is the name.
       *
       * The same thing is often addressed by a locator of its own - a URL, an
       * identifier carrying its owner and region - and both ends of a channel
       * have to arrive at one name however each of them spelled it. A value no
       * expression matches is the name as written.
       */
      readonly forms?: readonly string[];
      /**
       * The kind of deployed thing the part names, as a deployment spells it
       * (`queue`, `topic`, `table`...), where it names one: what a grant of
       * the function that runs the call bounds, where the part is not read (P272).
       */
      readonly names?: string;
      /**
       * An element of a list that writes nothing here is no element at all,
       * rather than an address nobody could read: a condition a transaction
       * checks names a table under a kind of entry that writes nothing (P55).
       */
      readonly unwrittenIsNone?: boolean;
    };

/** A call shape that publishes a message. */
export interface CallPattern {
  /** Method name on the receiver, e.g. `emit`; or the function's name, for a function. */
  method: string;
  /**
   * How the call is written: on a receiver, `bus.publish(…)`, which is the
   * default; or as a function of the project's own called by its name,
   * `publish(…)`, which has no receiver to name and is told apart by the name
   * it is declared with.
   */
  calledAs?: 'method' | 'function';
  /**
   * Shorthand for an address written as one plain argument: `channelArg: 0` says
   * exactly what `channel: [{ kind: 'argument', index: 0 }]` says, and `-1` says
   * that the address is not an argument at all and `channel` is where to look.
   *
   * Kept because it is how most patterns read and because a reader outside this
   * package reads it straight off a description; `channel` is what it expands to,
   * in one place, so the two cannot come to disagree.
   */
  channelArg: number;
  /**
   * Where the address is written, tried in order, first that yields a name wins.
   *
   * An index alone cannot reach the two shapes a large application actually
   * writes — the name as a property of an options object, and a receiver that
   * *is* the channel — and a description that cannot say where a name is has no
   * way to say it at all. Overrides `channelArg` when present.
   */
  channel?: readonly NameLocator[];
  /**
   * The address in parts, for a transport that names a message with more than
   * one word. Overrides `channel`, which is the one-part address written short.
   *
   * A locator that walks a list (`*`) makes one address per element, and every
   * part walking the same list is read at the same element.
   */
  address?: readonly AddressPart[];
  /**
   * Where the message itself is written, as an expression, tried in order.
   * Overrides `payloadArg`.
   *
   * For a call whose message is a property of its input rather than an argument
   * of its own, and one per element where the address walks a list. A message
   * sent as `JSON.stringify(value)` is read as the value, because that is what
   * the receiver parses back out.
   *
   * An empty list says the call sends no message its receivers are handed: a
   * write to a bucket, whose readers are handed the service's own notice of it
   * rather than what was written, has nothing to compare and nothing to report.
   */
  payload?: readonly NameLocator[];
  /**
   * Values of the call recorded on its publisher as they are written, by the
   * name a reader further on asks for them by: the `Key` of an object written,
   * which a notification on the bucket filters on (P52). Not part of the address.
   */
  recorded?: Readonly<Record<string, readonly NameLocator[]>>;
  /**
   * Why the call is a publish only by somebody it hands something to - a URL
   * signed for a browser to write with (P52). Recorded on the publisher, and
   * every edge out of it is a guess for that reason.
   */
  guessed?: string;
  /** Index of the argument holding the payload, when there is one. */
  payloadArg?: number;
  /**
   * Every argument after `payloadArg` is a value the listeners are handed
   * too, one parameter each (R203): a bus in one process hands its listener
   * all the values a publish writes, so the payload is the list of them,
   * compared position by position. Absent, the payload is the one argument.
   */
  payloadRest?: boolean;
  /**
   * Where the payload sits inside that argument, when the argument is a wrapper
   * around it. Empty - the default - is the whole of it.
   *
   * A transport is often handed a record that carries the message rather than
   * the message itself: a name, a set of options and the payload one property
   * in. Which of the two `payloadArg` points at differs per transport, and
   * until a description could say which, it said neither: one end of a channel
   * was compared as though the wrapper were the message, and the handler that
   * declares the message was told it required fields nobody sends. A row that
   * said too little became a row that said something false about somebody's
   * code, which is worse (R133).
   *
   * Properties, in order, from the argument inwards. A path that does not fit
   * the value leaves the payload unknown rather than falling back to the
   * wrapper, because the wrapper is the answer this exists to stop giving.
   */
  payloadPath?: readonly string[];
  /**
   * Index of the argument naming the group a channel belongs to, for transports
   * that address a channel in two parts.
   */
  exchangeArg?: number;
  /** Index of the argument naming one unit of work, for transports that have them. */
  nameArg?: number;
  /**
   * Where the unit of work is named when it is not one plain argument, tried
   * in order: a scheduler's `upsertJobScheduler(id, repeat, { name, data })`
   * names its job inside the template it repeats (P267). Asked before `nameArg`.
   */
  name?: readonly NameLocator[];
  /**
   * Decorator on the constructor parameter that names the channel, for
   * transports where the receiver is bound to one channel rather than the call
   * naming it. Set `channelArg` to -1 in that case.
   */
  channelFromParameterDecorator?: string;
  /** Restricts the pattern to receivers of one of these declared types. */
  receiverType?: string | string[];
  /**
   * Restricts the pattern to receivers whose type is declared in one of these
   * packages, which is the only reliable way to tell a publish from any other
   * method that happens to share its name.
   */
  receiverPackages?: string[];
  /**
   * For a function: the package it is imported from. The call is then the
   * function called by its name, or as a member of anything imported from the
   * package - `run(...)` and `orchestrator.run(...)` alike - which is how a
   * package of helpers is written. Matched on the import, so a package that is
   * not installed is matched as readily as one that is.
   */
  module?: string;
  /** Recorded on the producer node, e.g. `event`, `rpc`, `job`, `message`. */
  kind?: string;
  /**
   * What the call starts, for a call that is not a publish at all: its address
   * is the deployed name of an entry, and the call reaches that entry rather
   * than a channel of that name (P24).
   */
  starts?: StartedEntry;
  /**
   * A publish only where some deployment declares the channel it lands on: a
   * write to a table is a message to the readers of its stream, and to nobody
   * when the table has none, so the linker keeps it only on a declared channel
   * (`CHANNEL_DECLARED_META`; P51).
   */
  whereDeclared?: boolean;
  /**
   * The call sends many messages in one round trip (P89): `meta.batch` on the
   * producer, so a loop around nothing else is read as the chunking around a
   * batch rather than an N+1.
   */
  batch?: boolean;
  /**
   * The call sends to one recipient and has no batch form (P89): a chat
   * message, a mail. `meta.perItem` on the producer, so a loop of them is
   * per item on purpose: a note, not a likely N+1.
   */
  perItem?: boolean;
  /** Values the call must write for the pattern to apply (P121). */
  where?: readonly DescriptionCondition[];
  /** The rule a compiled pattern came from, `pattern:<id>`, recorded on what it draws (P121). */
  describedBy?: string;
}

/**
 * The entry a call starts by its deployed name, and what the call says about it.
 *
 * Starting a workflow or invoking a function has exactly one receiver, named
 * by the deployment, and the caller often waits for it. Read as a channel, it
 * would make every workflow a channel and every function a consumer of one, so
 * the producer records a reference to the entry instead and the linker joins it
 * by name like any other.
 */
export interface StartedEntry {
  readonly entry: DeployedEntryKind;
  /**
   * What the code says, to the name it is deployed under, where the two differ.
   * A key is what the address reads as, or the expression written there when
   * that cannot be read (`Process.LoanApproval`). Somebody stated the mapping
   * and nothing here can check it, so a join through it is `declared`.
   */
  readonly names?: Readonly<Record<string, string>>;
  /**
   * Where the call says whether it waits, and the kind each value written
   * there makes it; nothing written, or a value not listed, leaves `kind`.
   */
  readonly kindAt?: { readonly at: readonly NameLocator[]; readonly kinds: Readonly<Record<string, string>> };
  /**
   * The call hands a run that is waiting its result rather than starting one.
   * It names the run by a token and no workflow at all, so it is a leaf, and
   * nothing is joined.
   */
  readonly resumes?: boolean;
}

export interface BrokerAdapter {
  name: string;
  /**
   * Whether the repository uses the transport.
   *
   * `repoDir` is offered for a transport whose package may be declared by a
   * manifest below the repository's own - a repository of functions that keeps
   * a manifest per function - and offered rather than promised: a caller with
   * no directory to hand passes none, and the manifest answers alone.
   */
  detect(pkg: PackageJson, config?: FlowatlasConfig, repoDir?: string): boolean;
  producerPatterns: CallPattern[];
  /** Decorator names that mark a method as receiving from a channel. */
  consumerDecorators: string[];
  channelKind: ChannelKind;
}
