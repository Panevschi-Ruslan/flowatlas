import type { Msg, NatsConnection } from 'nats';

/** A class a function returns, named by the function (R217): `makeLoader().onLoaded`. */
export function makeLoader(nc: NatsConnection) {
  return class {
    start(): void {
      nc.subscribe('stock.loaded', { callback: (err, msg) => this.onLoaded(msg) });
    }

    onLoaded(msg: Msg): void {
      void msg.subject;
    }
  };
}

/** A class a function held by a const returns, held in an array: `makeShift()[0].onShifted`. */
export const makeShift = (nc: NatsConnection) => [
  class {
    start(): void {
      nc.subscribe('stock.shifted', { callback: (err, msg) => this.onShifted(msg) });
    }

    onShifted(msg: Msg): void {
      void msg.data;
    }
  },
];

/** A function returning one of two classes: which one it hands back is not told apart, so each keeps its row. */
export function pickCrew(nc: NatsConnection, night: boolean) {
  if (night) {
    return class {
      start(): void {
        nc.subscribe('stock.crew.night', { callback: (err, msg) => void msg.data });
      }
    };
  }
  return class {
    start(): void {
      nc.subscribe('stock.crew.day', { callback: (err, msg) => void msg.data });
    }
  };
}
