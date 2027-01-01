/**
 * What a known package may send to another service of the project, unseen while
 * it is not installed (R265).
 *
 * Asked of a package nobody installed and only of one a call or an injected
 * client points into. A package not here may send anything: a company's own
 * client is named by nobody, so leaving one out costs a line and putting a
 * wrong one in hides a caller. What belongs here is a package that is known
 * to stay in its process, to talk to a host of its own or to a store, or to be
 * read by its import whether it is there or not.
 *
 * Here and not in the core, which names no technology (I1).
 */

/** How one service reaches another: it asks it, or it sends a message the other takes. */
export type Reaching = 'request' | 'message';

type Sends = ReadonlySet<Reaching>;

const EITHER: Sends = new Set<Reaching>(['request', 'message']);
const REQUESTS: Sends = new Set<Reaching>(['request']);
const MESSAGES: Sends = new Set<Reaching>(['message']);
const NOTHING: Sends = new Set<Reaching>();

/** Packages by what they send; a name that ends in `/` is every package of that scope, and a package's own name comes before its scope. */
const GROUPS: ReadonlyArray<readonly [Sends, readonly string[]]> = [
  // Clients of requests, and what passes a request on.
  [REQUESTS, ['axios', 'cross-fetch', 'got', 'http', 'https', 'ky', 'needle', 'node-fetch', 'ofetch', 'request', 'request-promise', 'superagent', 'undici', 'wretch']],
  [REQUESTS, ['@fastify/http-proxy', '@fastify/reply-from', '@nestjs/axios', '@nestjs/terminus', 'http-proxy', 'http-proxy-middleware']],
  // Within a scope below, what still reaches a service of the project and is read by nobody.
  [MESSAGES, ['@azure/event-hubs', '@azure/eventgrid', '@azure/service-bus', '@azure/storage-queue', '@azure/web-pubsub', '@google-cloud/pubsub']],
  [EITHER, ['@aws-sdk/client-apigatewaymanagementapi', '@aws-sdk/client-batch', '@aws-sdk/client-ecs', '@aws-sdk/client-iot-data-plane', '@aws-sdk/client-pipes', '@aws-sdk/client-scheduler']],
  [EITHER, ['@google-cloud/eventarc-publishing', '@google-cloud/functions', '@google-cloud/run', '@google-cloud/scheduler', '@google-cloud/tasks', '@google-cloud/workflows']],
  [EITHER, ['@nestjs/microservices']],

  // Read by their import, installed or not: what they send is in the graph, and a send that was not read has a row of its own.
  [NOTHING, ['@apollo/client', '@urql/core', 'apollo-angular', 'graphql-request']],
  [NOTHING, ['@golevelup/nestjs-rabbitmq', 'amqp-connection-manager', 'amqplib', 'ioredis', 'kafkajs', 'mqtt', 'nats', 'redis']],
  [NOTHING, ['bull', 'bullmq', 'socket.io', 'socket.io-client']],
  // SQS, SNS, EventBridge, Kinesis, Lambda and Step Functions are read so; the rest of the scope is of a service AWS runs.
  [NOTHING, ['@aws-sdk/', 'aws-sdk', '@aws-crypto/', '@smithy/', 'aws-lambda']],

  // A service with a host of its own.
  [NOTHING, ['@anthropic-ai/', '@azure/', '@google-cloud/', '@octokit/', '@opentelemetry/', '@sendgrid/', '@sentry/', '@slack/']],
  [NOTHING, ['cloudinary', 'dd-trace', 'firebase-admin', 'google-auth-library', 'googleapis', 'newrelic', 'nodemailer', 'openai', 'postmark', 'resend', 'stripe', 'telegraf', 'twilio', 'web-push']],

  // The server's side of a request, and what stands before it.
  [NOTHING, ['@fastify/', '@nestjs/', 'express', 'fastify', 'gatsby', 'koa', 'next']],
  [NOTHING, ['body-parser', 'compression', 'cookie-parser', 'cors', 'express-rate-limit', 'express-session', 'helmet', 'morgan', 'multer', 'nestjs-cls', 'nestjs-i18n', 'swagger-ui-express']],
  // What draws a screen.
  [NOTHING, ['@angular/', 'react', 'react-dom', 'react-router', 'react-router-dom', 'svelte', 'vue']],

  // What keeps data, and what searches it.
  [NOTHING, ['@clickhouse/', '@elastic/', '@mikro-orm/', '@opensearch-project/', '@prisma/']],
  [NOTHING, ['better-sqlite3', 'cassandra-driver', 'drizzle-orm', 'knex', 'kysely', 'mongodb', 'mongoose', 'mssql', 'mysql', 'mysql2', 'neo4j-driver', 'oracledb', 'pg', 'pg-promise', 'postgres', 'sequelize', 'sqlite3', 'typeorm']],
  [NOTHING, ['algoliasearch', 'cache-manager', 'keyv', 'lru-cache', 'meilisearch', 'memcached', 'minio', 'node-cache', 'typesense']],

  // What works on values in place.
  [NOTHING, ['@types/', '@sinclair/typebox', 'ajv', 'class-transformer', 'class-validator', 'joi', 'valibot', 'validator', 'yup', 'zod']],
  [NOTHING, ['bignumber.js', 'big.js', 'date-fns', 'date-fns-tz', 'dayjs', 'decimal.js', 'luxon', 'moment', 'moment-timezone', 'ms', 'semver']],
  [NOTHING, ['async', 'deepmerge', 'eventemitter2', 'eventemitter3', 'fp-ts', 'i18next', 'immer', 'immutable', 'inversify', 'lodash', 'lodash-es', 'nanoid', 'p-limit', 'p-queue', 'p-retry', 'ramda', 'reflect-metadata', 'rxjs', 'slugify', 'ts-pattern', 'tslib', 'ulid', 'uuid']],
  [NOTHING, ['cheerio', 'csv-parse', 'csv-stringify', 'fast-xml-parser', 'form-data', 'fs-extra', 'handlebars', 'js-yaml', 'jsdom', 'marked', 'mime-types', 'papaparse', 'qs', 'query-string', 'sanitize-html', 'xml2js', 'yaml']],
  [NOTHING, ['chalk', 'commander', 'dotenv', 'yargs']],
  // Secrets and signatures.
  [NOTHING, ['argon2', 'bcrypt', 'bcryptjs', 'crypto-js', 'jose', 'jsonwebtoken', 'otplib', 'passport', 'passport-jwt', 'passport-local']],
  // Images, documents and archives.
  [NOTHING, ['archiver', 'canvas', 'exceljs', 'jimp', 'jszip', 'pdf-lib', 'pdfkit', 'qrcode', 'sharp', 'xlsx']],
  // Logs and metrics.
  [NOTHING, ['@willsoto/nestjs-prometheus', 'bunyan', 'debug', 'hot-shots', 'log4js', 'loglevel', 'nest-winston', 'nestjs-pino', 'pino', 'pino-http', 'prom-client', 'signale', 'winston']],
  // Tests, which reach a service no more than the code they test does.
  [NOTHING, ['@faker-js/', '@golevelup/ts-jest', '@jest/', '@testcontainers/', '@testing-library/', 'chai', 'jest', 'jest-mock-extended', 'mocha', 'mongodb-memory-server', 'nock', 'sinon', 'supertest', 'testcontainers', 'ts-mockito', 'vitest']],
];

const SENT_BY: ReadonlyMap<string, Sends> = new Map(GROUPS.flatMap(([sends, names]) => names.map((name) => [name, sends] as const)));

/** The scope a package is of, with its slash, or its own name where it has none. */
const scopeOf = (name: string): string => /^@[^/]+\//.exec(name)?.[0] ?? name;

/** What a package may send to another service while it is not installed: either, where nobody knows it. */
export const sentBy = (name: string): ReadonlySet<Reaching> => SENT_BY.get(name) ?? SENT_BY.get(scopeOf(name)) ?? EITHER;
