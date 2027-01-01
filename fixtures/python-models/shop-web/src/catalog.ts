/** Every request here agrees with what the catalog takes and gives. */
import axios from 'axios';

const base = import.meta.env.VITE_CATALOG_URL;

interface Product {
  sku: string;
  stock: number;
  tags: string[];
}

export const needsWithDefault = (body: { sku: string }) => axios.post<Product>(`${base}/needs/default`, body);
export const needsNullable = (body: { text: string | null }) => axios.post<{ text: string | null }>(`${base}/needs/nullable`, body);
export const needsClosed = (body: { sku: string }) => axios.post(`${base}/needs/closed`, body);

export const namesAlias = (body: { unitPrice: number }) => axios.post<{ unitPrice: number }>(`${base}/names/alias`, body);
export const namesValidation = (body: { price: number }) => axios.post<{ unit_price: number }>(`${base}/names/validation`, body);
export const namesSerialization = (body: { unit_price: number }) => axios.post<{ price: number }>(`${base}/names/serialization`, body);
export const namesExcluded = (body: { sku: string; supplier: string }) => axios.post<{ sku: string }>(`${base}/names/excluded`, body);
export const namesCamel = (body: { unitPrice: number; soldOut: boolean }) => axios.post<{ unitPrice: number; soldOut: boolean }>(`${base}/names/camel`, body);
export const namesComputed = (body: { uni: number }) => axios.post<{ uni: number }>(`${base}/names/computed`, body);
export const namesEither = (body: { unit_price: number }) => axios.post(`${base}/names/either`, body);
export const namesSeveral = (body: { cost: number }) => axios.post(`${base}/names/several`, body);
export const namesInside = (body: { sku: string; prices: number[] }) => axios.post(`${base}/names/inside`, body);
export const namesSource = () => axios.get<{ unit_price: number }>(`${base}/names/source`);

interface Text {
  id: string;
  contact: string;
  page: string;
  code: string;
  raw: string;
}

interface Numbers {
  stock: number;
  weight: number;
  rank: number;
}

interface Counts {
  by_store: Record<string, number>;
}

interface Many {
  tags: string[];
  colours: string[];
  sizes: number[];
  ranks: number[];
}

interface Choice {
  size: 's' | 'm';
  colour: 'red' | 'blue';
}

interface Union {
  parent: number | null;
  title: string | null;
  stock: number;
}

interface Open {
  extra: string;
  thing: number;
  vector: number[];
}

export const valuesText = (body: Text) => axios.post<Text>(`${base}/values/text`, body);
export const valuesNumber = (body: Numbers) => axios.post<Numbers>(`${base}/values/number`, body);
export const valuesExact = (body: { stock: number }) => axios.post(`${base}/values/exact`, body);
export const valuesSwitch = (body: { on_sale: boolean }) => axios.post<{ on_sale: boolean }>(`${base}/values/switch`, body);
export const valuesMoment = (body: { made_at: Date; sold_on: string }) => axios.post<{ made_at: string; sold_on: string }>(`${base}/values/moment`, body);
export const valuesSpan = (body: { opens: string; lasts: string }) => axios.post<{ opens: string; lasts: string }>(`${base}/values/span`, body);
export const valuesPrice = (body: { amount: number | string }) => axios.post<{ amount: string }>(`${base}/values/price`, body);
export const valuesMany = (body: Many) => axios.post<Many>(`${base}/values/many`, body);
export const valuesCounts = (body: Counts) => axios.post<Counts>(`${base}/values/counts`, body);
export const valuesChoice = (body: Choice) => axios.post<Choice>(`${base}/values/choice`, body);
export const valuesUnion = (body: Union) => axios.post<Union>(`${base}/values/union`, body);
export const valuesOpen = (body: Open) => axios.post<Open>(`${base}/values/open`, body);
export const valuesPrepared = (body: { stock: string; rank: string }) => axios.post<{ stock: number; rank: number }>(`${base}/values/prepared`, body);
export const valuesWritten = () => axios.get<{ made_at: number; rank: string }>(`${base}/values/written`);

interface Child {
  id: number;
  name: number;
  colour: string;
}

export const classesInherited = (body: Child) => axios.post<Child>(`${base}/classes/inherited`, body);
export const classesComputed = (body: { stock: number }) => axios.post<{ stock: number; doubled: number }>(`${base}/classes/computed`, body);
export const classesGeneric = () => axios.get<{ items: Product[]; total: number }>(`${base}/classes/generic`);
export const classesRoot = (body: { sku: string }[]) => axios.post<Product[]>(`${base}/classes/root`, body);
export const classesDataclass = (body: { x: number }) => axios.post<{ x: number; y: number }>(`${base}/classes/dataclass`, body);
export const classesTypedDict = (body: { size: number }) => axios.post<{ size: number; colour?: string }>(`${base}/classes/typed-dict`, body);
export const classesTable = (body: { name: string }) => axios.post<{ id: number | null; name: string }>(`${base}/classes/table`, body);
export const classesNamesake = (body: { title: string }) => axios.post<{ title: string }>(`${base}/classes/namesake`, body);

export const bodiesTwo = (body: { product: { sku: string }; remark: { text: string | null } }) => axios.post(`${base}/bodies/two`, body);
export const bodiesEmbedded = (body: { product: { sku: string } }) => axios.post(`${base}/bodies/embedded`, body);
export const bodiesBeside = (shelf: number, body: { sku: string }) => axios.post(`${base}/bodies/beside/${shelf}`, body);
export const bodiesForm = (body: { name: string }) => axios.post(`${base}/bodies/form`, body);

export const answersModel = () => axios.get<Product>(`${base}/answers/model`);
export const answersNoModel = () => axios.get<{ sku: string }>(`${base}/answers/no-model`);
export const answersResponse = () => axios.get<{ sku: string }>(`${base}/answers/response`);
export const answersMade = () => axios.get<{ sku: string }>(`${base}/answers/made`);
export const answersUnset = () => axios.get<{ sku: string; note?: string | null; inStock?: number }>(`${base}/answers/unset`);
export const answersWithoutNone = () => axios.get<{ sku: string; note?: string; inStock: number }>(`${base}/answers/without-none`);
export const answersWithout = () => axios.get<{ sku: string; inStock: number }>(`${base}/answers/without`);
export const answersOnly = () => axios.get<{ sku: string }>(`${base}/answers/only`);
