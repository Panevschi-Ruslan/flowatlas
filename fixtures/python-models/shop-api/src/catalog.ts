/** Every request here differs from what the catalog takes and gives. */
import axios from 'axios';

const base = process.env.CATALOG_URL;

export const needsWithDefault = (body: { stock: number }) => axios.post<{ sku: string; price: number }>(`${base}/needs/default`, body);
export const needsNullable = (body: { note: string }) => axios.post<{ text: string }>(`${base}/needs/nullable`, body);
export const needsClosed = (body: { sku: string; note: string }) => axios.post(`${base}/needs/closed`, body);

export const namesAlias = (body: { unit_price: number }) => axios.post<{ unit_price: number }>(`${base}/names/alias`, body);
export const namesValidation = (body: { unit_price: number }) => axios.post<{ price: number }>(`${base}/names/validation`, body);
export const namesSerialization = (body: { price: number }) => axios.post<{ unit_price: number }>(`${base}/names/serialization`, body);
export const namesExcluded = (body: { sku: string }) => axios.post<{ sku: string; supplier: string }>(`${base}/names/excluded`, body);
export const namesCamel = (body: { unit_price: number; sold_out: boolean }) => axios.post<{ unit_price: number; sold_out: boolean }>(`${base}/names/camel`, body);
export const namesComputed = (body: { unit_price: number }) => axios.post<{ unit_price: number }>(`${base}/names/computed`, body);
export const namesEither = (body: { price: number }) => axios.post(`${base}/names/either`, body);
export const namesSeveral = (body: { unit_price: number }) => axios.post(`${base}/names/several`, body);
export const namesInside = (body: { prices: number[] }) => axios.post(`${base}/names/inside`, body);
export const namesSource = () => axios.get<{ unitPrice: number }>(`${base}/names/source`);

interface TextSent {
  id: { value: string };
  contact: string;
  page: string;
  code: string;
  raw: string;
}

interface TextRead {
  id: number;
  contact: string;
  page: string;
  code: string;
  raw: string;
}

interface NumbersSent {
  stock: string;
  weight: { grams: number };
  rank: number;
}

interface NumbersRead {
  stock: string;
  weight: number;
  rank: number;
}

interface Counts {
  by_store: Record<string, string>;
}

interface ManySent {
  tags: string;
  colours: string[];
  sizes: string[];
  ranks: number[];
}

interface ManyRead {
  tags: string[];
  colours: string;
  sizes: number[];
  ranks: number[];
}

export const valuesText = (body: TextSent) => axios.post<TextRead>(`${base}/values/text`, body);
export const valuesNumber = (body: NumbersSent) => axios.post<NumbersRead>(`${base}/values/number`, body);
export const valuesExact = (body: { stock: string }) => axios.post(`${base}/values/exact`, body);
export const valuesSwitch = (body: { on_sale: string }) => axios.post<{ on_sale: string }>(`${base}/values/switch`, body);
export const valuesMoment = (body: { made_at: boolean; sold_on: number }) => axios.post<{ made_at: number; sold_on: string }>(`${base}/values/moment`, body);
export const valuesSpan = (body: { opens: string; lasts: boolean }) => axios.post<{ opens: string; lasts: number }>(`${base}/values/span`, body);
export const valuesPrice = (body: { amount: boolean }) => axios.post<{ amount: number }>(`${base}/values/price`, body);
export const valuesMany = (body: ManySent) => axios.post<ManyRead>(`${base}/values/many`, body);
export const valuesCounts = (body: Counts) => axios.post<Counts>(`${base}/values/counts`, body);
export const valuesChoice = (body: { size: 's' | 'xl'; colour: 'red' | 'green' }) => axios.post<{ size: 's'; colour: 'red' }>(`${base}/values/choice`, body);
export const valuesUnion = (body: { parent: number; title: string; stock: number | null }) => axios.post<{ parent: number; title: string | null; stock: number }>(`${base}/values/union`, body);
export const valuesOpen = (body: { extra: string; thing: number }) => axios.post<{ extra: string; price: number }>(`${base}/values/open`, body);
export const valuesPrepared = (body: { rank: string }) => axios.post<{ stock: string; rank: number }>(`${base}/values/prepared`, body);
export const valuesWritten = () => axios.get<{ made_at: string; rank: string }>(`${base}/values/written`);

export const classesInherited = (body: { id: number; name: { first: string }; colour: string; limit: number }) =>
  axios.post<{ id: number; name: string; _seen: number }>(`${base}/classes/inherited`, body);
export const classesComputed = (body: { stock: number; doubled: number }) => axios.post<{ stock: number; doubled: string }>(`${base}/classes/computed`, body);
export const classesGeneric = () => axios.get<{ items: { sku: number }[]; total: number }>(`${base}/classes/generic`);
export const classesRoot = (body: { stock: number }[]) => axios.post<{ root: { sku: string }[] }>(`${base}/classes/root`, body);
export const classesDataclass = (body: { y: number }) => axios.post<{ x: number; z: number }>(`${base}/classes/dataclass`, body);
export const classesTypedDict = (body: { colour: string }) => axios.post<{ size: number; colour: string }>(`${base}/classes/typed-dict`, body);
export const classesTable = (body: { id: number }) => axios.post<{ id: number; name: string }>(`${base}/classes/table`, body);
export const classesNamesake = (body: { sku: string }) => axios.post<{ sku: string }>(`${base}/classes/namesake`, body);

export const bodiesTwo = (body: { sku: string; text: string }) => axios.post(`${base}/bodies/two`, body);
export const bodiesEmbedded = (body: { sku: string }) => axios.post(`${base}/bodies/embedded`, body);
export const bodiesBeside = (shelf: number, body: { shelf_id: number }) => axios.post(`${base}/bodies/beside/${shelf}`, body);
export const bodiesForm = (body: { title: string }) => axios.post(`${base}/bodies/form`, body);

export const answersModel = () => axios.get<{ text: string | null }>(`${base}/answers/model`);
export const answersNoModel = () => axios.get<{ title: string }>(`${base}/answers/no-model`);
export const answersResponse = () => axios.get<{ title: string }>(`${base}/answers/response`);
export const answersMade = () => axios.get<{ title: string }>(`${base}/answers/made`);
export const answersUnset = () => axios.get<{ sku: string; note: string | null; inStock: number }>(`${base}/answers/unset`);
export const answersWithoutNone = () => axios.get<{ sku: string; note: string; inStock: number }>(`${base}/answers/without-none`);
export const answersWithout = () => axios.get<{ sku: string; note: string | null }>(`${base}/answers/without`);
export const answersOnly = () => axios.get<{ sku: string; inStock: number }>(`${base}/answers/only`);
