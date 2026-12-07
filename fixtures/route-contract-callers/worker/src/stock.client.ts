import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/** The worker's client of stock: it names the bin's zone `area`. */
@Injectable()
export class WorkerStockClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async createBin(label: string, area: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.config.get('STOCK_URL')}/bins`, { label, area }));
  }
}
