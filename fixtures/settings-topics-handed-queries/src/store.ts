import { Pool } from 'pg';
import { MongoClient } from 'mongodb';

const pool = new Pool({ connectionString: 'postgres://localhost/shop' });
const mongo = new MongoClient('mongodb://localhost');

export async function listOrders() {
  const client = await pool.connect();
  try {
    return await client.query('select id, total from orders');
  } finally {
    client.release();
  }
}

export async function listCarts() {
  return mongo.db('shop').collection('carts').find({}).toArray();
}

export async function saveItem(item: { sku: string }) {
  const db = mongo.db('shop');
  const items = db.collection('items');
  return items.insertOne(item);
}
