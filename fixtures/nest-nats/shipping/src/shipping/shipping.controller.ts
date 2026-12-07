import { Controller } from '@nestjs/common';
import { EventPattern, MessagePattern, Payload } from '@nestjs/microservices';

interface OrderEvent {
  orderId: string;
}

interface Quote {
  orderId: string;
  price: number;
}

/** Handlers of the NATS microservice in `main.ts`, so subjects with NATS wildcards. */
@Controller()
export class ShippingController {
  // One token after `orders.`: orders.created, orders.paid, orders.quote.
  @EventPattern('orders.*')
  onOrder(@Payload() event: OrderEvent): void {
    void event.orderId;
  }

  // One or more tokens after `orders.`: every subject the orders service publishes.
  @EventPattern('orders.>')
  onAnyOrder(@Payload() event: OrderEvent): void {
    void event.orderId;
  }

  @MessagePattern('orders.quote')
  quote(@Payload() request: OrderEvent): Quote {
    return { orderId: request.orderId, price: 10 };
  }
}
