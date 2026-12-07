import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';

interface OrderEvent {
  orderId: string;
}

/**
 * Handlers of a service whose transport subscribes by pattern: each name is a
 * glob, joined to every channel of the transport it selects, whichever client
 * published there - `orders` publishes on a plain client of the same server.
 */
@Controller()
export class NotifyController {
  @EventPattern('orders:*')
  onOrder(@Payload() event: OrderEvent): void {
    void event.orderId;
  }

  @EventPattern('parcel:?hipped')
  onParcel(@Payload() event: OrderEvent): void {
    void event.orderId;
  }
}
