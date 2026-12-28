/** Every request here agrees with what the stock service takes and gives. */
import axios from 'axios';

const base = import.meta.env.VITE_STOCK_URL;

interface Pascal {
  UnitPrice: number;
  SoldOut: boolean;
}

interface Camel {
  unitPrice: number;
  soldOut: boolean;
}

export const nullable = (body: Record<never, never>) => axios.post<{ text: string | null }>(`${base}/nullable`, body);
export const needed = (body: { text: string | null }) => axios.post<{ text: string | null }>(`${base}/needed`, body);
export const either = (body: { unit_price: number }) => axios.post(`${base}/either`, body);
export const pascal = (body: Pascal) => axios.post<Pascal>(`${base}/pascal`, body);
export const camel = (body: Camel) => axios.post<Camel>(`${base}/camel`, body);
export const offer = () => axios.get<{ amount: number; lasts: number }>(`${base}/offer`);
export const text = (body: { name: string }) => axios.post(`${base}/text`, body);
export const prepared = (body: { stock: string }) => axios.post<{ stock: number }>(`${base}/prepared`, body);
export const closed = (body: { sku: string }) => axios.post(`${base}/closed`, body);
export const generic = () => axios.get<{ items: { name: string }[] }>(`${base}/generic`);
