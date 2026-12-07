import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/** Four ways the gateway records a count on stock: one of them names the count `count`. */
@Injectable()
export class GatewayCountsClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async recount(sku: string, counted: number): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/counts`, { sku, counted }));
  }

  async cycleCount(sku: string, counted: number): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/counts`, { sku, counted }));
  }

  async spotCount(sku: string, counted: number): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/counts`, { sku, counted }));
  }

  async auditCount(sku: string, count: number): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/counts`, { sku, count }));
  }
}
