import { EventEmitter2 } from 'eventemitter2';

type Listener = (count: number) => void;

/**
 * A class with an emitter of its own, listened to and fed through its
 * methods: each instance's emitter is its own, so which one a call goes
 * through is the instance it is called on (R209).
 */
export class Shelf {
  private readonly bus = new EventEmitter2();

  constructor() {
    // The class's own listener: on every instance's emitter.
    this.bus.on('restocked', (count: number) => this.count(count));
  }

  listen(name: string, listener: Listener): void {
    this.bus.on(name, listener);
  }

  onRestocked(listener: Listener): void {
    this.bus.on('restocked', listener);
  }

  post(name: string, count: number): void {
    this.bus.emit(name, count);
  }

  // The class's own publish, made only where `back.restock` calls it: on the back shelf's emitter (R211).
  restock(count: number): void {
    this.bus.emit('restocked', count);
  }

  count(count: number): void {
    void count;
  }
}
