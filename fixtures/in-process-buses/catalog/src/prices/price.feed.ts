import { Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from 'eventemitter2';
import { Consumes } from '@flowatlas/markers';

interface PriceChange {
  sku: string;
  amount: number;
}

/**
 * An emitter the class makes for itself and keeps: its events reach its own
 * listeners and no one else's, each instance its own. Patterns are on for it
 * alone, the service's bus leaving them off.
 */
@Injectable()
export class PriceFeed implements OnModuleInit {
  private readonly ticks = new EventEmitter2({ wildcard: true });

  onModuleInit(): void {
    this.ticks.on('price.*', (change: PriceChange) => this.anyPrice(change));
    this.ticks.onAny((name, value) => this.trace(String(name), value));
  }

  change(sku: string, amount: number): void {
    this.ticks.emit('price.changed', { sku, amount });
  }

  anyPrice(change: PriceChange): void {
    void change.amount;
  }

  trace(name: string, value: unknown): void {
    void name;
    void value;
  }

  // Annotated: lands on this class's own price.changed, not the service's.
  @Consumes('price.changed')
  audit(change: PriceChange): void {
    void change.sku;
  }
}
