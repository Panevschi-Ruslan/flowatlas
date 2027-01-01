import {
  GraphBuilder,
  noAdapters,
  parseConfig,
  silentLogger,
  type ExtractContext,
  type GraphNode,
  type RepoGraph,
  type ServiceConfig,
} from '@flowatlas/core';
import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { extractAngular } from './extract-repo.js';

const CORE = `
export interface InjectableMetadata { providedIn?: string }
export declare function Injectable(metadata?: InjectableMetadata): ClassDecorator;
`;

const RXJS = `export declare class Observable<T> { subscribe(next?: (value: T) => void): void }`;

const HTTP = `
import type { Observable } from 'rxjs';
export declare class HttpClient {
  get<T>(url: string, options?: unknown): Observable<T>;
  post<T>(url: string, body: unknown, options?: unknown): Observable<T>;
  put<T>(url: string, body: unknown, options?: unknown): Observable<T>;
  patch<T>(url: string, body: unknown, options?: unknown): Observable<T>;
  delete<T>(url: string, options?: unknown): Observable<T>;
  request<T>(method: string, url: string, options?: unknown): Observable<T>;
}
`;

const ENVIRONMENT = `export const environment = { apiUrl: 'https://api.test', otherUrl: 'https://other.test' };`;

const PREAMBLE = `
import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import { environment } from './environment';

export interface OrderDto { id: string }
export interface CreateOrderDto { customerId: string }
`;

const extract = (
  body: string,
  service: Partial<ServiceConfig> = {},
  /** Whole classes, for the shapes that need more than one. */
  extra = '',
): RepoGraph => {
  const project = new Project({ useInMemoryFileSystem: true });
  project.createSourceFile('node_modules/@angular/core/index.d.ts', CORE);
  project.createSourceFile('node_modules/@angular/core/package.json', '{"name":"@angular/core"}');
  project.createSourceFile('node_modules/@angular/common/http/index.d.ts', HTTP);
  project.createSourceFile('node_modules/@angular/common/package.json', '{"name":"@angular/common"}');
  project.createSourceFile('node_modules/rxjs/index.d.ts', RXJS);
  project.createSourceFile('node_modules/rxjs/package.json', '{"name":"rxjs"}');
  project.createSourceFile('environment.ts', ENVIRONMENT);
  project.createSourceFile(
    'orders-api.service.ts',
    `${PREAMBLE}
@Injectable({ providedIn: 'root' })
export class OrdersApiService {
  private readonly base = environment.apiUrl;
  constructor(private readonly http: HttpClient) {}
${body}
}
${extra}
`,
  );

  const builder = new GraphBuilder({ repo: 'web', generatedAt: '2026-01-01T00:00:00.000Z' });
  const base: ExtractContext = {
    repo: 'web',
    repoDir: '/',
    service: { name: 'web', repo: '.', type: 'angular', ...service },
    config: parseConfig({}),
    pkg: {},
    project,
    checker: project.getTypeChecker(),
    builder,
    adapters: noAdapters,
    logger: silentLogger,
  };
  extractAngular(base);
  return builder.build();
};

const callsOf = (graph: RepoGraph): GraphNode[] =>
  graph.nodes.filter((node) => node.type === 'ui_api_call');

const only = (graph: RepoGraph): GraphNode => {
  const [call] = callsOf(graph);
  if (call === undefined) throw new Error('no request was recorded');
  return call;
};

const reasons = (graph: RepoGraph): string[] => graph.unresolved.map((row) => row.reason);

describe('requests the browser makes', () => {
  it('reads every verb the client offers', () => {
    const graph = extract(`
  a(): Observable<OrderDto> { return this.http.get<OrderDto>('/a'); }
  b(): Observable<OrderDto> { return this.http.post<OrderDto>('/b', {}); }
  c(): Observable<OrderDto> { return this.http.put<OrderDto>('/c', {}); }
  d(): Observable<OrderDto> { return this.http.patch<OrderDto>('/d', {}); }
  e(): Observable<OrderDto> { return this.http.delete<OrderDto>('/e'); }
  f(): Observable<OrderDto> { return this.http.request<OrderDto>('HEAD', '/f'); }
`);
    expect(callsOf(graph).map((call) => `${String(call.meta?.['method'])} ${String(call.meta?.['path'])}`).sort()).toEqual([
      'DELETE /e',
      'GET /a',
      'HEAD /f',
      'PATCH /d',
      'POST /b',
      'PUT /c',
    ]);
  });

  it('registers the type of the answer, taken from the call itself', () => {
    const graph = extract(`  a(): Observable<OrderDto> { return this.http.get<OrderDto>('/a'); }`);
    expect(only(graph).meta?.['responseType']).toBe('type:web#OrderDto');
    expect(Object.keys(graph.types)).toContain('type:web#OrderDto');
  });

  it('unwraps the delivery when the type is only on the return', () => {
    const graph = extract(`  a(): Observable<OrderDto> { return this.http.get('/a') as Observable<OrderDto>; }`);
    expect(only(graph).meta?.['responseType']).toBe('type:web#OrderDto');
  });

  it('takes the body type from what the parameter is declared as', () => {
    const graph = extract(`
  a(body: CreateOrderDto): Observable<OrderDto> { return this.http.post<OrderDto>('/a', body); }
`);
    expect(only(graph).meta?.['bodyType']).toBe('type:web#CreateOrderDto');
  });

  it('roots an address at the settings key it starts with', () => {
    const graph = extract(
      `  a(id: string): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${environment.apiUrl}/orders/\${id}\`); }`,
    );
    expect(only(graph).meta).toMatchObject({
      path: '/orders/:param',
      baseUrlEnv: 'apiUrl',
      via: 'template-env',
    });
  });

  it('names the annotation that would fix an address built at run time', () => {
    const graph = extract(
      `  a(path: string): Observable<unknown> { return this.http.get<unknown>(this.base + path); }`,
    );
    expect(only(graph).meta?.['path']).toBeNull();
    expect(reasons(graph)).toEqual(['api-path-dynamic']);
    expect(graph.unresolved[0]?.hint).toContain('@flowatlas-calls');
  });

  it('says so when the verb of a generic request is chosen at run time', () => {
    const graph = extract(
      `  a(method: string): Observable<unknown> { return this.http.request<unknown>(method, '/a'); }`,
    );
    expect(only(graph).meta?.['method']).toBeNull();
    expect(reasons(graph)).toEqual(['api-method-dynamic']);
  });

  it('records a third party as one, with a node of its own', () => {
    const graph = extract(
      `  a(): Observable<unknown> { return this.http.get<unknown>('https://api.stripe.test/v1/charges'); }`,
    );
    expect(only(graph).meta?.['host']).toBe('api.stripe.test');
    expect(graph.nodes.map((node) => node.id)).toContain('external_api:api.stripe.test');
  });

  it('asks for a settings key to be configured when the frontend declares others', () => {
    const graph = extract(
      `  a(): Observable<unknown> { return this.http.get<unknown>(\`\${environment.otherUrl}/a\`); }`,
      { apiBaseEnv: ['apiUrl'] },
    );
    expect(only(graph).meta?.['baseUrlEnv']).toBe('otherUrl');
    expect(reasons(graph)).toEqual(['api-base-unknown']);
    expect(graph.unresolved[0]?.hint).toBe(
      'Add otherUrl to services[].apiBaseEnv, and services[].apiTarget to say which service answers it.',
    );
  });

  it('says nothing about a settings key when the frontend declares none', () => {
    const graph = extract(
      `  a(): Observable<unknown> { return this.http.get<unknown>(\`\${environment.otherUrl}/a\`); }`,
    );
    expect(reasons(graph)).toEqual([]);
  });

  it('leaves a call on anything but a client alone', () => {
    const graph = extract(
      `  a(): Promise<unknown> { return fetch('/a'); }`,
      {},
      // A function of the repository's own that shadows the platform's name is
      // that function, and is followed as code rather than read as a request.
      `declare function fetch(path: string): Promise<unknown>;`,
    );
    expect(callsOf(graph)).toEqual([]);
  });
});

