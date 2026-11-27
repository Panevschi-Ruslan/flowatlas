export interface OrderCreated {
  orderId: string;
  total: number;
}

export interface OrderShipped {
  orderId: string;
  carrier: string;
}

export interface PaymentRefunded {
  orderId: string;
  amount: number;
}
