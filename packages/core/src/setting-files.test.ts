import { describe, expect, it } from 'vitest';
import { addressOnly, hostOf, innerServiceName, interpolationValue, isInnerHost, isOfASecret, isSecretLike, isSecretUnder, keptValue, looksSecret, portOf } from './setting-files.js';

describe('what a value a file gives a setting may be kept as', () => {
  it('keeps the scheme, the host and the path of an address, and nothing else', () => {
    expect(addressOnly('http://orders:3000/api/v1/')).toBe('http://orders:3000/api/v1');
    expect(addressOnly('https://API.Example.com')).toBe('https://api.example.com');
    expect(addressOnly('https://user:hunter2@orders.example.com/v2?apiKey=abc#top')).toBe('https://orders.example.com/v2');
  });

  it('keeps a resource name as it is written', () => {
    expect(addressOnly('arn:partition:queues:eu-north-1:000000000000:orders-queue')).toBe(
      'arn:partition:queues:eu-north-1:000000000000:orders-queue',
    );
  });

  it('keeps nothing that is not an address a request is sent to', () => {
    expect(addressOnly('orders')).toBeUndefined();
    expect(addressOnly('3000')).toBeUndefined();
    expect(addressOnly('postgres://app:app@db:5432/app')).toBeUndefined();
    expect(addressOnly('redis://cache:6379')).toBeUndefined();
    expect(addressOnly('http://${HOST}:3000')).toBeUndefined();
    expect(addressOnly('')).toBeUndefined();
  });

  it('keeps nothing whose path carries a token', () => {
    expect(addressOnly('https://hooks.example.com/services/T0000000/B0000000/XXXXXXXXXXXXXXXXXXXXXXXX1')).toBeUndefined();
    expect(addressOnly('https://bots.example.org/bot123456789:AAbbCCddEEff/sendMessage')).toBeUndefined();
    expect(addressOnly('https://example.com/0123456789abcdef0123')).toBeUndefined();
    expect(addressOnly('https://example.com/v1/orders-and-returns')).toBe('https://example.com/v1/orders-and-returns');
  });

  it('keeps nothing of a setting whose name says it is a secret', () => {
    expect(looksSecret('API_KEY')).toBe(true);
    expect(looksSecret('stripeSecret')).toBe(true);
    expect(looksSecret('DB_PASSWORD')).toBe(true);
    expect(looksSecret('SENTRY_DSN')).toBe(true);
    expect(looksSecret('PASSPORT_URL')).toBe(false);
    expect(looksSecret('AUTH_SERVICE_URL')).toBe(false);
    expect(looksSecret('KEYCLOAK_URL')).toBe(false);
    // The names a query and a header give a secret, and a broker's sign-in (R249).
    for (const name of ['sig', 'X-Amz-Signature', 'key', 'api_key', 'x-api-key', 'AWSAccessKeyId', 'accesstoken', 'sas', 'SAS', 'KAFKA_SASL', 'saslPlain', 'SASL_USERNAME']) expect([name, looksSecret(name)]).toEqual([name, true]);
    for (const name of ['KAFKA_SASL_MECHANISM', 'SASL_PROTOCOL', 'saslEnabled', 'SAS_URL', 'SIG_HOST', 'SASL_ENDPOINT', 'ViT-B-SigLIP', 'design', 'signal', 'SASS_PATH', 'monkey', 'page', 'sort', 'keyword']) expect([name, looksSecret(name)]).toEqual([name, false]);
    for (const name of ['DB_PASS', 'SMTP_PASS', 'dbPass', 'PASS', 'PW', 'ADMIN_PW', 'DB_PWD']) expect([name, looksSecret(name)]).toEqual([name, true]);
    // A secret, beside the name that says something of one: how long it holds, where it is, which it is.
    const PAIRS: ReadonlyArray<readonly [string, string]> = [
      ['ACCESS_TOKEN', 'ACCESS_TOKEN_MAX_AGE'],
      ['JWT_SECRET', 'JWT_EXPIRES_IN'],
      ['REFRESH_TOKEN', 'REFRESH_TOKEN_TTL'],
      ['TLS_CERT', 'CERT_PATH'],
      ['API_KEY', 'KEY_PREFIX'],
      ['SERVICE_TOKEN', 'TOKEN_SERVICE_HOST'],
      ['token', 'TOKEN_URL'],
      ['access_token', 'next_token'],
      ['authToken', 'nextPageToken'],
      ['private_key', 'sort_key'],
      ['x-api-key', 'idempotency-key'],
      ['WEBHOOK_URL', 'webhook-id'],
      ['sessionid', 'SESSION_STORE'],
      ['session_id', 'session_kind'],
      ['JWT_SECRET_PORT', 'JWT_SECRET_URL'],
      ['session', 'SESSION_TTL'],
      ['privatekey', 'private_key_file'],
      ['clientsecret', 'clientid'],
      ['hmac', 'HMAC_ALGORITHM'],
      ['bearer', 'bearerFormat'],
      ['appid', 'appId'],
      ['SLACK_WEBHOOK_PATH', 'WEBHOOK_NAME'],
      ['key', 'startKey'],
      ['access_key', 'lastKey'],
      ['signing_key', 'primaryKey'],
      ['secret_key', 'last_evaluated_key'],
      ['id_token', 'token_type'],
      ['signing_key', 'routing_key'],
      ['fernet_key', 'foreign_key'],
      ['access_key', 'queue_key'],
      ['api_key', 'api_key_header'],
      ['JWT', 'JWT_ALGORITHM'],
    ];
    expect(PAIRS.map(([secret, none]) => [secret, looksSecret(secret), none, looksSecret(none)])).toEqual(PAIRS.map(([secret, none]) => [secret, true, none, false]));
    // A name that says something of a secret holds one all the same where its value reads like nothing else.
    for (const name of ['TOKEN_PATH', 'TOKEN_FILE', 'API_KEY_NAME', 'SECRET_KEY_PREFIX', 'TOKEN_URL']) expect([name, isOfASecret(name)]).toEqual([name, true]);
    for (const name of ['TOKEN', 'LOG_PATH', 'ORDERS_NAME', 'next_token', 'name']) expect([name, isOfASecret(name)]).toEqual([name, false]);
    for (const value of ['a1b2c3d4e5f6', 'sk_live_4eC39HqLyjWDarjt', '0123456789abcdef0123', '0e37df36-f698-11e6-8dd4-cb9ced3df976']) expect([value, isSecretLike(value)]).toEqual([value, true]);
    for (const value of ['/run/secrets/a1b2c3d4e5f6', 'a1b2c3d4', 'sk_live_', 'x-api-key', 'orders-api-key-v2', 'key_2024.pem', 'http://orders:3000', '3600', '123456789012345', 'authorization']) expect([value, isSecretLike(value)]).toEqual([value, false]);
    // What is called something is words, often with a number after them.
    for (const [name, value] of [['TOKEN_SERVICE_HOST', 'tokenservice01'], ['SESSION_COOKIE_NAME', 'shopsession2024'], ['TOKEN_PREFIX', 'production2024'], ['TOKEN_NAME', 'accesstokenv2'], ['TOKEN_NAME', 'shopSession2024'], ['TOKEN_HOSTNAME', 'eu-tokenservice01']] as const) expect([name, value, isSecretUnder(name, value)]).toEqual([name, value, false]);
    for (const [name, value] of [['TOKEN_NAME', 'a1b2c3d4e5f6'], ['TOKEN_PREFIX', 'sk_live_4eC39HqLyjWDarjt'], ['TOKEN_HOST', 'hunter20241234'], ['TOKEN_NAME', 'tokenservice01-a1b2c3d4e5f6'], ['TOKEN_FILE', 'tokenservice01']] as const) expect([name, value, isSecretUnder(name, value)]).toEqual([name, value, true]);
    expect(isSecretUnder('LOG_NAME', 'a1b2c3d4e5f6')).toBe(false);
    for (const name of ['PASSENGER_API', 'BYPASS_CACHE', 'COMPASS_URL', 'PASS_THROUGH', 'PWD', 'OLDPWD']) expect([name, looksSecret(name)]).toEqual([name, false]);
    expect([interpolationValue('TOKEN_NAME', 'a1b2c3d4e5f6'), interpolationValue('TOKEN_NAME', 'orders'), interpolationValue('HOST_NAME', 'a1b2c3d4e5f6')]).toEqual([undefined, 'orders', 'a1b2c3d4e5f6']);
    expect(keptValue('WEBHOOK_URL','https://hooks.example.com/in')).toBeUndefined();
    expect(keptValue('ORDERS_URL', 'http://orders:3000')).toBe('http://orders:3000');
  });

  it('reads a port and a host', () => {
    expect(portOf('3000')).toBe(3000);
    expect(portOf(8080)).toBe(8080);
    expect(portOf('99999')).toBeUndefined();
    expect(portOf('abc')).toBeUndefined();
    expect(hostOf('http://Orders:3000/x')).toEqual({ host: 'orders:3000', hostname: 'orders' });
    expect(hostOf('arn:partition:queues:r:1:q')).toBeUndefined();
  });

  it('tells a host inside the project from a third party', () => {
    for (const host of ['localhost', '127.0.0.1', 'orders', '10.0.0.4', '172.20.0.2', 'orders.internal', 'orders.default.svc.cluster.local']) {
      expect(isInnerHost(host)).toBe(true);
    }
    for (const host of ['api.example.com', '8.8.8.8', '172.40.0.1']) expect(isInnerHost(host)).toBe(false);
    expect(innerServiceName('orders.default.svc.cluster.local')).toBe('orders');
    expect(innerServiceName('api.example.com')).toBeUndefined();
  });
});
