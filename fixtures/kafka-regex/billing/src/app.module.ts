import { Module } from '@nestjs/common';

import { OrdersListener } from './orders.listener';
import { PaymentsListener } from './payments.listener';
import { ShippingListener } from './shipping.listener';
import { TenantListener } from './tenant.listener';

@Module({
  providers: [OrdersListener, PaymentsListener, ShippingListener, TenantListener],
})
export class AppModule {}
