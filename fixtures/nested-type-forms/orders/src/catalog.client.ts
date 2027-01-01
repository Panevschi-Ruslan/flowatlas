import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import type {
  PriceBox,
  PriceIndex,
  PriceMap,
  PricePair,
  PriceRow,
  PriceSides,
  PriceTable,
  StockBox,
  StockIndex,
  StockMap,
  StockPair,
  StockRow,
  StockSides,
  StockTable,
} from './shapes.js';

@Injectable()
export class PricesClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async pairs(): Promise<PricePair> {
    const { data } = await firstValueFrom(this.http.get<PricePair>(`${this.config.get('CATALOG_URL')}/prices/pairs`));
    return data;
  }

  async rows(): Promise<PriceRow> {
    const { data } = await firstValueFrom(this.http.get<PriceRow>(`${this.config.get('CATALOG_URL')}/prices/rows`));
    return data;
  }

  async boxes(): Promise<PriceBox> {
    const { data } = await firstValueFrom(this.http.get<PriceBox>(`${this.config.get('CATALOG_URL')}/prices/boxes`));
    return data;
  }

  async maps(body: PriceMap): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/prices/maps`, body));
  }

  async tables(body: PriceTable): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/prices/tables`, body));
  }

  async sides(body: PriceSides): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/prices/sides`, body));
  }

  async indexes(body: PriceIndex): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/prices/indexes`, body));
  }
}

@Injectable()
export class StocksClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async pairs(): Promise<StockPair> {
    const { data } = await firstValueFrom(this.http.get<StockPair>(`${this.config.get('CATALOG_URL')}/stocks/pairs`));
    return data;
  }

  async rows(): Promise<StockRow> {
    const { data } = await firstValueFrom(this.http.get<StockRow>(`${this.config.get('CATALOG_URL')}/stocks/rows`));
    return data;
  }

  async boxes(): Promise<StockBox> {
    const { data } = await firstValueFrom(this.http.get<StockBox>(`${this.config.get('CATALOG_URL')}/stocks/boxes`));
    return data;
  }

  async maps(body: StockMap): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/stocks/maps`, body));
  }

  async tables(body: StockTable): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/stocks/tables`, body));
  }

  async sides(body: StockSides): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/stocks/sides`, body));
  }

  async indexes(body: StockIndex): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/stocks/indexes`, body));
  }
}
