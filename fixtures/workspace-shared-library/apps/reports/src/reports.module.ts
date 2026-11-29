import { Controller, Get, Module } from '@nestjs/common';
import { CatalogModule, CatalogService } from '@store/catalog';

@Controller('reports')
export class ReportsController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('levels')
  levels(): number {
    return this.catalog.find('all');
  }
}

@Module({
  imports: [CatalogModule.register({ role: 'storefront' })],
  controllers: [ReportsController],
})
export class ReportsModule {}
