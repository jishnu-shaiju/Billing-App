import bcrypt from 'bcryptjs'
import { validateNewPassword } from '@shop/core/passwordPolicy'
import { STAFF_PERMISSIONS } from '@shop/core/staffPermissions'
import { logActivity } from './activity'
import { bool, inTransaction, insertRow, ShopError, softDelete, updateRow, type Actor, type Ctx } from './context'
import { LoginThrottle } from './loginThrottle'

/*
 * Who may sign in. Passwords and PINs are stored only as bcrypt hashes
 * (bcryptjs). A password is for signing in; the PIN is for unlocking and for
 * changing who is at the phone, which must be quick.
 */

export type UserRole = 'Cashier' | 'Manager' | 'Admin'
export const USER_ROLES: readonly UserRole[] = ['Cashier', 'Manager', 'Admin']

export interface SignedInUser {
  id: string
  username: string
  fullName: string
  role: UserRole
  mustChangePassword: boolean
  hasPin: boolean
  permissions: string[]
}

export interface UserSummary extends SignedInUser {
  active: boolean
  notStaff: boolean
  lastLoginAt: string | null
}

const PASSWORD_COST = 10
// A 4 to 6 digit PIN cannot be protected by a slow hash (there are too few PINs), so it gets a quick one and the wrong-try limit does the protecting.
const PIN_COST = 4
const RECOVERY_KEY = 'auth.recoveryHash'
const RECOVERY_LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const WRONG = 'Wrong username or password.'

interface Row {
  id: string; username: string; password_hash: string; pin_hash: string | null; role: UserRole; full_name: string
  active: number; must_change_password: number; not_staff: number; last_login_at: string | null
}

export const pinError = (pin: unknown): string | null => (typeof pin === 'string' && /^\d{4,6}$/.test(pin) ? null : 'A PIN is 4 to 6 digits.')

function usernameError(username: string): string | null {
  if (!/^[a-z0-9._-]{3,30}$/i.test(username)) return 'A username is 3 to 30 letters, digits, dots, dashes or underscores.'
  return null
}

const actorOf = (user: { id: string; fullName: string }): Actor => ({ id: user.id, name: user.fullName })

export class Users {
  private readonly passwordTries: LoginThrottle
  private readonly pinTries: LoginThrottle
  private decoy: Promise<string> | null = null

  constructor(private readonly ctx: Ctx) {
    this.passwordTries = new LoginThrottle(() => ctx.now().getTime())
    this.pinTries = new LoginThrottle(() => ctx.now().getTime())
  }

  private async permissionsOf(ctx: Ctx, userId: string): Promise<string[]> {
    return (await ctx.db.all<{ permission: string }>('SELECT permission FROM user_permissions WHERE user_id = ? AND deleted_at IS NULL ORDER BY permission', [userId])).map((r) => r.permission)
  }

  private async summary(ctx: Ctx, row: Row): Promise<UserSummary> {
    return {
      id: row.id, username: row.username, fullName: row.full_name, role: row.role, mustChangePassword: row.must_change_password === 1, hasPin: row.pin_hash !== null,
      permissions: await this.permissionsOf(ctx, row.id), active: row.active === 1, notStaff: row.not_staff === 1, lastLoginAt: row.last_login_at,
    }
  }

  private row(ctx: Ctx, id: string): Promise<Row | undefined> {
    return ctx.db.get<Row>('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL', [id])
  }

  /** True until the first Admin has been made (the app then shows set-up instead of sign-in). */
  async needsSetup(): Promise<boolean> {
    return !(await this.ctx.db.get('SELECT 1 FROM users WHERE deleted_at IS NULL LIMIT 1'))
  }

  /**
   * First set-up: makes the Admin and returns a recovery code, shown once, to
   * be written down and kept away from the phone. It resets the Admin
   * password when that is forgotten.
   */
  async createFirstAdmin(input: { username: string; fullName: string; password: string }): Promise<{ user: SignedInUser; recoveryCode: string }> {
    return inTransaction(this.ctx, async (tx) => {
      if (await tx.db.get('SELECT 1 FROM users WHERE deleted_at IS NULL LIMIT 1')) throw new ShopError('This shop already has users. Sign in.')
      const id = await this.insertUser(tx, { ...input, role: 'Admin', mustChangePassword: false, notStaff: true })
      const recoveryCode = await this.newRecoveryCode(tx)
      const user = await this.summary(tx, (await this.row(tx, id)) as Row)
      await logActivity(tx, actorOf(user), 'users:firstAdmin', { id, username: user.username }, true)
      return { user, recoveryCode }
    })
  }

