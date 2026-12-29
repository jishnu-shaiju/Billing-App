import { describe, expect, it } from 'vitest'
import { buyerTax, customerGstinForSave } from '../src/b2b'

const KERALA = '32ABCDE1234F1Z9'
const TAMIL_NADU = '33AAACB1234C1ZM'

describe('buyerTax', () => {
  it('a customer with a valid GSTIN gets place of supply and address', () => {
    expect(buyerTax({ gstNumber: ' 32abcde1234f1z9 ', address: 'MG Road', city: 'Kochi', state: 'Kerala', zipCode: '682001' }, '33AAACB1234C1ZM')).toEqual({
      gstin: KERALA, placeOfSupply: 'Kerala (32)', stateCode: '32', address: 'MG Road, Kochi, Kerala, 682001', interState: true,
    })
  })
  it('same state as the shop is not inter-state; no shop GSTIN means not known', () => {
    expect(buyerTax({ gstNumber: TAMIL_NADU }, TAMIL_NADU)?.interState).toBe(false)
    expect(buyerTax({ gstNumber: TAMIL_NADU }, '')?.interState).toBe(false)
  })
  it('no GSTIN, a wrong one, or no customer: not a B2B bill', () => {
    expect(buyerTax({ gstNumber: '' })).toBeNull()
    expect(buyerTax({ gstNumber: '32ABCDE1234F1Z5' })).toBeNull() // wrong check character
    expect(buyerTax(null)).toBeNull()
  })
})

describe('customerGstinForSave', () => {
  it('normalises a valid GSTIN, keeps empty as null, refuses a wrong one', () => {
    expect(customerGstinForSave('32 abcde 1234 f1z9')).toBe(KERALA)
    expect(customerGstinForSave('  ')).toBeNull()
    expect(() => customerGstinForSave('32ABCDE1234F1Z5')).toThrow(/^Customer GST number: /)
  })
})