/**
 * The platform's own client, in a framework that offers another.
 *
 * An Angular service is free to call `fetch`, and one that does makes a request
 * like any other. This reader read `HttpClient` and nothing else, so a POST
 * written that way produced no node and no row, and the route it reaches was
 * reported uncalled in silence (R140). The description of `fetch` is the one
 * the React reader uses, from the core, so the two read it the same way.
 */
describe("the query a framework request writes in its options' params (P256)", () => {
  it('records its keys written in place, and says where the options are handed by a name', () => {
    const graph = extract(`
  a(): Observable<OrderDto> { return this.http.get<OrderDto>('/a', { params: { category: 'tea', limit: 10 } }); }
  b(options: { params: Record<string, string> }): Observable<OrderDto> { return this.http.get<OrderDto>('/b', options); }
  c(): Observable<OrderDto> { return this.http.get<OrderDto>('/c'); }
`);
    const at = (path: string) => callsOf(graph).find((node) => node.meta?.['path'] === path)?.meta ?? {};
    expect(at('/a')).toMatchObject({ queryKeys: ['category', 'limit'] });
    expect(at('/b')).toMatchObject({ queryUnread: true });
    expect(at('/c')['queryKeys']).toBeUndefined();
  });

  it('records the keys of `HttpParams` built by calls, and the names of the headers written, and says a key written as code (P258)', () => {
    const graph = extract(
      `
  a(q: string): Observable<OrderDto> { return this.http.get<OrderDto>('/a', { params: new HttpParams().set('q', q).append('limit', '10') }); }
  b(): Observable<OrderDto> {
    let params = new HttpParams({ fromObject: { category: 'tea' } });
    params = params.set('page', '2');
    return this.http.get<OrderDto>('/b', { params, headers: new HttpHeaders({ 'X-Tenant': 'north' }).set('X-Trace', '1') });
  }
  c(key: string): Observable<OrderDto> { return this.http.get<OrderDto>('/c', { params: new HttpParams().set(key, '1') }); }
  d(): Observable<OrderDto> { return this.http.get<OrderDto>(\`/d?\${new URLSearchParams({ sort: 'asc' })}\`); }
`,
      {},
      `declare class HttpParams { constructor(options?: unknown); set(key: string, value: string): HttpParams; append(key: string, value: string): HttpParams; }
declare class HttpHeaders { constructor(headers?: Record<string, string>); set(name: string, value: string): HttpHeaders; }`,
    );
    const at = (path: string) => callsOf(graph).find((node) => String(node.meta?.['path']).startsWith(path))?.meta ?? {};
    expect(at('/a')).toMatchObject({ queryKeys: ['limit', 'q'] });
    expect(at('/b')).toMatchObject({ queryKeys: ['category', 'page'], headerKeys: ['x-tenant', 'x-trace'] });
    expect(at('/c')).toMatchObject({ queryUnread: true });
    expect(at('/d')).toMatchObject({ queryKeys: ['sort'] });
  });

  it("reads a key held in a constant, an address built with `+`, headers held in a field, and the headers an interceptor sets (P262)", () => {
    const graph = extract(
      `
  private readonly tenant = new HttpHeaders({ 'X-Tenant': 'north' });
  e(): Observable<OrderDto> {
    const params = new HttpParams().set(PAGE, '2');
    return this.http.get<OrderDto>('/e?' + params.toString());
  }
  f(): Observable<OrderDto> { return this.http.get<OrderDto>('/f', { headers: this.tenant }); }
  g(): Observable<OrderDto> { return this.http.get<OrderDto>('/g', { headers: { Accept: 'json' } }); }
  h(): Observable<OrderDto> { return this.http.get<OrderDto>('/h'); }
`,
      {},
      `const PAGE = 'page';
declare class HttpParams { constructor(options?: unknown); set(key: string, value: string): HttpParams; toString(): string; }
declare class HttpHeaders { constructor(headers?: Record<string, string>); set(name: string, value: string): HttpHeaders; }
export const tenantInterceptor: HttpInterceptorFn = (req, next) => next(req.clone({ setHeaders: { 'X-Request-Id': '1' } }));
export const providers = [withInterceptors([tenantInterceptor])];`,
    );
    const at = (path: string) => callsOf(graph).find((node) => String(node.meta?.['path']).startsWith(path))?.meta ?? {};
    expect(at('/e')).toMatchObject({ url: '/e?${…}', queryKeys: ['page'], queryInAddress: true });
    expect(at('/f')).toMatchObject({ headerKeys: ['x-request-id'], headersUnread: true });
    expect(at('/g')).toMatchObject({ headerKeys: ['accept', 'x-request-id'] });
    expect(at('/g')).not.toHaveProperty('headersUnread');
    expect(at('/h')).toMatchObject({ headerKeys: ['x-request-id'] });
  });
});

