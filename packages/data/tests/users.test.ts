import { describe, expect, it } from 'vitest'
import { searchActivity, shopContext, Users, type Actor, type Ctx } from '../src/index'
import { freshDatabase } from './helpers'

const PASSWORD = 'shop-owner-77'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const users = new Users(ctx)
  const first = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: PASSWORD })
  const admin: Actor = { id: first.user.id, name: first.user.fullName }
  return { ctx, users, admin, first, wait: (ms: number) => { clock += ms } }
}

describe('first set-up', () => {
  it('makes the Admin once and gives a recovery code', async () => {
    const ctx = shopContext(await freshDatabase())
    const users = new Users(ctx)
    expect(await users.needsSetup()).toBe(true)
    const { user, recoveryCode } = await users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: PASSWORD })
    expect(user).toMatchObject({ username: 'sneha', role: 'Admin', mustChangePassword: false, hasPin: false, permissions: [] })
    expect(recoveryCode).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/)
    expect(await users.needsSetup()).toBe(false)
    await expect(users.createFirstAdmin({ username: 'other', fullName: 'Other', password: PASSWORD })).rejects.toThrow(/already has users/)
  })

  it('stores neither the password nor the recovery code as written', async () => {
    const { ctx, first } = await shop()
    const dump = JSON.stringify([await ctx.db.all('SELECT * FROM users'), await ctx.db.all('SELECT * FROM settings'), await ctx.db.all('SELECT * FROM activity_logs')])
    expect(dump).not.toContain(PASSWORD)
    expect(dump).not.toContain(first.recoveryCode)
    expect(dump).not.toContain(first.recoveryCode.replace(/-/g, ''))
    expect(dump).toContain('$2')
  })

  it('refuses a weak password, a bad username and a missing name', async () => {
    const users = new Users(shopContext(await freshDatabase()))
    await expect(users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'short1' })).rejects.toThrow(/at least 8/)
    await expect(users.createFirstAdmin({ username: 'sneha', fullName: 'Sneha', password: 'sneha12345' })).rejects.toThrow(/must not contain the username/)
    await expect(users.createFirstAdmin({ username: 'a b', fullName: 'Sneha', password: PASSWORD })).rejects.toThrow(/username is/)
    await expect(users.createFirstAdmin({ username: 'sneha', fullName: ' ', password: PASSWORD })).rejects.toThrow(/name/)
    expect(await users.needsSetup()).toBe(true)
  })
})

describe('signing in', () => {
  it('accepts the right password, whatever the capitals of the username, and notes the time', async () => {
    const { users, ctx } = await shop()
    expect(await users.signIn('SNEHA', PASSWORD)).toMatchObject({ username: 'sneha', role: 'Admin' })
    expect((await users.listUsers())[0].lastLoginAt).not.toBeNull()
    expect((await searchActivity(ctx, { area: 'auth:login' }))).toHaveLength(1)
  })

  it('gives the same message for a wrong password and an unknown name, and logs the try', async () => {
    const { users, ctx } = await shop()
    await expect(users.signIn('sneha', 'wrong-pass-1')).rejects.toThrow('Wrong username or password.')
    await expect(users.signIn('nobody', PASSWORD)).rejects.toThrow('Wrong username or password.')
    expect(await searchActivity(ctx, { area: 'auth:loginFailed' })).toHaveLength(2)
  })

  it('locks a username for five minutes after five wrong tries', async () => {
    const { users, wait } = await shop()
    for (let i = 0; i < 5; i += 1) await expect(users.signIn('sneha', 'wrong-pass-1')).rejects.toThrow(/Wrong/)
    await expect(users.signIn('sneha', PASSWORD)).rejects.toThrow(/Too many failed attempts/)
    wait(5 * 60 * 1000 + 1)
    expect(await users.signIn('sneha', PASSWORD)).toMatchObject({ username: 'sneha' })
  })

  it('refuses a login that is switched off', async () => {
    const { users, admin } = await shop()
    const id = await users.createUser(admin, { username: 'binu', fullName: 'Binu', password: 'temp-pass-1', role: 'Cashier' })
    await users.setActive(admin, id, false)
    await expect(users.signIn('binu', 'temp-pass-1')).rejects.toThrow(/switched off/)
  })
})

describe('PIN', () => {
  it('unlocks with the PIN and lists who can be switched to', async () => {
    const { users, admin, first } = await shop()
    expect(await users.switchList()).toEqual([])
    await users.setPin(admin, first.user.id, '4821')
    expect(await users.switchList()).toEqual([{ id: first.user.id, fullName: 'Sneha', role: 'Admin' }])
    expect(await users.signInWithPin(first.user.id, '4821')).toMatchObject({ username: 'sneha', hasPin: true })
    await expect(users.signInWithPin(first.user.id, '0000')).rejects.toThrow('Wrong PIN.')
  })

  it('takes only 4 to 6 digits and can be removed', async () => {
    const { users, admin, first } = await shop()
    await expect(users.setPin(admin, first.user.id, '12')).rejects.toThrow(/4 to 6 digits/)
    await expect(users.setPin(admin, first.user.id, 'abcd')).rejects.toThrow(/4 to 6 digits/)
    await users.setPin(admin, first.user.id, '123456')
    await users.setPin(admin, first.user.id, null)
    await expect(users.signInWithPin(first.user.id, '123456')).rejects.toThrow(/no PIN/)
  })

  it('locks after five wrong PINs, while the password still works', async () => {
    const { users, admin, first } = await shop()
    await users.setPin(admin, first.user.id, '4821')
    for (let i = 0; i < 5; i += 1) await expect(users.signInWithPin(first.user.id, '1111')).rejects.toThrow('Wrong PIN.')
    await expect(users.signInWithPin(first.user.id, '4821')).rejects.toThrow(/Too many/)
    expect(await users.signIn('sneha', PASSWORD)).toMatchObject({ username: 'sneha' })
  })
})

