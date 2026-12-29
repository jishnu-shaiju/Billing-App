/*
 * How numbers are stored. Money is whole paise and quantities are whole
 * thousandths (1 g of a Kg product), so that adding up many rows in SQL gives
 * an exact answer. The rules in packages/core work in rupees and units; these
 * convert at the edge of the data layer.
 */

export const toPaise = (rupees: number): number => Math.round(Number(rupees) * 100)
export const fromPaise = (paise: number): number => Math.round(Number(paise)) / 100

export const toMilli = (quantity: number): number => Math.round(Number(quantity) * 1000)
export const fromMilli = (milli: number): number => Math.round(Number(milli)) / 1000