describe("an interceptor's `headers:` and the headers a caller reads off the answer (P265)", () => {
  const STUBS = `declare class HttpHeaders { constructor(headers?: Record<string, string>); set(name: string, value: string): HttpHeaders; append(name: string, value: string): HttpHeaders; delete(name: string): HttpHeaders; }`;
  const at = (graph: RepoGraph, path: string) => callsOf(graph).find((node) => String(node.meta?.['path']).startsWith(path))?.meta ?? {};
  const ORDERS = `
  a(): Observable<OrderDto> { return this.http.get<OrderDto>('/a', { headers: { Accept: 'json' } }); }
`;

  it('reads the request\'s own headers with names set and appended after them', () => {
    const graph = extract(
      ORDERS,
      {},
      `${STUBS}
const TRACE = 'X-Trace';
export const tenantInterceptor: HttpInterceptorFn = (req, next) => next(req.clone({ headers: req.headers.set('X-Tenant', 'north').append(TRACE, '1') }));
export const providers = [withInterceptors([tenantInterceptor])];`,
    );
    expect(at(graph, '/a')).toMatchObject({ headerKeys: ['accept', 'x-tenant', 'x-trace'] });
    expect(at(graph, '/a')).not.toHaveProperty('headersUnread');
  });

  it('reads a set written in place of the request\'s own, and says one taken off or written as code', () => {
    const replaced = extract(
      ORDERS,
      {},
      `${STUBS}
export const onlyInterceptor: HttpInterceptorFn = (req, next) => {
  const headers = new HttpHeaders({ 'X-Only': '1' });
  return next(req.clone({ headers }));
};
export const providers = [withInterceptors([onlyInterceptor])];`,
    );
    // The call's own `accept` is replaced.
    expect(at(replaced, '/a')).toMatchObject({ headerKeys: ['x-only'] });
    const removed = extract(
      ORDERS,
      {},
      `${STUBS}
export const stripInterceptor: HttpInterceptorFn = (req, next) => next(req.clone({ headers: req.headers.delete('Accept') }));
export const providers = [withInterceptors([stripInterceptor])];`,
    );
    expect(at(removed, '/a')).toMatchObject({ headersUnread: true });
  });

  it('reads the headers a caller reads off a response it observes whole, and none off a body', () => {
    const graph = extract(
      `
  b(): void { this.http.get<OrderDto[]>('/b', { observe: 'response' }).subscribe((res) => console.log(res.headers.get('X-Total'))); }
  c(): void { this.http.get<OrderDto[]>('/c').subscribe((res) => console.log((res as any).headers)); }
  async d(): Promise<number> { const res = await fetch('/d'); return Number(res.headers.get('X-Total')); }
`,
      {},
    );
    expect(at(graph, '/b')).toMatchObject({ responseHeaderKeys: ['x-total'] });
    expect(at(graph, '/c')).not.toHaveProperty('responseHeaderKeys');
    expect(at(graph, '/d')).toMatchObject({ responseHeaderKeys: ['x-total'] });
  });
});

describe('a request made with the platform client (R140)', () => {
  it('reads the verb and the address from a call with options written in place', () => {
    const graph = extract(`
  create(customerId: string): Promise<unknown> {
    return fetch('/orders', { method: 'POST', body: JSON.stringify({ customerId }) });
  }
`);
    expect(only(graph).meta).toMatchObject({
      method: 'POST',
      path: '/orders',
      client: 'fetch',
      package: null,
      bodyKeys: ['customerId'],
      responseType: null,
    });
    expect(reasons(graph)).toEqual([]);
  });

  it('takes the protocol default where the call writes no options at all', () => {
    const graph = extract(`  a(): Promise<unknown> { return fetch('/a').then((r) => r.json()); }`);
    expect(only(graph).meta).toMatchObject({ method: 'GET', path: '/a' });
  });

  it('says so, rather than guessing, when the options were assembled elsewhere', () => {
    const graph = extract(`  a(init: RequestInit): Promise<unknown> { return fetch('/a', init); }`);
    expect(only(graph).meta?.['method']).toBeNull();
    expect(reasons(graph)).toEqual(['api-method-dynamic']);
  });
});

