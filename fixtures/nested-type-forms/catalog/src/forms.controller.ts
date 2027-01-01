import { Body, Controller, Get, Post } from '@nestjs/common';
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

/** Types the other end declares the same. */
@Controller('prices')
export class PricesController {
  @Get('pairs')
  pairs(): PricePair {
    return { pair: ['a', { amount: 1, currency: 'EUR' }], pairs: [] };
  }

  @Get('rows')
  rows(): PriceRow {
    return { row: [{ amount: 1, currency: 'EUR' }], last: [{ amount: 1, currency: 'EUR' }] };
  }

  @Get('boxes')
  boxes(): PriceBox {
    return { box: { held: [{ amount: 1, currency: 'EUR' }] } };
  }

  @Post('maps')
  maps(@Body() body: PriceMap): number {
    return Object.keys(body.byCode).length;
  }

  @Post('tables')
  tables(@Body() body: PriceTable): number {
    return Object.keys(body.table).length;
  }

  @Post('sides')
  sides(@Body() body: PriceSides): number {
    return body.sides.left.amount;
  }

  @Post('indexes')
  indexes(@Body() body: PriceIndex): number {
    return Object.keys(body).length;
  }
}

/** The same forms of a type the other end declares with another field. */
@Controller('stocks')
export class StocksController {
  @Get('pairs')
  pairs(): StockPair {
    return { pair: ['a', { units: 1, shelf: 'b' }], pairs: [] };
  }

  @Get('rows')
  rows(): StockRow {
    return { row: ['a'], last: [{ units: 1, shelf: 'b' }] };
  }

  @Get('boxes')
  boxes(): StockBox {
    return { box: { held: [{ units: 1, shelf: 'b' }] } };
  }

  @Post('maps')
  maps(@Body() body: StockMap): number {
    return Object.keys(body.byCode).length;
  }

  @Post('tables')
  tables(@Body() body: StockTable): number {
    return Object.keys(body.table).length;
  }

  @Post('sides')
  sides(@Body() body: StockSides): number {
    return body.sides.left.units;
  }

  @Post('indexes')
  indexes(@Body() body: StockIndex): number {
    return Object.keys(body).length;
  }
}
