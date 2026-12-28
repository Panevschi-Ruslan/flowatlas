import axios from 'axios';
import ky from 'ky';
import { ofetch } from 'ofetch';

const BASE = 'http://user-web-constant:secret-web-constant@orders.example.test';

const api = axios.create({ baseURL: 'http://user-web-axios:secret-web-axios@orders.example.test' });
const kyApi = ky.create({ prefixUrl: 'http://user-web-ky:secret-web-ky@orders.example.test' });
const ofetchApi = ofetch.create({ baseURL: 'http://user-web-ofetch:secret-web-ofetch@orders.example.test' });

export const Items = ({ id, base }: { id: string; base: string }) => {
  const literal = () => fetch('http://user-web-literal:secret-web-literal@orders.example.test/literal');
  const constant = () => fetch(`${BASE}/constant`);
  const item = () => fetch(`http://user-web-hole:${base}@orders.example.test/items/${id}`);
  const defaulted = () => fetch(`${import.meta.env.VITE_ORDERS ?? 'http://user-web-default:secret-web-default@orders.example.test'}/defaulted`);
  const patch = () => api.patch('/screen', { name: 'pen' });
  const patchKy = () => kyApi.patch('screen');
  const patchOfetch = () => ofetchApi('/screen', { method: 'PATCH' });
  const built = () => fetch(new URL('/built', 'http://user-web-built:secret-web-built@orders.example.test'));
  const slash = () => fetch('http://user-web-slash:secret-web-sl/ash@orders.example.test/literal');
  const chosen = () => fetch(base + 'http://user-web-row:secret-web-row@orders.example.test'.slice(1));
  const live = () => {
    const stream = new EventSource('http://user-web-sse:secret-web-sse@orders.example.test/live');
    stream.onmessage = (event) => console.log(event.data);
    const socket = new WebSocket('ws://user-web-ws:secret-web-ws@orders.example.test/live');
    socket.onmessage = (event) => console.log(event.data);
  };
  return (
    <section>
      <button onClick={literal}>Literal</button>
      <button onClick={constant}>Constant</button>
      <button onClick={item}>Item</button>
      <button onClick={defaulted}>Defaulted</button>
      <button onClick={patch}>Patch</button>
      <button onClick={patchKy}>Patch with ky</button>
      <button onClick={patchOfetch}>Patch with ofetch</button>
      <button onClick={built}>Built</button>
      <button onClick={slash}>Slash</button>
      <button onClick={chosen}>Chosen</button>
      <button onClick={live}>Live</button>
    </section>
  );
};