describe('annotations', () => {
  it('turns @flowatlas-calls into a request nothing else could see', () => {
    const graph = extract(`
  /** @flowatlas-calls PATCH /orders/:id/status */
  a(path: string): Observable<unknown> { return this.send(path); }
  private send(path: string): Observable<unknown> { return this.http.get<unknown>(this.base + path); }
`);
    const marked = callsOf(graph).find((call) => call.meta?.['via'] === 'marker');
    expect(marked?.meta).toMatchObject({ method: 'PATCH', path: '/orders/:param/status' });
    expect(graph.edges.find((edge) => edge.to === marked?.id)?.confidence).toBe('marker');
  });

  it('reads a helper written as a brace-less arrow field, the common spelling', () => {
    // `url = (id) => `${base}/orders/${id}`` has no `return` anywhere. Asking
    // for return statements finds nothing and reads as a helper that answers
    // with nothing rather than one written differently.
    const graph = extract(`
  private url = (id: string): string => \`\${environment.apiUrl}/orders/\${id}\`;
  a(id: string): Observable<unknown> { return this.http.get<unknown>(this.url(id)); }
`);
    expect(callsOf(graph)[0]?.meta).toMatchObject({ path: '/orders/:param' });
  });

  it('reads one on a method written as a field, which is the case that needs it', () => {
    // The hint on an unreadable address says to write this annotation, and a
    // wrapper written as a field is exactly where that happens.
    const graph = extract(`
  /** @flowatlas-calls PATCH /orders/:id/status */
  a = (path: string): Observable<unknown> => this.http.get<unknown>(path);
`);
    const marked = callsOf(graph).find((call) => call.meta?.['via'] === 'marker');
    expect(marked?.meta).toMatchObject({ method: 'PATCH', path: '/orders/:param/status' });
  });

  it('keeps the request it read over the one an annotation asserts', () => {
    const graph = extract(`
  /** @flowatlas-calls GET /orders */
  a(): Observable<OrderDto> { return this.http.get<OrderDto>('/orders'); }
`);
    expect(callsOf(graph)).toHaveLength(1);
    expect(callsOf(graph)[0]?.meta?.['via']).toBe('literal');
  });

  it('reads the service an annotation names before its verb (P127)', () => {
    const graph = extract(`
  /** @flowatlas-calls catalog GET /items */
  a(path: string): Observable<unknown> { return this.http.get<unknown>(this.base + path); }
`);
    const marked = callsOf(graph).find((call) => call.meta?.['via'] === 'marker');
    expect(marked?.meta).toMatchObject({ method: 'GET', path: '/items', service: 'catalog' });
  });

  it('keeps the two-word form, with no service on the request', () => {
    const graph = extract(`
  /** @flowatlas-calls GET /items */
  a(path: string): Observable<unknown> { return this.http.get<unknown>(this.base + path); }
`);
    const marked = callsOf(graph).find((call) => call.meta?.['via'] === 'marker');
    expect(marked?.meta).toMatchObject({ method: 'GET', path: '/items' });
    expect(marked?.meta).not.toHaveProperty('service');
  });

  it('reads no request from a tag with no verb in it', () => {
    const graph = extract(`
  /** @flowatlas-calls catalog items */
  a(path: string): Observable<unknown> { return this.http.get<unknown>(this.base + path); }
`);
    expect(callsOf(graph).filter((call) => call.meta?.['via'] === 'marker')).toEqual([]);
  });

  it('puts the service on a request it read, rather than a second request', () => {
    const graph = extract(`
  /** @flowatlas-calls catalog GET /orders */
  a(): Observable<OrderDto> { return this.http.get<OrderDto>('/orders'); }
`);
    expect(callsOf(graph)).toHaveLength(1);
    expect(callsOf(graph)[0]?.meta).toMatchObject({ via: 'literal', service: 'catalog' });
  });

  it('turns @flowatlas-consumes into a channel with a handler on it', () => {
    const graph = extract(`
  /** @flowatlas-consumes order.updated */
  a(order: OrderDto): void { this.seen = order; }
  private seen: OrderDto | null = null;
`);
    expect(graph.nodes.map((node) => node.id)).toContain('channel:order.updated');
    const consumes = graph.edges.find((edge) => edge.type === 'consumes');
    expect(consumes).toMatchObject({ from: 'channel:order.updated', confidence: 'marker' });
    expect(graph.edges.some((edge) => edge.type === 'handles' && edge.from === consumes?.to)).toBe(
      true,
    );
  });
});

const BASE_CLASS = `
export abstract class BaseApi {
  protected baseUrl = environment.apiUrl;
  constructor(protected readonly http: HttpClient) {}
  protected abstract resource(): string;
  protected urlFor(path: string = ''): string {
    const base = \`\${this.baseUrl}/admin/\${this.resource()}\`;
    return path ? \`\${base}/\${path}\` : base;
  }
}
`;

/**
 * The address kept in a `static` field, which is how a great many real services
 * are written and which read as no address at all. A static field is a property
 * access on the identifier naming the class rather than on `this` (R103), and
 * the `+` such a field is usually assembled with was not folded (R102). A video platform
 * declares 63 of them, and between the two nothing it asked for joined a route.
 */
describe('an address a static field holds', () => {
  it('reads the base out of a static field joined with a plus', () => {
    const graph = extract(`
  private static readonly BASE = environment.apiUrl + '/orders';
  a(id: string): Observable<OrderDto> {
    return this.http.post<OrderDto>(\`\${OrdersApiService.BASE}/\${id}/cancel\`, {});
  }
`);
    expect(only(graph).meta).toMatchObject({
      path: '/orders/:param/cancel',
      baseUrlEnv: 'apiUrl',
    });
  });

  it('reads it the same way when the field was written as a template instead', () => {
    const graph = extract(`
  private static readonly BASE = \`\${environment.apiUrl}/orders\`;
  a(id: string): Observable<OrderDto> {
    return this.http.post<OrderDto>(\`\${OrdersApiService.BASE}/\${id}/cancel\`, {});
  }
`);
    expect(only(graph).meta).toMatchObject({
      path: '/orders/:param/cancel',
      baseUrlEnv: 'apiUrl',
    });
  });

  it('reads a piece of the path out of a static field holding two literals', () => {
    const graph = extract(`
  private static readonly SEGMENT = '/orders' + '/pay';
  a(): Observable<OrderDto> {
    return this.http.post<OrderDto>(\`\${environment.apiUrl}\${OrdersApiService.SEGMENT}\`, {});
  }
`);
    expect(only(graph).meta).toMatchObject({ path: '/orders/pay', baseUrlEnv: 'apiUrl' });
  });

  // The discipline the template-literal path has always had. Reading the half
  // that can be read and quietly dropping the half that cannot would report this
  // request against `/orders`, a route it may never reach, and say `static`
  // about it. A hole nothing matches is the honest answer.
  it('holds the half of a static field nobody can read as a hole', () => {
    const graph = extract(`
  private static readonly BASE = environment.apiUrl + globalThis.String(globalThis.Date.now());
  a(): Observable<OrderDto> {
    return this.http.get<OrderDto>(\`\${OrdersApiService.BASE}/orders\`);
  }
`);
    expect(only(graph).meta?.['path']).toBe('/${…}/orders');
  });
});

