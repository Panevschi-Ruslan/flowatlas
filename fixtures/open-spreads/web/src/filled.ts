/** Types with an argument, and types of the platform, which are no type parameters. One of each pair is wrong. */
import axios from 'axios';

const desk = import.meta.env.VITE_DESK_URL;
const shelf = import.meta.env.VITE_SHELF_URL;

interface Good {
  name: string;
  count: number;
}
interface Bad {
  name: number;
  count: number;
}
interface Box<T = string> {
  name: T;
  count: number;
}
interface Holder<T> {
  item: T;
}
interface Page<T> {
  items: T[];
}
class Crate<T> {
  name!: T;
  count!: number;
}
interface Tree<T> {
  name: T;
  count: number;
  children: Tree<T>[];
}
/** Its parameter has the name of a type of the platform. */
interface Failure<Error> {
  name: string;
  error: Error;
}

export const boxGood = (payload: Box<string>) => fetch(`${desk}/filled/box-good`, { method: 'POST', body: JSON.stringify(payload) });
export const boxBad = (payload: Box<number>) => fetch(`${desk}/filled/box-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const boxDefault = (payload: Box) => fetch(`${desk}/filled/box-default`, { method: 'POST', body: JSON.stringify(payload) });
export const boxInside = (payload: { item: Box<number> }) => fetch(`${desk}/filled/box-inside`, { method: 'POST', body: JSON.stringify(payload) });
export const holderGood = (payload: Holder<Good>) => fetch(`${desk}/filled/holder-good`, { method: 'POST', body: JSON.stringify(payload) });
export const holderBad = (payload: Holder<Bad>) => fetch(`${desk}/filled/holder-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const pageGood = (payload: Page<Good>) => fetch(`${desk}/filled/page-good`, { method: 'POST', body: JSON.stringify(payload) });
export const pageBad = (payload: Page<Bad>) => fetch(`${desk}/filled/page-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const crateGood = (payload: Crate<string>) => fetch(`${desk}/filled/crate-good`, { method: 'POST', body: JSON.stringify(payload) });
export const crateBad = (payload: Crate<number>) => fetch(`${desk}/filled/crate-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const treeGood = (payload: Tree<string>) => fetch(`${desk}/filled/tree-good`, { method: 'POST', body: JSON.stringify(payload) });
export const treeBad = (payload: Tree<number>) => fetch(`${desk}/filled/tree-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const boxUnfilled = <T>(payload: Box<T>) => fetch(`${desk}/filled/box-unfilled`, { method: 'POST', body: JSON.stringify(payload) });
export const failureGood = (payload: Failure<string>) => fetch(`${desk}/filled/failure-good`, { method: 'POST', body: JSON.stringify(payload) });

export const errorBad = (error: Error) => fetch(`${desk}/platform/error`, { method: 'POST', body: JSON.stringify({ name: 'a', error }) });
export const errorsBad = (errors: Error[]) => fetch(`${desk}/platform/errors`, { method: 'POST', body: JSON.stringify({ errors }) });
export const errorAlone = (error: Error) => fetch(`${desk}/platform/alone`, { method: 'POST', body: JSON.stringify(error) });
export const urlGood = (error: URL) => fetch(`${desk}/platform/url`, { method: 'POST', body: JSON.stringify({ name: 'a', error }) });
export const numberBad = <T extends number>(name: T) => fetch(`${desk}/platform/number`, { method: 'POST', body: JSON.stringify({ name, count: 1 }) });
export const numberGood = <T extends number>(count: T) => fetch(`${desk}/platform/number-good`, { method: 'POST', body: JSON.stringify({ name: 'a', count }) });

export const answeredGood = () => axios.get<Good>(`${desk}/filled/answers-good`);
export const answeredBad = () => axios.get<Good>(`${desk}/filled/answers-bad`);
export const answeredPageGood = () => axios.get<Page<Good>>(`${desk}/filled/answers-page-good`);
export const answeredPageBad = () => axios.get<Page<Good>>(`${desk}/filled/answers-page-bad`);
export const answeredError = () => axios.get<{ error: string }>(`${desk}/platform/answers`);

// The same to a server of another language.
export const shelfPlain = <T>(payload: T) => fetch(`${shelf}/things/plain`, { method: 'POST', body: JSON.stringify({ ...payload }) });
export const shelfNamed = <T extends { name: number }>(payload: T) => fetch(`${shelf}/things/named`, { method: 'POST', body: JSON.stringify(payload) });
export const shelfBoxGood = (payload: Box<string>) => fetch(`${shelf}/things/box-good`, { method: 'POST', body: JSON.stringify(payload) });
export const shelfBoxBad = (payload: Box<number[]>) => fetch(`${shelf}/things/box-bad`, { method: 'POST', body: JSON.stringify(payload) });
export const shelfErrorBad = (error: Error) => fetch(`${shelf}/things/error`, { method: 'POST', body: JSON.stringify({ name: 'a', error }) });
export const shelfUrlGood = (error: URL) => fetch(`${shelf}/things/url`, { method: 'POST', body: JSON.stringify({ name: 'a', error }) });
export const shelfPageGood = () => axios.get<Page<Good>>(`${shelf}/things/page-good`);
export const shelfPageBad = () => axios.get<Page<Bad>>(`${shelf}/things/page-bad`);
