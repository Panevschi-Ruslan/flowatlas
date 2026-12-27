import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import type { Observable } from 'rxjs';

const BASE = 'http://user-ng-constant:secret-ng-constant@orders.example.test';

@Injectable({ providedIn: 'root' })
export class ItemsService {
  constructor(private readonly http: HttpClient) {}

  remove(): Observable<string[]> {
    return this.http.delete<string[]>('/console');
  }

  literal(): Observable<string[]> {
    return this.http.get<string[]>('http://user-ng-literal:secret-ng-literal@orders.example.test/literal');
  }

  constant(): Observable<string[]> {
    return this.http.get<string[]>(`${BASE}/constant`);
  }

  slash(): Observable<string[]> {
    return this.http.get<string[]>('http://user-ng-slash:secret-ng-sl/ash@orders.example.test/literal');
  }

  live(): EventSource {
    return new EventSource('http://user-ng-sse:secret-ng-sse@orders.example.test/live');
  }
}
