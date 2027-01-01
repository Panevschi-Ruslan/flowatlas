import { describe, expect, it } from 'vitest';
import { sentBy } from './packages-that-send.js';

const of = (name: string): string => [...sentBy(name)].join(' and ');

describe('what a package that is not installed may send to another service (R265)', () => {
  it('is nothing for one with a host of its own, a store, a middleware, or what works in place', () => {
    const silent = {
      'a host of its own': ['stripe', 'twilio', 'openai', 'nodemailer', 'firebase-admin', '@sentry/node', '@opentelemetry/api', '@google-cloud/storage', '@azure/storage-blob'],
      aws: ['@aws-sdk/client-s3', '@aws-sdk/client-ses', '@aws-sdk/lib-dynamodb', '@aws-sdk/s3-request-presigner'],
      nest: ['@nestjs/config', '@nestjs/cqrs', '@nestjs/graphql', '@nestjs/websockets', '@nestjs/typeorm'],
      middleware: ['helmet', 'cookie-parser', 'compression', 'multer', 'cors', 'morgan'],
      stores: ['@elastic/elasticsearch', 'cassandra-driver', 'neo4j-driver', 'pg', '@prisma/client'],
      values: ['semver', 'qs', 'decimal.js', 'moment-timezone', 'lodash', '@types/node'],
      'secrets and images': ['argon2', 'jose', 'sharp'],
      'logs and metrics': ['loglevel', 'prom-client', 'winston'],
      'what stays in its process': ['async', 'eventemitter3', 'form-data', 'fs-extra', 'i18next', 'inversify', 'jsdom', 'nestjs-cls', 'nestjs-i18n', 'signale', 'swagger-ui-express', 'ts-pattern'],
      bots: ['telegraf'],
      tests: ['jest', 'vitest', 'supertest', '@faker-js/faker'],
    };
    for (const [group, names] of Object.entries(silent)) for (const name of names) expect(of(name), `${group}: ${name}`).toBe('');
  });

  it('is nothing for one that is read by its import, installed or not', () => {
    const read = ['@aws-sdk/client-sqs', '@aws-sdk/client-sns', '@aws-sdk/client-eventbridge', '@aws-sdk/client-kinesis', '@aws-sdk/client-lambda', '@aws-sdk/client-sfn', 'aws-sdk', 'kafkajs', 'bullmq', '@nestjs/bullmq'];
    for (const name of read) expect(of(name), name).toBe('');
  });

  it('is what the package sends where that is known, whatever its scope is', () => {
    for (const name of ['axios', '@nestjs/axios', '@nestjs/terminus', 'http-proxy-middleware', '@fastify/http-proxy']) expect(of(name), name).toBe('request');
    for (const name of ['@google-cloud/pubsub', '@azure/service-bus']) expect(of(name), name).toBe('message');
    for (const name of ['@nestjs/microservices', '@google-cloud/tasks', '@aws-sdk/client-scheduler', '@aws-sdk/client-iot-data-plane']) expect(of(name), name).toBe('request and message');
  });

  it('is either for a package nobody knows, and for one named much like a known one', () => {
    for (const name of ['@acme/orders-client', 'orders-sdk', 'stripe-orders', '@acme/stripe', '@nestjsx/crud-request', 'sentry']) expect(of(name), name).toBe('request and message');
  });
});