describe('an address a helper assembles', () => {
  it('keeps the path a property has already written, not just the key it is rooted at', () => {
    const graph = extract(`
  private readonly area = \`\${environment.apiUrl}/admin/platform\`;
  a(): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${this.area}/depots\`); }
`);
    expect(only(graph).meta).toMatchObject({
      path: '/admin/platform/depots',
      baseUrlEnv: 'apiUrl',
    });
  });

  it('reads a fixed piece of the path kept in a field', () => {
    const graph = extract(`
  private readonly area = '/admin/upload';
  a(): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${this.base}\${this.area}/preset\`); }
`);
    expect(only(graph).meta?.['path']).toBe('/admin/upload/preset');
  });

  it('follows a helper that takes arguments, and what each call passes it', () => {
    const graph = extract(`
  private url(id: string): string { return \`\${environment.apiUrl}/orders/\${id}/items\`; }
  a(id: string): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${this.url(id)}/first\`); }
`);
    expect(only(graph).meta?.['path']).toBe('/orders/:param/items/first');
  });

  it('reads an address the helper returns whole, with no template around it', () => {
    const graph = extract(`
  private url(id: string): string { return \`\${environment.apiUrl}/orders/\${id}\`; }
  a(id: string): Observable<OrderDto> { return this.http.delete<OrderDto>(this.url(id)); }
`);
    expect(only(graph).meta?.['path']).toBe('/orders/:param');
  });

  it('asks the class that answered the helper, not the one that declared it', () => {
    const graph = extract(
      '',
      {},
      `${BASE_CLASS}
@Injectable({ providedIn: 'root' })
export class TablesApi extends BaseApi {
  protected resource(): string { return 'tables'; }
  a(): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor('available')); }
}
`,
    );
    expect(only(graph).meta?.['path']).toBe('/admin/tables/available');
  });

  it('settles a helper that appends only when something was passed', () => {
    const graph = extract(
      '',
      {},
      `${BASE_CLASS}
@Injectable({ providedIn: 'root' })
export class ListApi extends BaseApi {
  protected resource(): string { return 'tables'; }
  all(): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor()); }
  one(id: string): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor(\`\${id}/rows\`)); }
}
`,
    );
    expect(callsOf(graph).map((call) => String(call.meta?.['path'])).sort()).toEqual([
      // Nothing was passed, so the default is the empty string and the branch
      // that appends is dead. Something was passed, and a string with literal
      // text in it is never empty, so the other branch is the one taken.
      '/admin/tables',
      '/admin/tables/:param/rows',
    ]);
  });

  it('takes the branch a caller wrote an argument for, and says it guessed', () => {
    const graph = extract(
      '',
      {},
      `${BASE_CLASS}
@Injectable({ providedIn: 'root' })
export class MaybeApi extends BaseApi {
  protected resource(): string { return 'tables'; }
  a(path: string): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor(path)); }
}
`,
    );
    // Whether `path` is empty is the caller's business and nobody said. Writing
    // an argument at all is not asking for the default the guard exists for, so
    // the branch it takes is the answer — and the node says it was a guess, so
    // the edge the linker draws from it can say `heuristic` (R11).
    expect(only(graph).meta).toMatchObject({ path: '/admin/tables/:param', guessed: true });
  });

  it('says nothing about guessing where the caller settled the branch', () => {
    const graph = extract(
      '',
      {},
      `${BASE_CLASS}
@Injectable({ providedIn: 'root' })
export class PlainApi extends BaseApi {
  protected resource(): string { return 'tables'; }
  all(): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor()); }
  one(id: string): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor(\`\${id}/rows\`)); }
}
`,
    );
    expect(callsOf(graph).every((call) => call.meta?.['guessed'] === undefined)).toBe(true);
  });

  it('still stops where a helper nobody called anything is left open', () => {
    const graph = extract(
      '',
      {},
      `
export abstract class OpenBase {
  protected baseUrl = environment.apiUrl;
  constructor(protected readonly http: HttpClient) {}
  protected urlFor(path?: string): string {
    const base = \`\${this.baseUrl}/admin/tables\`;
    return path ? \`\${base}/\${path}\` : base;
  }
}
@Injectable({ providedIn: 'root' })
export class OpenApi extends OpenBase {
  a(): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor()); }
}
`,
    );
    // Nothing was passed and there is no default, so nobody wrote an argument
    // to guess from. The two branches agree as far as they agree and the rest
    // stays a hole.
    expect(only(graph).meta).toMatchObject({ path: '/admin/tables${…}' });
    expect(only(graph).meta?.['guessed']).toBeUndefined();
  });

  it('will not call an unanswered method a route parameter', () => {
    const graph = extract(
      '',
      {},
      `${BASE_CLASS}
@Injectable({ providedIn: 'root' })
export class OpenApi extends BaseApi {
  protected resource(): string { return this.pick(); }
  private pick(): string { return Math.random() > 0.5 ? 'a' : 'b'; }
  a(): Observable<OrderDto> { return this.http.get<OrderDto>(this.urlFor('x')); }
}
`,
    );
    // `resource()` names one of the segments this project writes down, not a
    // value a route parameter accepts, so no route matches it.
    expect(String(only(graph).meta?.['path'])).toContain('${…}');
  });

  it('will not call a lookup a route parameter either', () => {
    const graph = extract(`
  a(paths: Record<string, string>, kind: string, id: string): Observable<OrderDto> {
    return this.http.get<OrderDto>(\`\${environment.apiUrl}/admin/\${paths[kind]}/\${id}\`);
  }
`);
    expect(only(graph).meta?.['path']).toBe('/admin/${…}/:param');
  });

  it('reads a lookup into a table written down as one request per entry it can name', () => {
    const graph = extract(`
  private readonly paths = { item: 'parcels', group: 'groups', zone: 'zones' } as const;
  a(kind: 'item' | 'group', id: string): Observable<OrderDto> {
    const path = this.paths[kind];
    return this.http.get<OrderDto>(\`\${environment.apiUrl}/admin/\${path}/\${id}\`);
  }
`);
    const calls = callsOf(graph);
    expect(calls.map((call) => call.meta?.['path']).sort()).toEqual([
      '/admin/groups/:param',
      '/admin/parcels/:param',
    ]);
    // One of them per run, and nothing says which: each is a guess.
    expect(calls.every((call) => call.meta?.['guessed'] === true)).toBe(true);
    expect(new Set(calls.map((call) => call.id)).size).toBe(2);
  });

  it('reads a table kept in a module constant through a wrapper', () => {
    const graph = extract(
      '',
      {},
      `
const ENTITY_PATH: Record<'item' | 'category', string> = { item: 'parcels', category: 'categories' };
@Injectable({ providedIn: 'root' })
export class Crate {
  private readonly api = environment.apiUrl;
  constructor(private readonly http: HttpClient) {}
  set(rid: string, type: 'item' | 'category', id: string): Observable<unknown> {
    const path = ENTITY_PATH[type];
    return this.http.put(\`\${this.api}/admin/\${rid}/\${path}/\${id}/crates\`, {});
  }
}
@Injectable({ providedIn: 'root' })
export class Tab {
  constructor(private readonly l10n: Crate, private type: 'item' | 'category') {}
  save(): void { this.l10n.set('r', this.type, 'x'); }
}
`,
    );
    const calls = callsOf(graph);
    expect(calls.map((call) => call.meta?.['path']).sort()).toEqual([
      '/admin/:param/categories/:param/crates',
      '/admin/:param/parcels/:param/crates',
    ]);
    // The lookup settles it where the request is written, so it stays there.
    expect(graph.edges.filter((edge) => calls.some((call) => call.id === edge.to)).every((edge) => edge.from.includes('Crate.set'))).toBe(true);
  });

  it('keeps calling a value a route parameter, whatever wraps it', () => {
    const graph = extract(`
  a(id: string): Observable<OrderDto> {
    return this.http.get<OrderDto>(\`\${environment.apiUrl}/orders/\${encodeURIComponent(id)}\`);
  }
`);
    expect(only(graph).meta?.['path']).toBe('/orders/:param');
  });
});


