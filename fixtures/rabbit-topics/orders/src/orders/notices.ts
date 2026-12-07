/** The token the notices client is registered under. */
export const NOTICES = 'NOTICES';

export interface OrderEvent {
  orderId: string;
}

export interface Notice {
  orderId: string;
  text: string;
}
