/**
 * Locks a username for a while after repeated failed logins, so passwords
 * cannot be guessed by trying many in a row. State is kept in memory: a
 * restart clears it, which is acceptable for one phone: closing the app is slower than waiting.
 */
export const MAX_FAILED_ATTEMPTS = 5
export const LOCKOUT_MS = 5 * 60 * 1000

interface AttemptState {
  failures: number
  lockedUntil: number
}

export class LoginThrottle {
  private readonly attempts = new Map<string, AttemptState>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxFailures = MAX_FAILED_ATTEMPTS,
    private readonly lockoutMs = LOCKOUT_MS,
  ) {}

  private key(username: unknown): string {
    return String(username ?? '').trim().toLowerCase()
  }

  /** Error message when the username is currently locked, otherwise null. */
  check(username: unknown): string | null {
    const state = this.attempts.get(this.key(username))
    if (!state || state.lockedUntil <= this.now()) return null
    const minutes = Math.ceil((state.lockedUntil - this.now()) / 60000)
    return `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
  }

  /** Records a failure; returns true when this failure locked the account. */
  recordFailure(username: unknown): boolean {
    const key = this.key(username)
    const state = this.attempts.get(key)
    // A lock that has expired starts a fresh count.
    const failures = state && state.lockedUntil <= this.now() && state.lockedUntil !== 0 ? 1 : (state?.failures ?? 0) + 1
    if (failures >= this.maxFailures) {
      this.attempts.set(key, { failures: 0, lockedUntil: this.now() + this.lockoutMs })
      return true
    }
    this.attempts.set(key, { failures, lockedUntil: 0 })
    return false
  }

  recordSuccess(username: unknown): void {
    this.attempts.delete(this.key(username))
  }
}
