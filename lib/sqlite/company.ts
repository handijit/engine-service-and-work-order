import { formatPhone } from "@handijitcom/tr";

/**
 * A phone as people read it ("0532 123 45 67", audit E23): the company's, a customer's on a list,
 * wherever it is shown or printed; a number that is not a Turkish one stays as typed, an empty
 * one is none.
 */
const readablePhone = (value: string | null): string | null =>
  value === null || value.trim() === ""
    ? null
    : (formatPhone(value) ?? value.trim());

export { readablePhone };
