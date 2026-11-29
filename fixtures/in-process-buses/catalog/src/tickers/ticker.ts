import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from 'eventemitter2';

/** An emitter the class makes and hands out: whoever holds it may listen, so whether it is shared is not read. */
@Injectable()
export class Ticker {
  private readonly bus = new EventEmitter2();

  get events(): EventEmitter2 {
    return this.bus;
  }

  tick(count: number): void {
    this.bus.emit('tick', count);
  }
}
