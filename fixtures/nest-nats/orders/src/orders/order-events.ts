/** The token the NATS client is registered and injected under. */
export const ORDER_EVENTS = 'ORDER_EVENTS';

export interface OrderCreated {
  orderId: string;
  region: string;
  total: number;
}

export interface OrderShipped {
  orderId: string;
  carrier: string;
}

export interface OrderCancelled {
  orderId: string;
}

export interface QuoteRequest {
  orderId: string;
}

export interface PaymentCaptured {
  orderId: string;
  amount: number;
}
