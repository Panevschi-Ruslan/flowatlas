import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import axios from 'axios';
import ky from 'ky';
import { ofetch } from 'ofetch';

import { orderAddress, ORDERS, ORDERS_BASE, PASSWORD, servers, settings, type Target } from './addresses';

const api = axios.create({ baseURL: 'http://user-axios:secret-axios@orders.example.test' });
const kyApi = ky.create({ prefixUrl: 'http://user-ky:secret-ky@orders.example.test' });
const ofetchApi = ofetch.create({ baseURL: 'http://user-ofetch:secret-ofetch@orders.example.test' });

@Injectable()
export class RequestsService {
  constructor(private readonly http: HttpService) {}

  /** Addresses written where the request is made, or in a constant beside it. */
  async plain(id: string): Promise<void> {
    await fetch('http://user-literal:secret-literal@orders.example.test/literal');
    await fetch(`${ORDERS}/constant`);
    await fetch(`http://user-host:secret-host@${process.env.ORDERS_HOST}/items/${id}`);
    await fetch(`http://user-hole:${PASSWORD}@orders.example.test/items/${id}`);
    await fetch(`http://user-env:${process.env.ORDERS_PASSWORD}@orders.example.test/items/${id}`);
    await fetch(`${ORDERS_BASE}/defaulted`);
    await fetch(process.env.ORDERS_WHOLE ?? 'http://user-whole:secret-whole@orders.example.test/defaulted');
    await fetch(new URL('/built', 'http://user-built:secret-built@orders.example.test'));
    await fetch(new URL('http://user-newurl:secret-newurl@orders.example.test/built'));
    await fetch('http://user-plus:secret-plus@orders.example.test/items/' + id);
    await fetch(orderAddress('literal'));
  }

  /** The base address a client is made with. */
  async clients(target: Target | string): Promise<void> {
    await api.post('/client', { name: 'pen' });
    await kyApi.post('client', { json: { name: 'pen' } });
    await ofetchApi('/client', { method: 'POST', body: { name: 'pen' } });
    this.http.put('/module', { name: String(target) }).subscribe();
    this.http.put('http://user-service:secret-service@orders.example.test/module', target as Target).subscribe();
  }

  /** Addresses an at sign, a slash or a missing scheme makes hard to split. */
  async odd(id: string): Promise<void> {
    await fetch('http://orders.example.test/users/a@b.example');
    await fetch('http://user-slash:secret-sl/ash@orders.example.test/literal');
    await fetch('//user-scheme:secret-scheme@orders.example.test/literal');
    await fetch('http://user-encoded:secret%40encoded@orders.example.test/literal');
    await fetch('http://user-six:secret-six@[::1]:3000/literal');
    await fetch(['http://user-list:secret-list@orders.example.test', id].join('/'));
    await fetch(this.pick('http://user-row:secret-row@orders.example.test/literal', id));
    await axios.request({ url: 'http://user-config-url:secret-config-url@orders.example.test/literal', method: id as 'GET' });
    await fetch('http://user-wrapped:' +
      'secret-wrapped@orders.example.test/literal', { headers: { with: [...settings(new Map() as never), ...servers(new Map() as never)].join() } });
  }

  private pick(...all: string[]): string {
    return all[Math.floor(Math.random() * all.length)] ?? '';
  }
}
