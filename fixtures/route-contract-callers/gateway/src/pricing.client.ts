import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/** The gateway's client of pricing, through `PRICING_URL`: it sends the fields pricing reads. */
@Injectable()
export class GatewayPricingClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async createItem(name: string, quantity: number): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('PRICING_URL')}/items`, { name, quantity }));
  }
}
