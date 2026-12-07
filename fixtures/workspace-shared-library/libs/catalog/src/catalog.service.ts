import { Injectable } from '@nestjs/common';

/** What every application asks the catalog: how many of an item are left. */
@Injectable()
export class CatalogService {
  private readonly levels = new Map<string, number>();

  find(sku: string): number {
    return this.levels.get(sku) ?? 0;
  }

  restock(sku: string, count: number): void {
    this.levels.set(sku, this.find(sku) + count);
  }
}
