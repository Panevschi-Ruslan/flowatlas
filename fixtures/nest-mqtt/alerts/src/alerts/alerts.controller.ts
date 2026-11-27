import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';

interface OrderReading {
  orderId: string;
}

/** Handlers of the MQTT microservice in `main.ts`, so topic filters with MQTT wildcards. */
@Controller()
export class AlertsController {
  // One level between: orders/eu/created, orders/us/created.
  @EventPattern('orders/+/created')
  onCreated(@Payload() reading: OrderReading): void {
    void reading.orderId;
  }

  // Every topic under orders/, and orders itself.
  @EventPattern('orders/#')
  onAnyOrder(@Payload() reading: OrderReading): void {
    void reading.orderId;
  }

  // The same filter, shared: the members of `workers` take turns.
  @EventPattern('$share/workers/orders/#')
  onShared(@Payload() reading: OrderReading): void {
    void reading.orderId;
  }

  // Every topic but the ones whose first level starts with `$`.
  @EventPattern('#')
  onEverything(@Payload() reading: OrderReading): void {
    void reading.orderId;
  }
}
