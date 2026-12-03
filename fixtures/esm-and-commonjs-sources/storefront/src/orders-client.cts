// The orders service, called from a CommonJS module.
export async function recentOrders(): Promise<unknown> {
  const res = await fetch('http://localhost:4600/orders');
  return res.json();
}

export async function orderNow(order: unknown): Promise<unknown> {
  const res = await fetch('http://localhost:4600/orders', { method: 'POST', body: JSON.stringify(order) });
  return res.json();
}