  private async newRecoveryCode(tx: Ctx): Promise<string> {
    const bytes = new Uint8Array(16)
    globalThis.crypto.getRandomValues(bytes)
    const letters = Array.from(bytes, (b) => RECOVERY_LETTERS[b % 32]).join('')
    const code = letters.replace(/(.{4})(?=.)/g, '$1-')
    const hash = await bcrypt.hash(letters, PASSWORD_COST)
    const existing = await tx.db.get<{ id: string }>('SELECT id FROM settings WHERE key = ? AND deleted_at IS NULL', [RECOVERY_KEY])
    if (existing) await updateRow(tx, 'settings', existing.id, { value: JSON.stringify(hash) })
    else await insertRow(tx, 'settings', { key: RECOVERY_KEY, value: JSON.stringify(hash) })
    return code
  }

  private async insertUser(tx: Ctx, input: { username: string; fullName: string; password: string; role: UserRole; mustChangePassword: boolean; notStaff?: boolean }): Promise<string> {
    const username = String(input.username ?? '').trim()
    const fullName = String(input.fullName ?? '').trim()
    const wrongName = usernameError(username)
    if (wrongName) throw new ShopError(wrongName)
    if (!fullName) throw new ShopError("Type the person's name.")
    if (!USER_ROLES.includes(input.role)) throw new ShopError('Choose a role.')
    const wrongPassword = validateNewPassword(input.password, username)
    if (wrongPassword) throw new ShopError(wrongPassword)
    if (await tx.db.get('SELECT 1 FROM users WHERE username = ? AND deleted_at IS NULL', [username])) throw new ShopError('The username "{username}" is taken.', { username })
    return insertRow(tx, 'users', {
      username, full_name: fullName, role: input.role, password_hash: await bcrypt.hash(input.password, PASSWORD_COST),
      must_change_password: bool(input.mustChangePassword), not_staff: bool(input.notStaff),
    })
  }

  /** Signs in with username and password. Five wrong tries lock the username for five minutes. */
  async signIn(username: string, password: string): Promise<SignedInUser> {
    const locked = this.passwordTries.check(username)
    if (locked) throw new ShopError(locked)
    const row = await this.ctx.db.get<Row>('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', [String(username ?? '').trim()])
    // The hash is checked even for an unknown name, so the time taken does not say whether the name exists.
    this.decoy ??= bcrypt.hash('no such user', PASSWORD_COST)
    const matches = (await bcrypt.compare(String(password ?? ''), row?.password_hash ?? (await this.decoy))) && row !== undefined
    if (!row || !matches || row.active !== 1) {
      const nowLocked = this.passwordTries.recordFailure(username)
      await logActivity(this.ctx, null, 'auth:loginFailed', { username: String(username ?? '').slice(0, 30), locked: nowLocked }, nowLocked)
      throw new ShopError(row && matches ? 'This login is switched off. Ask the Admin.' : WRONG)
    }
    this.passwordTries.recordSuccess(username)
    await this.ctx.db.run('UPDATE users SET last_login_at = ?, updated_at = ?, device_id = ? WHERE id = ?', [this.ctx.now().toISOString(), this.ctx.now().toISOString(), this.ctx.device.id, row.id])
    const user = await this.summary(this.ctx, row)
    await logActivity(this.ctx, actorOf(user), 'auth:login', { username: user.username })
    return user
  }

  /** Unlocks, or changes who is at the phone, with the person's PIN. */
  async signInWithPin(userId: string, pin: string): Promise<SignedInUser> {
    const locked = this.pinTries.check(userId)
    if (locked) throw new ShopError(locked)
    const row = await this.row(this.ctx, userId)
    if (!row || row.active !== 1 || !row.pin_hash) throw new ShopError('This person has no PIN. Sign in with the password.')
    if (pinError(pin) || !(await bcrypt.compare(pin, row.pin_hash))) {
      const nowLocked = this.pinTries.recordFailure(userId)
      await logActivity(this.ctx, null, 'auth:pinFailed', { userId, name: row.full_name, locked: nowLocked }, nowLocked)
      throw new ShopError('Wrong PIN.')
    }
    this.pinTries.recordSuccess(userId)
    const user = await this.summary(this.ctx, row)
    await logActivity(this.ctx, actorOf(user), 'auth:pinLogin', { username: user.username })
    return user
  }

