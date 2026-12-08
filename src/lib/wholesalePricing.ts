// The two Santa María 20 L wholesale products have a minimum of three
// units per product. Prepaid withdrawals and other negotiated products retain
// their existing logic. The actual prices remain configurable in the database.
const MINIMUM_THREE_PRODUCTS = new Set([
  'e76d995c-66eb-4eba-a5a9-43006e071563',
  'c5bf3e3b-949b-4ad3-8d24-3e4423ded0e0',
]);
export function allowsCustomerWholesalePrice(customerType: string | null | undefined, productId: string, quantity: number): boolean {
  return customerType !== 'mayorista' || !MINIMUM_THREE_PRODUCTS.has(productId) || quantity >= 3;
}
