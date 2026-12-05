import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/** The gateway's client of stock, through `STOCK_URL`. */
@Injectable()
export class GatewayStockClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async createItem(body: { name: string; quantity: number }): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/items`, { name: body.name, qty: body.quantity }));
  }

  async createBin(label: string, zone: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/bins`, { label, zone }));
  }
}
