import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';

import { READINGS, type OrderReading } from './readings';

@Injectable()
export class ReadingsService {
  constructor(@Inject(READINGS) private readonly client: ClientProxy) {}

  // `orders/+/created`, `orders/#` and `#` hear both.
  createdInEurope(reading: OrderReading): void {
    this.client.emit('orders/eu/created', reading);
  }

  createdInAmerica(reading: OrderReading): void {
    this.client.emit('orders/us/created', reading);
  }
}
