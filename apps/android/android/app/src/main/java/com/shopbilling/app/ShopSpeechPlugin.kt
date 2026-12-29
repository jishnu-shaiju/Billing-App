package com.shopbilling.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Saying a product name instead of typing it.
 *
 * The web view has no speech recognition of its own, so this opens the
 * phone's own "speak now" window (RecognizerIntent) and hands back the words
 * it heard. The recogniser app holds the microphone permission, so this app
 * asks for none. It is asked to work without the internet; whether it can
 * depends on the phone having the offline speech pack for that language.
 */
@CapacitorPlugin(name = "ShopSpeech")
class ShopSpeechPlugin : Plugin() {
    private fun intentFor(language: String, prompt: String?): Intent =
        Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            if (!prompt.isNullOrBlank()) putExtra(RecognizerIntent.EXTRA_PROMPT, prompt)
        }

    /** True when some app on the phone can show the "speak now" window. */
    @PluginMethod
    fun available(call: PluginCall) {
        val found = try {
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).resolveActivity(context.packageManager) != null
        } catch (error: Throwable) {
            false
        }
        call.resolve(JSObject().put("available", found))
    }

    @PluginMethod
    fun listen(call: PluginCall) {
        // Only the two languages of the app; anything else is heard as Indian English.
        val language = if (call.getString("language") == "ml-IN") "ml-IN" else "en-IN"
        try {
            startActivityForResult(call, intentFor(language, call.getString("prompt")), "speechResult")
        } catch (error: ActivityNotFoundException) {
            call.reject(NO_RECOGNISER)
        } catch (error: Throwable) {
            call.reject(error.message ?: error.toString())
        }
    }

    @ActivityCallback
    private fun speechResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        // Closed without speaking, or nothing was understood: empty text, not an error.
        val heard = if (result.resultCode == Activity.RESULT_OK) {
            result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull().orEmpty()
        } else {
            ""
        }
        call.resolve(JSObject().put("text", heard.trim()))
    }

    private companion object {
        const val NO_RECOGNISER = "This phone has no app that can listen to speech."
    }
}
