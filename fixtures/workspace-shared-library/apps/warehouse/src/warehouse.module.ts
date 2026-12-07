import { Module } from '@nestjs/common';
import { CatalogModule } from '@store/catalog';

@Module({
  imports: [CatalogModule.register({ role: 'warehouse' })],
})
export class WarehouseModule {}
