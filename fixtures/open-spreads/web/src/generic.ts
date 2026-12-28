/** Helpers that send what they are handed, or ask for what they are told to: what `T` is, is said by who calls them. */
import axios from 'axios';

const base = import.meta.env.VITE_DESK_URL;

interface Named {
  name: string;
}

// Nothing is said of `T`: nothing is claimed of the body.
export const plain = <T>(payload: T) => fetch(`${base}/generic/plain`, { method: 'POST', body: JSON.stringify(payload) });
export const spread = <T>(payload: T) => fetch(`${base}/generic/spread`, { method: 'POST', body: JSON.stringify({ ...payload }) });
export const anyObject = <T extends object>(payload: T) => fetch(`${base}/generic/object`, { method: 'POST', body: JSON.stringify({ ...payload }) });
export const inside = <T>(payload: T) => fetch(`${base}/generic/inside`, { method: 'POST', body: JSON.stringify({ item: payload }) });
export const list = <T>(payload: T[]) => fetch(`${base}/generic/list`, { method: 'POST', body: JSON.stringify(payload) });
export const partial = <T>(payload: Partial<T>) => fetch(`${base}/generic/partial`, { method: 'POST', body: JSON.stringify(payload) });
export const condition = <T>(payload: T extends string ? { a: string } : { b: string }) => fetch(`${base}/generic/condition`, { method: 'POST', body: JSON.stringify(payload) });
export const key = <T>(name: keyof T) => fetch(`${base}/generic/key`, { method: 'POST', body: JSON.stringify({ name, count: 1 }) });

export class Sender<T> {
  send(payload: T) {
    return fetch(`${base}/generic/class`, { method: 'POST', body: JSON.stringify(payload) });
  }
}

// The constraint names a field: that one is there, and there may be more.
export const named = <T extends Named>(payload: T) => fetch(`${base}/generic/named`, { method: 'POST', body: JSON.stringify(payload) });
export const namedPartial = <T extends { name: number }>(payload: Partial<T>) => fetch(`${base}/generic/named-partial`, { method: 'POST', body: JSON.stringify(payload) });
export const wrong = <T extends { name: number }>(payload: T) => fetch(`${base}/generic/wrong`, { method: 'POST', body: JSON.stringify({ ...payload }) });

// `Pick` names every field there is.
export const picked = <T extends Named>(payload: Pick<T, 'name'>) => fetch(`${base}/generic/picked`, { method: 'POST', body: JSON.stringify(payload) });

/** What is answered is what the caller of this says. */
export const load = <T>(): Promise<{ data: T }> => axios.get<T>(`${base}/answers/generic`);
