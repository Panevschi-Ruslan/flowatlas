import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/** Every request of this client lands on shipping. */
@Injectable()
export class ShippingClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async list(): Promise<string[]> {
    const answer = await firstValueFrom(this.http.get<string[]>(`${this.config.get('SHIPPING_URL')}/slots`));
    return answer.data;
  }

  async findOne(id: string): Promise<string> {
    const answer = await firstValueFrom(this.http.get<string>(`${this.config.get('SHIPPING_URL')}/slots/${id}`));
    return answer.data;
  }

  async remove(id: string): Promise<string> {
    const answer = await firstValueFrom(this.http.delete<string>(`${this.config.get('SHIPPING_URL')}/slots/${id}`));
    return answer.data;
  }
}
