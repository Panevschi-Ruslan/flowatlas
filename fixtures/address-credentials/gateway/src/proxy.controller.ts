import { Controller, Get, Param } from '@nestjs/common';

import { RequestsService } from './requests.service';
import { StoresService } from './stores.service';

@Controller('proxy')
export class ProxyController {
  constructor(
    private readonly requests: RequestsService,
    private readonly stores: StoresService,
  ) {}

  @Get('requests/:id')
  async all(@Param('id') id: string): Promise<unknown> {
    await this.requests.plain(id);
    await this.requests.clients(id);
    return this.requests.odd(id);
  }

  @Get('stores')
  data(): Promise<unknown> {
    return this.stores.read();
  }
}