const PASS_THROUGH = `
export interface RequestOpts { params?: Record<string, string | undefined> }

@Injectable({ providedIn: 'root' })
export class ApiClient {
  readonly base = environment.apiUrl;
  constructor(private readonly http: HttpClient) {}
  get<T>(path: string, opts?: RequestOpts): Observable<T> {
    return this.http.get<T>(this.url(path, opts));
  }
  post<T>(path: string, body?: unknown, opts?: RequestOpts): Observable<T> {
    return this.http.post<T>(this.url(path, opts), body ?? {});
  }
  private url(path: string, opts?: RequestOpts): string {
    return \`\${this.base}\${path}\${opts?.params ? this.query(opts.params) : ''}\`;
  }
  private query(params: Record<string, string | undefined>): string {
    const s = new URLSearchParams(params as Record<string, string>).toString();
    return s ? \`?\${s}\` : '';
  }
}
`;

const TEMPLATE_METHOD = `
export abstract class AdminBase {
  protected baseUrl = environment.apiUrl || 'http://localhost:3000';
  constructor(protected readonly http: HttpClient) {}
  protected abstract getResourcePath(): string;
  protected requestWithTenant<T>(fn: (tenantId: string) => Observable<T>): Observable<T> {
    return fn('t1');
  }
  protected buildUrl(tenantId: string, path: string = ''): string {
    const resourcePath = this.getResourcePath();
    const basePath = \`\${this.baseUrl}/admin/\${tenantId}/\${resourcePath}\`;
    return path ? \`\${basePath}/\${path}\` : basePath;
  }
  protected get<T>(path: string = ''): Observable<T> {
    return this.requestWithTenant((tenantId) => this.http.get<T>(this.buildUrl(tenantId, path)));
  }
  protected post<T>(path: string, body: unknown): Observable<T> {
    return this.requestWithTenant((tenantId) => this.http.post<T>(this.buildUrl(tenantId, path), body));
  }
  /** Deleting is a post to the item's own delete action. */
  protected delete(path: string): Observable<void> {
    return this.requestWithTenant((tenantId) =>
      this.http.post<void>(this.buildUrl(tenantId, \`\${path}/delete\`), {}),
    );
  }
  protected postAction<T>(path: string, body: unknown): Observable<T> {
    return this.post<T>(path, body);
  }
  protected getWithParams<T>(path: string, params: Record<string, string>): Observable<T> {
    return this.requestWithTenant((tenantId) => {
      let url = this.buildUrl(tenantId, path);
      const query = new URLSearchParams(params).toString();
      if (query) {
        url += \`?\${query}\`;
      }
      return this.http.get<T>(url);
    });
  }
}
`;

