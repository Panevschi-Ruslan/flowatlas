export const itemOf = async (id: string) => {
  const answer = await fetch(`http://catalog:8000/items/${id}`);
  return answer.json();
};

export const priceList = async () => {
  const answer = await fetch('http://catalog:8000/exports/prices');
  return answer.text();
};

export const levelOf = async (id: string) => {
  const answer = await fetch(`http://stock:8000/levels/${id}`);
  return answer.json();
};
