/** What a request carries where part of it is spread from something whose fields are not known, and where they are. */
import axios from 'axios';

const base = import.meta.env.VITE_DESK_URL;

interface Known {
  name: string;
  count: number;
}

interface Bag {
  [key: string]: unknown;
}

interface Both {
  [key: string]: unknown;
  name: string;
}

interface Extra {
  note?: string;
}

// Nothing is known of what is spread: what is not written is not missing.
export const fromObject = (payload: object) => fetch(`${base}/open/object`, { method: 'POST', body: JSON.stringify({ ...payload }) });
export const besideObject = (payload: object) => fetch(`${base}/open/beside-object`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const beforeObject = (payload: object) => fetch(`${base}/open/before-object`, { method: 'POST', body: JSON.stringify({ name: 'a', ...payload }) });
export const fromAny = (payload: any) => fetch(`${base}/open/any`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const fromUnknown = (payload: unknown) => fetch(`${base}/open/unknown`, { method: 'POST', body: JSON.stringify({ ...(payload as {}), name: 'a' }) });
export const fromRecord = (payload: Record<string, unknown>) => fetch(`${base}/open/record`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const fromBag = (payload: Bag) => fetch(`${base}/open/bag`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const fromParameter = <T extends object>(payload: T) => fetch(`${base}/open/parameter`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const fromUnion = (payload: Extra | object) => fetch(`${base}/open/union`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const fromAssign = (payload: object) => fetch(`${base}/open/assign`, { method: 'POST', body: JSON.stringify(Object.assign({}, payload, { name: 'a' })) });
export const fromRest = ({ id, ...rest }: { id: string; [key: string]: unknown }) => fetch(`${base}/open/rest?id=${id}`, { method: 'POST', body: JSON.stringify({ ...rest, name: 'a' }) });
export const byName = (payload: object) => {
  const body = { ...payload, name: 'a' };
  return fetch(`${base}/open/by-name`, { method: 'POST', body: JSON.stringify(body) });
};
export const throughName = (payload: object) => {
  const part = { ...payload };
  return fetch(`${base}/open/through-name`, { method: 'POST', body: JSON.stringify({ ...part, name: 'a' }) });
};
export const inside = (payload: object) => fetch(`${base}/open/inside`, { method: 'POST', body: JSON.stringify({ item: { ...payload, name: 'a' } }) });
export const perhaps = (payload: object, isOn: boolean) => fetch(`${base}/open/perhaps`, { method: 'POST', body: JSON.stringify({ name: 'a', ...(isOn ? payload : {}) }) });
export const declared = (payload: Bag & { name: string }) => fetch(`${base}/open/declared`, { method: 'POST', body: JSON.stringify(payload) });
export const replaced = (payload: object) => fetch(`${base}/open/replaced`, { method: 'POST', body: JSON.stringify({ name: 1, ...payload }) });
export const replacedAssign = (payload: object) => fetch(`${base}/open/replaced-assign`, { method: 'POST', body: JSON.stringify(Object.assign({ name: 1 }, payload)) });
export const both = (payload: Both) => fetch(`${base}/open/both`, { method: 'POST', body: JSON.stringify(payload) });

// A field that is written with another type is wrong whatever stands beside it.
export const wrongAfter = (payload: object) => fetch(`${base}/wrong/after`, { method: 'POST', body: JSON.stringify({ ...payload, name: 1 }) });
export const wrongInside = (payload: object) => fetch(`${base}/wrong/inside`, { method: 'POST', body: JSON.stringify({ item: { ...payload, name: 1 } }) });
export const wrongRecord = (payload: Record<string, unknown>) => fetch(`${base}/wrong/record`, { method: 'POST', body: JSON.stringify({ ...payload, name: 1 }) });
export const wrongParameter = <T extends object>(payload: T) => fetch(`${base}/wrong/parameter`, { method: 'POST', body: JSON.stringify({ ...payload, name: 1 }) });
export const wrongAssign = (payload: object) => fetch(`${base}/wrong/assign`, { method: 'POST', body: JSON.stringify(Object.assign({}, payload, { name: 1 })) });

// All of what is spread is known: what is not there is missing.
export const known = (payload: Known) => fetch(`${base}/known/all`, { method: 'POST', body: JSON.stringify({ ...payload }) });
export const knownPart = (payload: { name: string }) => fetch(`${base}/known/part`, { method: 'POST', body: JSON.stringify({ ...payload }) });
export const knownExtra = (payload: Extra) => fetch(`${base}/known/extra`, { method: 'POST', body: JSON.stringify({ ...payload, name: 'a' }) });
export const knownPerhaps = (isOn: boolean) => fetch(`${base}/known/perhaps`, { method: 'POST', body: JSON.stringify({ name: 'a', ...(isOn ? { note: 'b' } : {}) }) });
export const knownAssign = (payload: { name: string }) => fetch(`${base}/known/assign`, { method: 'POST', body: JSON.stringify(Object.assign({}, payload, { note: 'a' })) });
export const knownReplaced = (payload: { name: string }) => fetch(`${base}/known/replaced`, { method: 'POST', body: JSON.stringify(Object.assign({ name: 1 }, payload)) });
export const knownRest =({ count, ...rest }: Known) => fetch(`${base}/known/rest?count=${count}`, { method: 'POST', body: JSON.stringify({ ...rest }) });

/** What is answered: the screen reads two fields. */
export const answered = () => axios.get<Known>(`${base}/answers/open`);
export const answeredWrong = () => axios.get<Known>(`${base}/answers/wrong`);
export const answeredPart = () => axios.get<Known>(`${base}/answers/part`);
export const answeredLater = () => axios.get<Known>(`${base}/answers/later`);
