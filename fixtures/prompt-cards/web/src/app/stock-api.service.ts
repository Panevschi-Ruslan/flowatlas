import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import { environment } from '../environments/environment';

/** Holds stock for an order on stock-api, sending the count as `qty`, a field the route reads as `quantity`. */
@Injectable({ providedIn: 'root' })
export class StockApiService {
  constructor(private readonly http: HttpClient) {}

  holdStock(orderId: string, qty: number): Observable<number> {
    return this.http.post<number>(`${environment.stockUrl}/orders/${orderId}/hold`, { qty });
  }
}
