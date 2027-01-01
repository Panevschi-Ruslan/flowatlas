/**
 * One call that publishes, drawn from the function it is in, or from each that
 * calls that where it is handed what decides the channel (P440).
 */
import type { Known } from './brokers.js';
import { leftOut, notMet, notSaid, type Asking, type BrokerReading, type Read } from './broker-reading.js';
import type { Name } from './channel-names.js';
import { NAME_HINT, type Channels } from './channels.js';
import type { MessageTypes } from './message-types.js';
import { written } from './requests.js';
import type { Located, Place, Thing } from './settings.js';
import type { Position } from './syntax/index.js';

/** What a call publishes, read at one place. */
export interface Publishing extends Read {
  /** None where what it is called on is no thing of a library that publishes by this method. */
  readonly known: Known | undefined;
  readonly thing?: Thing;
  readonly name: Name;
  readonly exchange?: string | null;
  readonly message?: Located | undefined;
}

export class Publishers {
  constructor(
    private readonly reading: BrokerReading,
    private readonly channels: Channels,
    private readonly types: MessageTypes,
  ) {}

  /** Draws it; `false` where it is no publish of the library that asks. */
  draw({ call, method, place, info }: Asking, read: (place: Place) => Publishing): boolean {
    const text = `${written(call.callee)}(…)`;
    const { all: said, left, over, partly, unmet, split } = this.reading.each(info, place, read, ({ name, exchange, known }) => [name, exchange, known?.client]);
    const [own] = said;
    // A caller hands over what publishes, and none of them says all of the rest.
    const handed = own?.value.known === undefined ? partly?.find(({ value }) => value.known !== undefined)?.value : undefined;
    const isElsewhere = handed?.name.is === 'known' && own?.value.name.is !== 'known';
    const all = handed === undefined ? said : [{ value: { ...handed, ...(isElsewhere ? { name: { is: 'unread' as const, why: 'its callers do not say all of it in a form that is read' } } : {}) }, place, isCertain: false }];
    const [first] = all;
    if (first?.value.known === undefined) return false;
    this.channels.options.builder.messageCalls.read(place.file, call.line, call.column);
    // Where only what it is called on is handed over, and the name is written here, it is the function's own.
    const isNamedHere = first.by !== undefined && read(place).name.is === 'known' && all.every(({ value: { exchange, known } }) => exchange === first.value.exchange && known?.client === first.value.known?.client);
    for (const { value, by } of isNamedHere ? [first] : all) {
      const { known, name, thing, exchange, message } = value;
      if (known === undefined) continue;
      const isOwn = isNamedHere || by === undefined;
      const from = isOwn ? info : by.place.info;
      const site = isOwn ? { at: call, text, file: place.file } : { at: by.call, text: `${written(by.call.callee)}(…)`, file: by.place.file };
      if (from === undefined) {
        this.#noFunction(site.file, site.at, site.text, name);
        continue;
      }
      const payload = this.types.sent(message, thing, call);
      this.channels.publish({ from, at: site.at, text: site.text, method, known, name, ...(exchange === undefined ? {} : { exchange }), payload, isHeuristic: !isOwn });
    }
    if (left > 0 && !isNamedHere) this.#partly(place.file, call, text, left);
    if (unmet !== undefined && !isNamedHere) this.channels.row('channel-dynamic', place.file, call, text, notMet(unmet, text, 'publish to another channel'), NAME_HINT);
    if (split !== undefined && !isNamedHere) this.channels.row('channel-dynamic', place.file, call, text, notSaid(split, text), NAME_HINT);
    if (over > 0 && !isNamedHere) this.channels.row('channel-dynamic', place.file, call, text, `What ${text} publishes is said by those that call its function, and ${leftOut(over, 'that')}: what they publish is joined to nothing.`, NAME_HINT);
    return true;
  }

  #noFunction(file: string, at: Position, text: string, name: Name): void {
    this.channels.row('channel-dynamic', file, at, text, `${text} publishes as the module is imported, by no function, so what it sends${name.is === 'known' ? ` to ${name.name}` : ''} has nothing to be drawn from.`, 'Move it into a function, so that there is something to draw it from.');
  }

  #partly(file: string, at: Position, text: string, left: number): void {
    const [does, it, sends] = left === 1 ? ['One call', 'does', 'it publishes'] : [`${left} calls`, 'do', 'they publish'];
    this.channels.row('channel-dynamic', file, at, text, `${does} of the function ${text} is in ${it} not say the channel in a form that is read, so what ${sends} is joined to nothing.`, NAME_HINT);
  }
}
