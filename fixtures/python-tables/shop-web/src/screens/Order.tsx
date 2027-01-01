import { cancelOrder, orderOf, placeOrder, totals } from '../api/shop';

export const Order = ({ id }: { id: string }) => (
  <section>
    <button onClick={() => orderOf(id)}>Open</button>
    <button onClick={() => placeOrder({ note: '' })}>Place</button>
    <button onClick={() => cancelOrder(id)}>Cancel</button>
    <button onClick={() => totals()}>Totals</button>
  </section>
);
