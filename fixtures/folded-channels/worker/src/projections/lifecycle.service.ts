import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { EventBus } from '../bus/event-bus.service';

interface LifecycleEvent {
  readonly orderId: string;
}

/**
 * The other end of the three channels, in a repository that has never seen the
 * union they were derived from.
 *
 * Each subscription names one channel, the order's id not read, spelled as
 * the publish spells it. They join the publishes in `api` because the reader
 * worked out what that template reaches — without the fold, all three would
 * hang off `order:${…}:${…}` and this service would look like
 * it listens to something nobody sends.
 */
@Injectable()
export class LifecycleProjections implements OnModuleInit {
  /** Whose channels these are: worked out when the service runs, so the name has a part not read, spelled as the publish's (R183). */
  private scope!: string;

  constructor(private readonly bus: EventBus) {}

  onModuleInit(): void {
    this.bus.pSubscribe(`order:${this.scope}:opened`, (event: LifecycleEvent) => this.onOpened(event));
    this.bus.pSubscribe(`order:${this.scope}:on-hold`, (event: LifecycleEvent) => this.onHeld(event));
    this.bus.pSubscribe(`order:${this.scope}:closed`, (event: LifecycleEvent) => this.onClosed(event));
  }

  onOpened(event: LifecycleEvent): void {
    void event.orderId;
  }

  onHeld(event: LifecycleEvent): void {
    void event.orderId;
  }

  onClosed(event: LifecycleEvent): void {
    void event.orderId;
  }
}
