/** Every request here differs from what the stock service takes and gives. */
import axios from 'axios';

const base = process.env.STOCK_URL;

interface OtherCase {
  unit_price: number;
  sold_out: boolean;
}

export const nullable = (body: { text: { en: string } }) => axios.post<{ text: string }>(`${base}/nullable`, body);
export const needed = (body: { note: string }) => axios.post<{ text: string }>(`${base}/needed`, body);
export const either = (body: { price: number }) => axios.post(`${base}/either`, body);
export const pascal = (body: OtherCase) => axios.post<OtherCase>(`${base}/pascal`, body);
export const camel = (body: OtherCase) => axios.post<OtherCase>(`${base}/camel`, body);
export const offer = () => axios.get<{ amount: string; lasts: string }>(`${base}/offer`);
export const text = (body: { name: number }) => axios.post(`${base}/text`, body);
export const prepared = (body: { price: number }) => axios.post<{ stock: string }>(`${base}/prepared`, body);
export const closed = (body: { sku: string; note: string }) => axios.post(`${base}/closed`, body);
export const generic = () => axios.get<{ items: string[] }>(`${base}/generic`);