  /** The people who can be chosen on the lock screen: active, with a PIN. */
  async switchList(): Promise<Array<{ id: string; fullName: string; role: UserRole }>> {
    return (await this.ctx.db.all<{ id: string; full_name: string; role: UserRole }>('SELECT id, full_name, role FROM users WHERE deleted_at IS NULL AND active = 1 AND pin_hash IS NOT NULL ORDER BY full_name')).map((r) => ({ id: r.id, fullName: r.full_name, role: r.role }))
  }

  /** A Manager or Admin (or someone with "Approve for others") approving on the spot with their own password. Returns who approved. */
  async approve(username: string, password: string, what: string): Promise<{ id: string; fullName: string }> {
    const locked = this.passwordTries.check(username)
    if (locked) throw new ShopError(locked)
    const row = await this.ctx.db.get<Row>('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL AND active = 1', [String(username ?? '').trim()])
    if (!row || !(await bcrypt.compare(String(password ?? ''), row.password_hash))) {
      this.passwordTries.recordFailure(username)
      throw new ShopError(WRONG)
    }
    this.passwordTries.recordSuccess(username)
    const may = row.role !== 'Cashier' || (await this.permissionsOf(this.ctx, row.id)).includes('approve')
    if (!may) throw new ShopError('This person cannot approve. Ask a Manager.')
    await logActivity(this.ctx, { id: row.id, name: row.full_name }, 'auth:approve', { what }, true)
    return { id: row.id, fullName: row.full_name }
  }

  async setPin(actor: Actor, userId: string, pin: string | null): Promise<void> {
    if (pin !== null) {
      const wrong = pinError(pin)
      if (wrong) throw new ShopError(wrong)
    }
    const hash = pin === null ? null : await bcrypt.hash(pin, PIN_COST)
    await inTransaction(this.ctx, async (tx) => {
      if (!(await updateRow(tx, 'users', userId, { pin_hash: hash }))) throw new ShopError('This user no longer exists.')
      await logActivity(tx, actor, pin === null ? 'users:removePin' : 'users:setPin', { userId }, true)
    })
  }

