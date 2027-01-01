import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import type { PageBody, PageLine, PageSettings, Section } from './shapes.js';

@Injectable()
export class PagesClient {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async settings(): Promise<PageSettings> {
    const { data } = await firstValueFrom(this.http.get<PageSettings>(`${this.config.get('CATALOG_URL')}/pages/settings`));
    return data;
  }

  async body(page: PageBody): Promise<void> {
    await firstValueFrom(this.http.post<number>(`${this.config.get('CATALOG_URL')}/pages/body`, page));
  }

  async line(): Promise<PageLine> {
    const { data } = await firstValueFrom(this.http.get<PageLine>(`${this.config.get('CATALOG_URL')}/pages/line`));
    return data;
  }

  async sections(section: Section): Promise<Section> {
    const { data } = await firstValueFrom(this.http.post<Section>(`${this.config.get('CATALOG_URL')}/pages/sections`, section));
    return data;
  }
}
