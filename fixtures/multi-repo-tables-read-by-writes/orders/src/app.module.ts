import { Controller, Injectable, Module, Post } from '@nestjs/common';
import { Pool } from 'pg';

@Injectable()
export class OrdersService {
  private readonly pool = new Pool();

  create(total: number): Promise<unknown> {
    return this.pool.query('INSERT INTO orders (total) VALUES ($1)', [total]);
  }
}

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(): Promise<unknown> {
    return this.orders.create(10);
  }
}

@Module({ controllers: [OrdersController], providers: [OrdersService] })
export class AppModule {}
