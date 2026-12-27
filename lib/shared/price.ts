/** A price with its VAT without it (`Price4`); a card's price on a job or a quote priced net. */
const withoutVat = (price: number, vatRate: number): number =>
  Math.round((price * 10_000) / (10_000 + vatRate));

export { withoutVat };
