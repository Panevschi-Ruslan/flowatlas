import { useEffect, useState } from 'react';
import { loadDrafts, loadItems, loadLines, loadOrder, placeOrder } from '../api/orders';

export const Orders = ({ id }: { id: number }) => {
  const [order, setOrder] = useState<unknown>(null);
  useEffect(() => {
    void loadOrder(id).then(setOrder);
    void loadLines(id);
    void loadItems();
    void loadDrafts();
  }, [id]);
  return <button onClick={() => void placeOrder('tea')}>{JSON.stringify(order)}</button>;
};
