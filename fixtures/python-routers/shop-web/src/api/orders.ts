export const loadOrder = async (id: number) => {
  const response = await fetch(`/api/orders/${id}`);
  return response.json();
};

export const placeOrder = async (item: string) => {
  const response = await fetch('/api/orders', { method: 'POST', body: JSON.stringify({ item }) });
  return response.json();
};

/** The order's lines, by a router inside the router of the orders. */
export const loadLines = async (id: number) => {
  const response = await fetch(`/api/orders/${id}/lines`);
  return response.json();
};

export const loadItems = async () => {
  const response = await fetch('/v2/items');
  return response.json();
};

/** On a router nothing includes: nobody answers. */
export const loadDrafts = async () => {
  const response = await fetch('/drafts');
  return response.json();
};