describe('a request made through a wrapper', () => {
  it('is read without the user name and the password the wrapper is handed, and not at all where it cannot be told where they end (R247)', () => {
    const through = (origin: string) =>
      only(
        extract(`
  private load<T>(base: string): Observable<T> { return this.http.get<T>(\`\${base}/orders/open\`); }
  open(): Observable<OrderDto> { return this.load<OrderDto>('${origin}'); }
`),
      ).meta;
    expect(through('http://user:secret@api.test')).toMatchObject({ url: 'http://api.test/orders/open', path: '/orders/open', host: 'api.test' });
    // Left as the wrapper writes it, its base unread: nothing of what the caller hands it.
    expect(through('http://user:sec/ret@api.test')).toMatchObject({ url: '${…}/orders/open', path: '/${…}/orders/open' });
  });

  it('reads the request at every call site of a client that takes the path', () => {
    const graph = extract(
      '',
      {},
      `${PASS_THROUGH}
@Injectable({ providedIn: 'root' })
export class DealsClient {
  constructor(private readonly api: ApiClient) {}
  deals(): Observable<OrderDto[]> { return this.api.get<OrderDto[]>('/portal/me/deals'); }
  one(id: string): Observable<OrderDto> {
    return this.api.get<OrderDto>(\`/portal/deals/\${id}\`, { params: { lang: 'en' } });
  }
  claim(id: string, body: CreateOrderDto): Observable<OrderDto> {
    return this.api.post<OrderDto>(\`/portal/deals/\${id}/claim\`, body);
  }
}
`,
    );
    const calls = callsOf(graph);
    expect(calls.map((call) => `${String(call.meta?.['method'])} ${String(call.meta?.['path'])}`).sort()).toEqual([
      'GET /portal/deals/:param',
      'GET /portal/me/deals',
      'POST /portal/deals/:param/claim',
    ]);
    expect(calls.every((call) => call.meta?.['baseUrlEnv'] === 'apiUrl')).toBe(true);
    expect(calls.every((call) => call.file === 'orders-api.service.ts')).toBe(true);
    // Attributed to the method that decided the address, not to the wrapper.
    const claim = calls.find((call) => call.meta?.['method'] === 'POST');
    expect(graph.edges.find((edge) => edge.to === claim?.id)?.from).toContain('DealsClient.claim');
    expect(claim?.meta).toMatchObject({
      bodyType: 'type:web#CreateOrderDto',
      responseType: 'type:web#OrderDto',
      through: 'ApiClient.post',
    });
    // The wrapper's own signature names its `T`, which is a note and not a
    // request left unread (R148).
    expect(graph.unresolved.filter((row) => row.level !== 'info').map((row) => row.reason)).toEqual([]);
  });

  it('answers an abstract resource with the subclass that calls the base helper', () => {
    const graph = extract(
      '',
      {},
      `${TEMPLATE_METHOD}
@Injectable({ providedIn: 'root' })
export class ItemsApi extends AdminBase {
  protected getResourcePath(): string { return 'parcels'; }
  list(): Observable<OrderDto[]> { return this.get<OrderDto[]>(); }
  one(id: string): Observable<OrderDto> { return this.get<OrderDto>(id); }
  remove(id: string): Observable<void> { return this.delete(id); }
  pause(id: string): Observable<OrderDto> { return this.postAction<OrderDto>(\`\${id}/pause\`, {}); }
  log(page: number): Observable<OrderDto[]> { return this.getWithParams<OrderDto[]>('chat-log', { page: String(page) }); }
}
@Injectable({ providedIn: 'root' })
export class TablesApi extends AdminBase {
  protected getResourcePath(): string { return 'tables'; }
  remove(id: string): Observable<void> { return this.delete(id); }
}
`,
    );
    expect(callsOf(graph).map((call) => `${String(call.meta?.['method'])} ${String(call.meta?.['path'])}`).sort()).toEqual([
      'GET /admin/:param/parcels',
      'GET /admin/:param/parcels/:param',
      'GET /admin/:param/parcels/chat-log',
      // The base's delete is a post to `<path>/delete`, whatever its name says.
      'POST /admin/:param/parcels/:param/delete',
      'POST /admin/:param/parcels/:param/pause',
      'POST /admin/:param/tables/:param/delete',
    ]);
    const pause = callsOf(graph).find((call) => String(call.meta?.['path']).endsWith('/pause'));
    expect(graph.edges.find((edge) => edge.to === pause?.id)?.from).toContain('ItemsApi.pause');
  });

  it('leaves a request whose path is a value where it is written', () => {
    const graph = extract(
      `  a(id: string): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${environment.apiUrl}/orders/\${id}\`); }`,
      {},
      `
@Injectable({ providedIn: 'root' })
export class Screen {
  constructor(private readonly orders: OrdersApiService) {}
  open(): void { this.orders.a('o1'); }
}
`,
    );
    expect(graph.edges.find((edge) => edge.to === only(graph).id)?.from).toContain('OrdersApiService.a');
  });

  it('keeps both requests of a wrapper that writes two, each a guess', () => {
    const graph = extract(
      '',
      {},
      `
@Injectable({ providedIn: 'root' })
export class SaveClient {
  private readonly base = environment.apiUrl;
  constructor(private readonly http: HttpClient) {}
  save(path: string, body: CreateOrderDto, id?: string): Observable<OrderDto> {
    return id
      ? this.http.put<OrderDto>(\`\${this.base}\${path}/\${id}\`, body)
      : this.http.post<OrderDto>(\`\${this.base}\${path}\`, body);
  }
}
@Injectable({ providedIn: 'root' })
export class Items {
  constructor(private readonly client: SaveClient) {}
  create(body: CreateOrderDto): Observable<OrderDto> { return this.client.save('/items', body); }
}
`,
    );
    const calls = callsOf(graph);
    expect(calls.map((call) => `${String(call.meta?.['method'])} ${String(call.meta?.['path'])}`).sort()).toEqual([
      'POST /items',
      'PUT /items/:param',
    ]);
    expect(new Set(calls.map((call) => call.id)).size).toBe(2);
    expect(calls.every((call) => call.meta?.['guessed'] === true)).toBe(true);
  });

  it('does not multiply a request by a table the address never reads', () => {
    // Both tables travel through the same wrapper call, so both are offered to
    // the reader; only one of them moves the address. Before R43 the other one
    // doubled the requests, and six nodes and six heuristic edges stood for
    // three addresses.
    const graph = extract(
      '',
      {},
      `${PASS_THROUGH}
const LABEL_PATH: Record<'item' | 'category' | 'sticker', string> =
  { item: 'parcels', category: 'categories', sticker: 'stickers' };
const LABEL_ORDER: Record<'newest' | 'oldest', string> = { newest: 'desc', oldest: 'asc' };
@Injectable({ providedIn: 'root' })
export class Labels {
  constructor(private readonly api: ApiClient) {}
  print(target: 'item' | 'category' | 'sticker', order: 'newest' | 'oldest'): Observable<OrderDto> {
    return this.api.post<OrderDto>(\`/labels/\${LABEL_PATH[target]}\`, { order: LABEL_ORDER[order] });
  }
}
`,
    );
    // `ApiClient.get` is never called here, so it keeps its own unread row;
    // this is about the one verb that was called.
    const calls = callsOf(graph).filter((call) => call.meta?.['path'] !== null);
    expect(calls.map((call) => String(call.meta?.['path'])).sort()).toEqual([
      '/labels/categories',
      '/labels/parcels',
      '/labels/stickers',
    ]);
    expect(new Set(calls.map((call) => call.id)).size).toBe(3);
  });

  /** A class calling `Shared.save` `count` times, each with an object of its own. */
  const savers = (count: number): string => `
@Injectable({ providedIn: 'root' })
export class Shared {
  private readonly base = environment.apiUrl;
  constructor(private readonly http: HttpClient) {}
  save(body: unknown): Observable<OrderDto> {
    return this.http.post<OrderDto>(\`\${this.base}/shared\`, body);
  }
}
@Injectable({ providedIn: 'root' })
export class Callers {
  constructor(private readonly shared: Shared) {}
${Array.from({ length: count }, (_, i) => `  c${i}(): Observable<OrderDto> { return this.shared.save({ k${i}: '${i}' }); }`).join('\n')}
}
`;

  it('reads a body across the few callers that write one', () => {
    const graph = extract('', {}, savers(3));
    const call = callsOf(graph).find((each) => String(each.meta?.['path']) === '/shared');
    expect(call?.meta?.['bodyFrom']).toBe('literals');
    expect(call?.meta?.['bodyKeys']).toEqual(['k0', 'k1', 'k2']);
  });

  it('reads a body as declared once too many callers write one', () => {
    // The union is what a finding is then phrased from, and "what any of its
    // callers may send" stops describing anything once the callers are a crowd
    // (R43). Sixteen is comfortably past the cap.
    const graph = extract('', {}, savers(16));
    const call = callsOf(graph).find((each) => String(each.meta?.['path']) === '/shared');
    expect(call?.meta?.['bodyFrom']).toBe('type');
    expect(call?.meta?.['bodyKeys']).toBeUndefined();
  });

  it('keeps the wrapper row when a caller sits outside any method', () => {
    const graph = extract(
      '',
      {},
      `${PASS_THROUGH}
@Injectable({ providedIn: 'root' })
export class EarlyClient {
  readonly early: Observable<OrderDto[]>;
  constructor(private readonly api: ApiClient) {
    this.early = this.api.get<OrderDto[]>('/ctor/call');
  }
}
`,
    );
    expect(callsOf(graph).map((call) => call.meta?.['path'])).toEqual([null, null]);
    expect(reasons(graph).filter((reason) => reason === 'api-path-dynamic')).toHaveLength(2);
  });

  it('keeps the wrapper request when nothing calls the wrapper', () => {
    const graph = extract('', {}, PASS_THROUGH);
    expect(callsOf(graph)).toHaveLength(2);
    expect(callsOf(graph).map((call) => call.meta?.['path'])).toEqual([null, null]);
    expect(reasons(graph).filter((reason) => reason.startsWith('api-'))).toEqual(['api-path-dynamic', 'api-path-dynamic']);
  });
});

