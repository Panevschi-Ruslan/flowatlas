import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/**
 * Requests to two services - two routes of orders, one of shipping - and one
 * to an address no service of the project serves.
 */
@Injectable()
export class FulfilmentClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async place(item: string): Promise<string> {
    const answer = await firstValueFrom(this.http.post<string>(`${this.config.get('ORDERS_URL')}/orders`, { item }));
    return answer.data;
  }

  async order(id: string): Promise<string> {
    const answer = await firstValueFrom(this.http.get<string>(`${this.config.get('ORDERS_URL')}/orders/${id}`));
    return answer.data;
  }

  async slots(): Promise<string[]> {
    const answer = await firstValueFrom(this.http.get<string[]>(`${this.config.get('SHIPPING_URL')}/slots`));
    return answer.data;
  }

  async notifyCourier(id: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('COURIER_URL')}/messages`, { id }));
  }
}
