export const orderOf = async (id: string) => {
  const answer = await fetch(`http://catalog:8000/orders/${id}`);
  return answer.json();
};

export const placeOrder = async (order: { note: string }) => {
  const answer = await fetch('http://catalog:8000/orders', { method: 'POST', body: JSON.stringify(order) });
  return answer.json();
};

export const cancelOrder = async (id: string) => {
  await fetch(`http://catalog:8000/orders/${id}`, { method: 'DELETE' });
};

export const totals = async () => {
  const answer = await fetch('http://catalog:8000/reports/totals');
  return answer.json();
};
