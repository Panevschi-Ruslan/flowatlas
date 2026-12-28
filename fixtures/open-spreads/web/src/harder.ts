/** Generics whose argument has a way to go before it is in a field. One of each pair is wrong. */
import type { AxiosResponse } from 'axios';

const desk = import.meta.env.VITE_DESK_URL;

interface Box<T> {
  name: T;
  count: number;
}
interface Pair<A, B> {
  name: A;
  count: B;
}
/** Its parameters are in another order than those of what it extends. */
interface Swapped<B, A> extends Pair<A, B> {}
interface Turned<A, B> {
  item: Pair<B, A>;
}
interface Def<A, B = A> {
  name: A;
  note: B;
}
/** The method has a parameter of the same name, which is another. */
interface Shadow<T> {
  name: T;
  count: number;
  map<T>(each: T): T;
}
type BoxOf<T> = Box<T>;
type NumBox = Box<number>;
interface SubBad extends Box<number> {}
interface SubGood extends Box<string> {}
interface Counted<T> {
  name: string;
  counts: Record<string, T>;
}

export const swappedGood = (payload: Swapped<number, string>) => fetch(`${desk}/harder/swapped-good`, { method: 'POST', body: JSON.stringify(payload) });
export const swappedBad = (payload: Swapped<string, number>) => fetch(`${desk}/harder/swapped-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const turnedGood = (payload: Turned<number, string>) => fetch(`${desk}/harder/turned-good`, { method: 'POST', body: JSON.stringify(payload) });
export const turnedBad = (payload: Turned<string, number>) => fetch(`${desk}/harder/turned-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const defaultGood = (payload: Def<string>) => fetch(`${desk}/harder/default-good`, { method: 'POST', body: JSON.stringify(payload) });
export const defaultBad = (payload: Def<number>) => fetch(`${desk}/harder/default-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const shadowGood = (payload: Shadow<string>) => fetch(`${desk}/harder/shadow-good`, { method: 'POST', body: JSON.stringify(payload) });
export const shadowBad = (payload: Shadow<number>) => fetch(`${desk}/harder/shadow-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const aliasGood = (payload: BoxOf<string>) => fetch(`${desk}/harder/alias-good`, { method: 'POST', body: JSON.stringify(payload) });
export const aliasBad = (payload: BoxOf<number>) => fetch(`${desk}/harder/alias-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const aliasNumber = (payload: NumBox) => fetch(`${desk}/harder/alias-number`, { method: 'POST', body: JSON.stringify(payload) });
export const subGood = (payload: SubGood) => fetch(`${desk}/harder/sub-good`, { method: 'POST', body: JSON.stringify(payload) });
export const subBad = (payload: SubBad) => fetch(`${desk}/harder/sub-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const eitherBad = (payload: Box<number> | Box<string>) => fetch(`${desk}/harder/either-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const mixedBad = (payload: Box<string | number>) => fetch(`${desk}/harder/mixed-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const recordGood = (payload: Counted<string>) => fetch(`${desk}/harder/record-good`, { method: 'POST', body: JSON.stringify(payload) });
export const recordBad = (payload: Counted<number>) => fetch(`${desk}/harder/record-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const packageUnread = (payload: AxiosResponse<Box<number>>) => fetch(`${desk}/harder/package`, { method: 'POST', body: JSON.stringify(payload) });