describe('an address another service assembles', () => {
  it('is read through the helper on the injected service, in that service', () => {
    const graph = extract(
      '',
      {},
      `
@Injectable({ providedIn: 'root' })
export class ExportUrls {
  private readonly api = environment.apiUrl;
  csvUrl(rid: string, locales: string[] = []): string {
    const qs = new URLSearchParams({ locales: locales.join(',') }).toString();
    return \`\${this.api}/admin/\${rid}/translations/export.csv\${qs ? \`?\${qs}\` : ''}\`;
  }
}
@Injectable({ providedIn: 'root' })
export class TranslationsPage {
  constructor(private readonly http: HttpClient, private readonly urls: ExportUrls) {}
  download(rid: string): Observable<string> { return this.http.get<string>(this.urls.csvUrl(rid)); }
}
`,
    );
    expect(only(graph).meta).toMatchObject({
      path: '/admin/:param/translations/export.csv',
      baseUrlEnv: 'apiUrl',
    });
  });
});

describe('a query string at the end of an address', () => {
  it('is no part of the route when it is only ever empty or opens with ?', () => {
    const graph = extract(`
  private qs(filters?: Record<string, string>): string {
    if (!filters) return '';
    const s = new URLSearchParams(filters).toString();
    return s ? \`?\${s}\` : '';
  }
  a(filters?: Record<string, string>): Observable<OrderDto[]> {
    const query = this.qs(filters);
    return this.http.get<OrderDto[]>(\`\${environment.apiUrl}/reviews\${query}\`);
  }
`);
    expect(only(graph).meta?.['path']).toBe('/reviews');
  });

  it('stays a hole when it could be anything', () => {
    const graph = extract(`
  a(tail: string): Observable<OrderDto[]> { return this.http.get<OrderDto[]>(\`\${environment.apiUrl}/reviews\${tail}\`); }
`);
    expect(only(graph).meta?.['path']).toBe('/reviews${…}');
  });
});

describe('a method nothing names', () => {
  it('is marked unreferenced, and one a constructor calls is not', () => {
    const graph = extract(
      `
  a(): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${environment.apiUrl}/a\`); }
  b(): Observable<OrderDto> { return this.http.get<OrderDto>(\`\${environment.apiUrl}/b\`); }
`,
      {},
      `
@Injectable({ providedIn: 'root' })
export class Early {
  readonly first: Observable<OrderDto>;
  constructor(orders: OrdersApiService) { this.first = orders.b(); }
}
`,
    );
    const method = (name: string) => graph.nodes.find((node) => node.id.endsWith(`OrdersApiService.${name}`));
    expect(method('a')?.meta?.['unreferenced']).toBe(true);
    expect(method('b')?.meta?.['unreferenced']).toBeUndefined();
  });
});

/**
 * A wrapper handed the verb, and a helper whose suffix defaults to nothing
 * (P91): each caller's request carries the verb it hands in, and `url()` is
 * the collection the default leaves.
 */
describe('a verb a wrapper is handed, and an argument left to its default', () => {
  const said = (graph: RepoGraph) =>
    callsOf(graph)
      .map((call) => `${String(call.meta?.['method'])} ${String(call.meta?.['path'])}`)
      .sort();

  it('reads the verb at each caller, through the frame its address came out by', () => {
    const graph = extract(`
  private req<T>(method: string, path: string): Observable<T> { return this.http.request<T>(method, \`\${environment.apiUrl}\${path}\`); }
  rename(id: string): Observable<unknown> { return this.req('PATCH', \`/orders/\${id}\`); }
  remove(id: string): Observable<unknown> { return this.req(Verb.Delete, \`/orders/\${id}\`); }
`, {}, `export enum Verb { Delete = 'DELETE' }`);
    expect(said(graph)).toEqual(['DELETE /orders/:param', 'PATCH /orders/:param']);
    expect(reasons(graph)).not.toContain('api-method-dynamic');
  });

  it('reads it at each caller where the address is read in place', () => {
    const graph = extract(`
  private send(method: string): Observable<unknown> { return this.http.request(method, \`\${environment.apiUrl}/orders/sync\`); }
  pull(): Observable<unknown> { return this.send('GET'); }
  push(): Observable<unknown> { return this.send('POST'); }
`);
    expect(said(graph)).toEqual(['GET /orders/sync', 'POST /orders/sync']);
  });

  it('keeps a verb a caller hands on unread at that caller', () => {
    const graph = extract(`
  private req<T>(method: string, path: string): Observable<T> { return this.http.request<T>(method, \`\${environment.apiUrl}\${path}\`); }
  any(verb: string, id: string): Observable<unknown> { return this.req(verb, \`/orders/\${id}\`); }
`, {}, `
@Injectable({ providedIn: 'root' })
export class Screen {
  constructor(private readonly api: OrdersApiService) {}
  run(choice: string): void { this.api.any(choice, '1').subscribe(); }
}`);
    expect(said(graph)).toEqual(['null /orders/1']);
    expect(reasons(graph)).toContain('api-method-dynamic');
  });

  it('reads a helper called without its suffix as the address its default leaves', () => {
    const graph = extract(`
  private url(suffix = ''): string { return \`\${environment.apiUrl}/orders\${suffix}\`; }
  list(): Observable<unknown> { return this.http.get(this.url()); }
  one(id: string): Observable<unknown> { return this.http.get(this.url(\`/\${id}\`)); }
`);
    expect(said(graph)).toEqual(['GET /orders', 'GET /orders/:param']);
  });
});
