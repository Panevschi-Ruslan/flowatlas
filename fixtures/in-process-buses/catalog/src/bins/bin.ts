import { EventEmitter2 } from 'eventemitter2';

/**
 * A class with an emitter of its own whose methods listen with nothing handed
 * in (R211): each is on the instances it is called on from outside, where
 * every caller tells its instance apart.
 */
export class Bin {
  private readonly bus = new EventEmitter2();

  // Hears every event of the instances `watchAll` is called on, and the class's own.
  watchAll(): void {
    this.bus.onAny((name: string) => this.trace(name));
  }

  // Reached through `setup` alone, on `this`: on the instances `setup` is called on.
  watchFilled(): void {
    this.bus.on('filled', (count: number) => this.filled(count));
  }

  setup(): void {
    this.watchFilled();
  }

  post(name: string, count: number): void {
    this.bus.emit(name, count);
  }

  // Called by nothing read here: the class's own, every instance's.
  fill(count: number): void {
    this.bus.emit('filled', count);
  }

  trace(name: string): void {
    void name;
  }

  filled(count: number): void {
    void count;
  }

  // Called from outside only on a parameter, which tells no instance apart: the
  // class's, every instance's, and its edge says why (R214).
  watchEmptied(): void {
    this.bus.on('emptied', (count: number) => this.emptied(count));
  }

  emptied(count: number): void {
    void count;
  }
}
