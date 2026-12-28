import { Controller, Delete, Param, Post } from '@nestjs/common';

import { NoticesService } from './notices.service';
import { OrdersEvents } from './orders.events';
import { WarehouseService } from './warehouse.service';

@Controller('orders')
export class OrdersController {
  constructor(
    private readonly events: OrdersEvents,
    private readonly notices: NoticesService,
    private readonly warehouse: WarehouseService,
  ) {}

  @Post()
  async place(): Promise<void> {
    await this.events.placed({ orderId: 1, total: 20 });
    await this.warehouse.packed({ orderId: 1 });
    await this.notices.tell('An order was placed.');
  }

  @Delete(':id')
  async cancel(@Param('id') id: string): Promise<void> {
    await this.events.cancelled({ orderId: id, reason: 'asked' });
  }

  @Post(':id/return')
  async takeBack(@Param('id') id: string): Promise<void> {
    await this.events.returned({ orderId: Number(id) });
  }
}
