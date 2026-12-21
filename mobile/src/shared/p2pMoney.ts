// Money crosses the API in rupees. Use integer paise for all checkout arithmetic.
const paise = (rupees: number) => Math.round(rupees * 100);
export const subtotal = (price: number, qty: number) => paise(price) * qty / 100;
export const minimumUnits = (min: number, price: number) => Math.ceil(paise(min) / paise(price));
export const maximumUnits = (max: number, price: number) => Math.floor(paise(max) / paise(price));
export const inr = (amount: number) => {
  const value = paise(amount);
  const fraction = value % 100;
  return "₹" + Math.floor(value / 100).toLocaleString("en-IN") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "");
};
