import { addItem, itemOf, missing, readmeOf } from '../api/catalog';

export const ItemPanel = ({ id }: { id: string }) => (
  <section>
    <button onClick={() => itemOf(id)}>Open</button>
    <button onClick={() => addItem('A chair')}>Add</button>
    <button onClick={() => readmeOf()}>Read</button>
    <button onClick={() => missing()}>Nowhere</button>
  </section>
);
