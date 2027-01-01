/** The addresses come out of a list of what is stored: the configuration says whose they are. */
export const scoreOf = async (scorers: { address: string }[], sku: string): Promise<unknown> => {
  for (const { address: url } of scorers) {
    const response = await fetch(`${url}/predict`, { method: 'POST', body: JSON.stringify({ sku }) });
    if (response.ok) return response.json();
  }
  return null;
};

/** The address is what the request says, and the configuration says nothing of it: `scoring` is named in the row. */
export const modelsOf = async (address: string): Promise<unknown> => (await fetch(new URL('/models', address))).json();
