export const itemOf = async (id: string) => {
  const answer = await fetch(`http://catalog:8000/items/${id}`);
  return answer.json();
};

export const addItem = async (title: string) => {
  await fetch('http://catalog:8000/items', { method: 'POST', body: JSON.stringify({ title }) });
};

export const readmeOf = async () => {
  // Two segments, taken by the one parameter that takes slashes.
  const answer = await fetch('http://catalog:8000/files/a/b.txt');
  return answer.text();
};

/** No route answers this one. */
export const missing = async () => {
  await fetch('http://catalog:8000/missing');
};
