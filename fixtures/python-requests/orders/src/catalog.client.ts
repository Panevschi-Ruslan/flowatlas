export interface Item {
  sku: string;
  title: string;
}

/** `catalog` by the name the compose file gives it, on the port its image's command listens on. */
export const itemOf = async (sku: string): Promise<Item> => {
  const response = await fetch(`http://catalog:80/items/${sku}`);
  return (await response.json()) as Item;
};
