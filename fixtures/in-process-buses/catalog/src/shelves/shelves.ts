import { Injectable } from '@nestjs/common';
import { Shelf } from './shelf';

// Two instances, each its own emitter: told apart by the const holding each.
const front = new Shelf();
const back = new Shelf();

export function frontRestocked(count: number): void {
  void count;
}

export function backRestocked(count: number): void {
  void count;
}

front.listen('restocked', frontRestocked);
back.onRestocked(backRestocked);

@Injectable()
export class Shelves {
  // A third, told apart by the field holding it.
  private readonly spare = new Shelf();

  start(): void {
    this.spare.listen('restocked', (count) => this.spareRestocked(count));
  }

  spareRestocked(count: number): void {
    void count;
  }

  // Reaches the front shelf's listeners alone.
  fillFront(count: number): void {
    front.post('restocked', count);
  }

  // Written in the class, called here on `back` alone: on the back shelf (R211).
  fillBack(count: number): void {
    back.restock(count);
  }

  // A shelf handed in: not told apart, so on every shelf.
  watch(shelf: Shelf): void {
    shelf.listen('restocked', (count) => this.watched(count));
  }

  watched(count: number): void {
    void count;
  }
}