describe('passwords', () => {
  it('makes a new user change the starting password, and checks the current one', async () => {
    const { users, admin } = await shop()
    const id = await users.createUser(admin, { username: 'binu', fullName: 'Binu', password: 'temp-pass-1', role: 'Cashier' })
    expect((await users.signIn('binu', 'temp-pass-1')).mustChangePassword).toBe(true)
    await expect(users.changePassword(id, 'not-it-123', 'new-pass-22')).rejects.toThrow(/current password is wrong/)
    await expect(users.changePassword(id, 'temp-pass-1', 'temp-pass-1')).rejects.toThrow(/different/)
    await users.changePassword(id, 'temp-pass-1', 'new-pass-22')
    expect((await users.signIn('binu', 'new-pass-22')).mustChangePassword).toBe(false)
    await expect(users.createUser(admin, { username: 'BINU', fullName: 'Other', password: 'temp-pass-1', role: 'Cashier' })).rejects.toThrow(/taken/)
  })

  it('lets an Admin give a temporary password', async () => {
    const { users, admin } = await shop()
    const id = await users.createUser(admin, { username: 'binu', fullName: 'Binu', password: 'temp-pass-1', role: 'Manager' })
    await users.changePassword(id, 'temp-pass-1', 'new-pass-22')
    await users.resetPassword(admin, id, 'again-temp-3')
    await expect(users.signIn('binu', 'new-pass-22')).rejects.toThrow(/Wrong/)
    expect((await users.signIn('binu', 'again-temp-3')).mustChangePassword).toBe(true)
  })

  it('resets a forgotten Admin password with the recovery code, which then changes', async () => {
    const { users, first } = await shop()
    await expect(users.recoverAdmin('AAAA-BBBB-CCCC-DDDD', 'sneha', 'brand-new-88')).rejects.toThrow(/recovery code is wrong/)
    const typed = first.recoveryCode.toLowerCase().replace(/-/g, ' ')
    const { recoveryCode: next } = await users.recoverAdmin(typed, 'sneha', 'brand-new-88')
    expect(await users.signIn('sneha', 'brand-new-88')).toMatchObject({ role: 'Admin' })
    expect(next).not.toBe(first.recoveryCode)
    await expect(users.recoverAdmin(first.recoveryCode, 'sneha', 'another-one-9')).rejects.toThrow(/wrong/)
    await users.recoverAdmin(next, 'sneha', 'another-one-9')
  })

  it('uses the recovery code only for an Admin', async () => {
    const { users, admin, first } = await shop()
    await users.createUser(admin, { username: 'binu', fullName: 'Binu', password: 'temp-pass-1', role: 'Cashier' })
    await expect(users.recoverAdmin(first.recoveryCode, 'binu', 'brand-new-88')).rejects.toThrow(/no Admin/)
  })
})

describe('roles, permissions and approvals', () => {
  it('never leaves the shop without a working Admin', async () => {
    const { users, admin, first } = await shop()
    await expect(users.setRole(admin, first.user.id, 'Manager')).rejects.toThrow(/at least one working Admin/)
    await expect(users.setActive(admin, first.user.id, false)).rejects.toThrow(/at least one working Admin/)
    const second = await users.createUser(admin, { username: 'owner2', fullName: 'Second owner', password: 'temp-pass-1', role: 'Admin' })
    await users.setRole(admin, first.user.id, 'Manager')
    await expect(users.setActive(admin, second, false)).rejects.toThrow(/at least one/)
  })

  it('keeps only known extra permissions, and not the delivery one', async () => {
    const { users, admin } = await shop()
    const id = await users.createUser(admin, { username: 'binu', fullName: 'Binu', password: 'temp-pass-1', role: 'Cashier' })
    expect(await users.setPermissions(admin, id, ['returns', 'stock', 'delivery', 'made-up', 'returns'])).toEqual(['returns', 'stock'])
    expect(await users.setPermissions(admin, id, ['stock', 'approve'])).toEqual(['approve', 'stock'])
    expect((await users.signIn('binu', 'temp-pass-1')).permissions).toEqual(['approve', 'stock'])
  })

  it('lets a Manager, an Admin or someone with "Approve for others" approve with their password', async () => {
    const { users, admin, ctx } = await shop()
    const cashier = await users.createUser(admin, { username: 'binu', fullName: 'Binu', password: 'temp-pass-1', role: 'Cashier' })
    await users.createUser(admin, { username: 'maya', fullName: 'Maya', password: 'temp-pass-2', role: 'Manager' })
    await expect(users.approve('binu', 'temp-pass-1', 'discount 15%')).rejects.toThrow(/cannot approve/)
    await expect(users.approve('maya', 'wrong-pass-1', 'discount 15%')).rejects.toThrow(/Wrong/)
    expect(await users.approve('maya', 'temp-pass-2', 'discount 15%')).toMatchObject({ fullName: 'Maya' })
    await users.setPermissions(admin, cashier, ['approve'])
    expect(await users.approve('binu', 'temp-pass-1', 'discount 15%')).toMatchObject({ fullName: 'Binu' })
    expect((await searchActivity(ctx, { area: 'auth:approve' }))[0]).toMatchObject({ userName: 'Binu', important: true, details: { what: 'discount 15%' } })
  })
})
