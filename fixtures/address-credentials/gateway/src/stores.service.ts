import { Injectable } from '@nestjs/common';
import * as amqp from 'amqplib';
import Redis from 'ioredis';
import mongoose from 'mongoose';
import { Pool } from 'pg';
import { io } from 'socket.io-client';
import WebSocket from 'ws';

/** Brokers, stores and sockets opened at an address written in code. */
@Injectable()
export class StoresService {
  private readonly redis = new Redis('redis://user-redis:secret-redis@cache.example.test:6379/0');
  private readonly pool = new Pool({
    connectionString: process.env.DATABASE_URL ?? 'postgres://user-pg:secret-pg@db.example.test:5432/shop',
  });
  private readonly socket = io('ws://user-io:secret-io@orders.example.test/live');

  async read(): Promise<unknown> {
    await mongoose.connect('mongodb://user-mongoose:secret-mongoose@db1.example.test:27017,db2.example.test:27017/shop');
    const broker = await amqp.connect('amqp://user-amqp:secret-amqp@broker.example.test:5672');
    const channel = await broker.createChannel();
    channel.sendToQueue('orders-q', Buffer.from('{}'));
    await this.redis.publish('redis://user-channel:secret-channel@cache.example.test/orders', '{}');
    this.socket.emit('watch', { id: 1 });
    const live = new WebSocket('wss://user-ws:secret-ws@orders.example.test/live');
    live.send('{}');
    return this.pool.query('select id from items');
  }
}
