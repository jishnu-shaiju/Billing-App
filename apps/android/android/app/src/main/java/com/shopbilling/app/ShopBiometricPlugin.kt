package com.shopbilling.app

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Fingerprint (or face) as a quick way to confirm "it is me" (androidx.biometric).
 *
 * It only answers yes or no: no key is tied to the fingerprint and nothing
 * is decrypted by it. The PIN and password stay the real check; there is no
 * fall-back to the phone's screen lock here.
 */
@CapacitorPlugin(name = "ShopBiometric")
class ShopBiometricPlugin : Plugin() {
    /** The strongest kind this phone can use now, or 0 with the reason why not. */
    private fun usable(): Pair<Int, String> {
        val manager = BiometricManager.from(context)
        if (manager.canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS) return BIOMETRIC_STRONG to "ok"
        return when (manager.canAuthenticate(BIOMETRIC_WEAK)) {
            BiometricManager.BIOMETRIC_SUCCESS -> BIOMETRIC_WEAK to "ok"
            BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> 0 to "none_enrolled"
            BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> 0 to "no_hardware"
            BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED -> 0 to "update_required"
            else -> 0 to "unavailable"
        }
    }

    @PluginMethod
    fun available(call: PluginCall) {
        val (kind, reason) = usable()
        call.resolve(JSObject().put("available", kind != 0).put("reason", reason))
    }

    @PluginMethod
    fun confirm(call: PluginCall) {
        val (kind, reason) = usable()
        if (kind == 0) return call.reject(reason)
        val title = call.getString("title")?.takeIf { it.isNotBlank() } ?: return call.reject("title is required")
        val cancel = call.getString("cancel")?.takeIf { it.isNotBlank() } ?: return call.reject("cancel is required")
        val subtitle = call.getString("subtitle")
        val answered = AtomicBoolean(false)
        activity.runOnUiThread {
            try {
                val prompt = BiometricPrompt(
                    activity,
                    ContextCompat.getMainExecutor(context),
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            if (answered.compareAndSet(false, true)) call.resolve(JSObject().put("ok", true))
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                            if (!answered.compareAndSet(false, true)) return
                            when (errorCode) {
                                BiometricPrompt.ERROR_USER_CANCELED, BiometricPrompt.ERROR_NEGATIVE_BUTTON, BiometricPrompt.ERROR_CANCELED ->
                                    call.reject("cancelled")
                                BiometricPrompt.ERROR_LOCKOUT, BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> call.reject("locked")
                                // Android's own sentence, already in the phone's language.
                                else -> call.reject(errString.toString())
                            }
                        }
                        // onAuthenticationFailed (finger not recognised): the prompt stays open and says so itself.
                    },
                )
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setNegativeButtonText(cancel)
                    .setAllowedAuthenticators(kind)
                    .setConfirmationRequired(false)
                if (!subtitle.isNullOrBlank()) info.setSubtitle(subtitle)
                prompt.authenticate(info.build())
            } catch (error: Throwable) {
                if (answered.compareAndSet(false, true)) call.reject(error.message ?: error.toString())
            }
        }
    }
}
