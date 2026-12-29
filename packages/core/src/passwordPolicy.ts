export const MIN_PASSWORD_LENGTH = 8

/** Passwords that were shipped with the app or are trivially guessable. */
const BLOCKED_PASSWORDS = new Set(['admin123', 'manager123', 'cashier123', 'password', 'password1', '12345678', 'qwerty123'])

/**
 * Returns null when the password is acceptable, otherwise a message for the user.
 * Used by both the main process (enforced) and the renderer (early feedback).
 */
export function validateNewPassword(newPassword: unknown, username?: string, currentPassword?: string): string | null {
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
  }
  if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return 'Password must contain at least one letter and one number.'
  }
  if (BLOCKED_PASSWORDS.has(newPassword.toLowerCase())) {
    return 'This password is too common. Choose a different one.'
  }
  if (username && username.trim().length >= 3 && newPassword.toLowerCase().includes(username.trim().toLowerCase())) {
    return 'Password must not contain the username.'
  }
  if (currentPassword !== undefined && newPassword === currentPassword) {
    return 'New password must be different from the current password.'
  }
  return null
}
