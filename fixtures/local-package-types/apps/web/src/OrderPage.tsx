import type { CreateOrder } from '@shop/contracts';
import type { Item } from '@shop/contracts/catalog';

const base = import.meta.env.VITE_API_URL;

export const placeOrder = (order: CreateOrder): Promise<Response> =>
  fetch(`${base}/orders`, { method: 'POST', body: JSON.stringify(order) });

export const askForRefund = (orderId: string): Promise<Response> =>
  fetch(`${base}/refunds`, { method: 'POST', body: JSON.stringify({ orderId }) });

export const reserve = (item: Item): Promise<Response> =>
  fetch(`${base}/reservations`, { method: 'POST', body: JSON.stringify(item) });

export const OrderPage = ({ order, item }: { order: CreateOrder; item: Item }) => (
  <>
    <button onClick={() => void placeOrder(order)}>Order</button>
    <button onClick={() => void askForRefund('a')}>Refund</button>
    <button onClick={() => void reserve(item)}>Reserve</button>
  </>
);
