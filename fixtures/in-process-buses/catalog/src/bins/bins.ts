import { Bin } from './bin';

// Two instances, told apart by the const holding each.
const left = new Bin();
const right = new Bin();

// Only the left bin's events are heard by these.
left.watchAll();
left.setup();

export function fillRight(): void {
  right.post('filled', 3);
}

export function emptyLeft(): void {
  left.post('emptied', 0);
}

export class Rack {
  // Set once here, and again by Yard through another object: not told apart.
  slot = new Bin();

  load(count: number): void {
    this.slot.post('loaded', count);
  }
}

export class Yard {
  constructor(private readonly rack: Rack) {}

  swap(): void {
    this.rack.slot = new Bin();
  }
}

// A bin handed in, which tells no instance apart: `watchEmptied` stays the class's (R214).
export function watchEmpties(bin: Bin): void {
  bin.watchEmptied();
}
