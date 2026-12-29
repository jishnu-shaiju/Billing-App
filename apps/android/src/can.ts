import type { SignedInUser } from '@shop/data'

/** What a person may open. Managers and Admins may do all of these; a Cashier needs the extra permission. */
export type Permission = 'returns' | 'approve' | 'reports' | 'products' | 'stock' | 'suppliers' | 'customers' | 'offers' | 'employees'

export const can = (user: SignedInUser, what: Permission): boolean => user.role !== 'Cashier' || user.permissions.includes(what)
export const isAdmin = (user: SignedInUser): boolean => user.role === 'Admin'
export const isSeniorUser = (user: SignedInUser): boolean => can(user, 'approve')
