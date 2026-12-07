/** What `order.placed` carries, as billing reads it. */
export interface OrderPlaced {
  orderId: string;
  total: number;
}

export const charge = async (order: OrderPlaced): Promise<void> => {
  void order.total;
};