  /** The person changes their own password; they must know the current one. */
  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const row = await this.row(this.ctx, userId)
    if (!row || !(await bcrypt.compare(String(currentPassword ?? ''), row.password_hash))) throw new ShopError('The current password is wrong.')
    const wrong = validateNewPassword(newPassword, row.username, currentPassword)
    if (wrong) throw new ShopError(wrong)
    const hash = await bcrypt.hash(newPassword, PASSWORD_COST)
    await inTransaction(this.ctx, async (tx) => {
      await updateRow(tx, 'users', userId, { password_hash: hash, must_change_password: 0 })
      await logActivity(tx, { id: row.id, name: row.full_name }, 'auth:changePassword', undefined, true)
    })
  }

  /** An Admin gives a temporary password; the person must replace it at the next sign-in. */
  async resetPassword(actor: Actor, userId: string, temporaryPassword: string): Promise<void> {
    const row = await this.row(this.ctx, userId)
    if (!row) throw new ShopError('This user no longer exists.')
    const wrong = validateNewPassword(temporaryPassword, row.username)
    if (wrong) throw new ShopError(wrong)
    const hash = await bcrypt.hash(temporaryPassword, PASSWORD_COST)
    await inTransaction(this.ctx, async (tx) => {
      await updateRow(tx, 'users', userId, { password_hash: hash, must_change_password: 1 })
      await logActivity(tx, actor, 'users:resetPassword', { userId, username: row.username }, true)
    })
  }

  /** Forgotten Admin password: the recovery code from set-up sets a new password for an Admin, and a new code replaces the used one. */
  async recoverAdmin(recoveryCode: string, username: string, newPassword: string): Promise<{ recoveryCode: string }> {
    const locked = this.passwordTries.check('recovery')
    if (locked) throw new ShopError(locked)
    const saved = await this.ctx.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ? AND deleted_at IS NULL', [RECOVERY_KEY])
    const letters = String(recoveryCode ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
    if (!saved || !(await bcrypt.compare(letters, JSON.parse(saved.value) as string))) {
      const nowLocked = this.passwordTries.recordFailure('recovery')
      await logActivity(this.ctx, null, 'auth:recoveryFailed', { locked: nowLocked }, true)
      throw new ShopError('The recovery code is wrong.')
    }
    this.passwordTries.recordSuccess('recovery')
    const row = await this.ctx.db.get<Row>("SELECT * FROM users WHERE username = ? AND role = 'Admin' AND deleted_at IS NULL", [String(username ?? '').trim()])
    if (!row) throw new ShopError('There is no Admin with this username.')
    const wrong = validateNewPassword(newPassword, row.username)
    if (wrong) throw new ShopError(wrong)
    const hash = await bcrypt.hash(newPassword, PASSWORD_COST)
    return inTransaction(this.ctx, async (tx) => {
      await updateRow(tx, 'users', row.id, { password_hash: hash, must_change_password: 0, active: 1 })
      const next = await this.newRecoveryCode(tx)
      await logActivity(tx, { id: row.id, name: row.full_name }, 'auth:recovered', { username: row.username }, true)
      return { recoveryCode: next }
    })
  }

  async createUser(actor: Actor, input: { username: string; fullName: string; password: string; role: UserRole; notStaff?: boolean }): Promise<string> {
    return inTransaction(this.ctx, async (tx) => {
      const id = await this.insertUser(tx, { ...input, mustChangePassword: true })
      await logActivity(tx, actor, 'users:create', { id, username: input.username.trim(), role: input.role }, true)
      return id
    })
  }

  async listUsers(): Promise<UserSummary[]> {
    const rows = await this.ctx.db.all<Row>('SELECT * FROM users WHERE deleted_at IS NULL ORDER BY full_name')
    return Promise.all(rows.map((row) => this.summary(this.ctx, row)))
  }

  private async assertAnotherAdmin(tx: Ctx, exceptId: string): Promise<void> {
    if (!(await tx.db.get("SELECT 1 FROM users WHERE role = 'Admin' AND active = 1 AND deleted_at IS NULL AND id <> ?", [exceptId]))) throw new ShopError('The shop needs at least one working Admin.')
  }

  async setRole(actor: Actor, userId: string, role: UserRole): Promise<void> {
    if (!USER_ROLES.includes(role)) throw new ShopError('Choose a role.')
    await inTransaction(this.ctx, async (tx) => {
      const row = await this.row(tx, userId)
      if (!row) throw new ShopError('This user no longer exists.')
      if (row.role === 'Admin' && role !== 'Admin') await this.assertAnotherAdmin(tx, userId)
      await updateRow(tx, 'users', userId, { role })
      await logActivity(tx, actor, 'users:setRole', { userId, username: row.username, from: row.role, to: role }, true)
    })
  }

  async setActive(actor: Actor, userId: string, active: boolean): Promise<void> {
    await inTransaction(this.ctx, async (tx) => {
      const row = await this.row(tx, userId)
      if (!row) throw new ShopError('This user no longer exists.')
      if (!active && row.role === 'Admin') await this.assertAnotherAdmin(tx, userId)
      await updateRow(tx, 'users', userId, { active: bool(active) })
      await logActivity(tx, actor, active ? 'users:activate' : 'users:deactivate', { userId, username: row.username }, true)
    })
  }

  /** The extra permissions of one person, replacing what they had. Only the known ones are kept. */
  async setPermissions(actor: Actor, userId: string, permissions: readonly string[]): Promise<string[]> {
    // 'delivery' belongs to the delivery orders this app does not have.
    const known = new Set<string>(STAFF_PERMISSIONS.map((p) => p.key).filter((key) => key !== 'delivery'))
    const wanted = [...new Set(permissions.filter((p) => known.has(p)))].sort()
    return inTransaction(this.ctx, async (tx) => {
      if (!(await this.row(tx, userId))) throw new ShopError('This user no longer exists.')
      const current = await tx.db.all<{ id: string; permission: string }>('SELECT id, permission FROM user_permissions WHERE user_id = ? AND deleted_at IS NULL', [userId])
      for (const row of current) if (!wanted.includes(row.permission)) await softDelete(tx, 'user_permissions', row.id)
      for (const permission of wanted) if (!current.some((row) => row.permission === permission)) await insertRow(tx, 'user_permissions', { user_id: userId, permission })
      await logActivity(tx, actor, 'users:setPermissions', { userId, permissions: wanted }, true)
      return wanted
    })
  }
}
