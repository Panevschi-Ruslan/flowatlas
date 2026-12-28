import { Injectable } from '@nestjs/common';
import axios from 'axios';

/** Where the orders are, with a token in its query. */
const ORDERS_WITH_TOKEN = process.env.ORDERS_TOKENED ?? 'http://orders.example.test/literal?token=secret-asked&page=1';

const client = axios.create({ baseURL: 'http://orders.example.test', headers: { 'x-api-key': 'secret-shared' } });

/** Requests that say who asks in the query or among the headers. All invented. */
@Injectable()
export class KeysService {
  /**
   * What is asked with a secret in the query.
   *
   * @why it was http://orders.example.test/items?api_key=secret-noted&page=2 before
   */
  async query(id: string): Promise<void> {
    await fetch('http://orders.example.test/literal?token=secret-query&page=1');
    await fetch(`http://orders.example.test/items/${id}?api_key=secret-template&sort=price`);
    await fetch('http://orders.example.test/items/' + id + '?sig=' + 'secret-joined' + '&page=3');
    await fetch(ORDERS_WITH_TOKEN);
    await fetch(this.pick('http://orders.example.test/literal?key=secret-picked&page=4', id));
  }

  /** What is asked with a secret among the headers. */
  async headers(id: string): Promise<void> {
    await client.post('/client', { name: id });
    await fetch(this.pick('/literal', id), { headers: { 'x-api-key': 'secret-header', accept: 'text/csv' } });
    await fetch(this.pick('/literal', id), { headers: { Authorization: 'Bearer secret-bearer' } });
    const headers = new Headers();
    headers.set('Authorization', 'Basic secret-basic');
    await fetch(this.pick('/literal', id), { headers });
  }

  /** A sign-in to a broker, by which mechanism, and where one of a short name is. */
  settings(config: { get(key: string, otherwise: string): string }): string[] {
    return [config.get('BROKER_SASL', 'secret-sasl'), config.get('BROKER_SASL_MECHANISM', 'plain'), config.get('SAS_URL', 'http://orders.example.test')];
  }

  private pick(...all: string[]): string {
    return all[Math.floor(Math.random() * all.length)] ?? '';
  }
}
