import { itemOf, levelOf, priceList } from '../api/shop';

export const Item = ({ id }: { id: string }) => (
  <section>
    <button onClick={() => itemOf(id)}>Open</button>
    <button onClick={() => levelOf(id)}>In stock</button>
    <button onClick={() => priceList()}>Prices</button>
  </section>
);
