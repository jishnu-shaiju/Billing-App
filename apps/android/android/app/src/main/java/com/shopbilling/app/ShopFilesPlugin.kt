package com.shopbilling.app

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/** The app's private working files: a folder in the cache directory, shared by ShopFiles and ShopSqlite. */
internal object ShopTemp {
    private val NAME = Regex("^[A-Za-z0-9_][A-Za-z0-9_.-]*$")

    fun dir(context: Context): File = File(context.cacheDir, "shop-temp").apply { mkdirs() }

    fun file(context: Context, name: String?): File {
        if (name == null || !NAME.matches(name)) throw IllegalArgumentException("Bad file name")
        return File(dir(context), name)
    }
}

/**
 * Files, without asking for access to the phone's whole storage.
 *
 * - Backups are written to the public folder Documents/ShopBackups through
 *   MediaStore (Android 10+), or as plain files on Android 8 and 9, which
 *   need the old storage permission. A backup is invisible until finished.
 * - Any other file comes in through Android's own file picker.
 * - Files go out through the share sheet or Android's print service.
 *
 * Nothing here knows what is inside a file, and nothing is encrypted here.
 */
@CapacitorPlugin(
    name = "ShopFiles",
    permissions = [Permission(alias = "legacyStorage", strings = [Manifest.permission.WRITE_EXTERNAL_STORAGE])],
)
class ShopFilesPlugin : Plugin() {
    private companion object {
        const val FOLDER = "ShopBackups"
        val RELATIVE = Environment.DIRECTORY_DOCUMENTS + "/" + FOLDER
        const val MAX_READ = 4 * 1024 * 1024
        val BACKUP_NAME = Regex("^[A-Za-z0-9_][A-Za-z0-9_. ()-]*$")

        const val NOT_ALLOWED = "The app is not allowed to save files on this phone."
        const val NO_STORAGE = "The phone's storage is not available."
        const val NOT_CREATED = "The backup file could not be created."
        const val NOT_WRITTEN = "The file could not be written. The phone's storage may be full."
        const val NOT_OPEN = "This file is no longer open."
        const val NOT_OPENED = "The file could not be opened."
        const val NOT_READ = "The file could not be read."
        const val NOT_FOUND = "The file was not found."
        const val NOT_OURS = "This is not a backup file made by this app."
        const val NO_PICKER = "No app on this phone can choose a file."
        const val NO_RECEIVER = "No app on this phone can receive this."
        const val NO_PRINTING = "Printing is not available on this phone."
        const val CANCELLED = "cancelled"
    }

    private class Plain(message: String) : Exception(message)

    private class Writing(val name: String, val uri: Uri?, val part: File?, val out: OutputStream) {
        var bytes = 0L
    }

    private class Reading(val uri: Uri, var descriptor: ParcelFileDescriptor, var stream: FileInputStream) {
        var position = 0L
        val channel: FileChannel get() = stream.channel
    }

    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private val counter = AtomicInteger(0)
    private val writing = ConcurrentHashMap<String, Writing>()
    private val reading = ConcurrentHashMap<String, Reading>()
    private var printView: WebView? = null

    private val modern: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q

    private fun onWorker(call: PluginCall, work: () -> JSObject?) {
        worker.execute {
            try {
                val result = work()
                if (result == null) call.resolve() else call.resolve(result)
            } catch (error: Throwable) {
                call.reject(error.message ?: error.toString())
            }
        }
    }

    private fun bytesOf(call: PluginCall): ByteArray =
        Base64.decode(call.getString("data") ?: throw IllegalArgumentException("data is required"), Base64.DEFAULT)

    // ---------------------------------------------------------------- backups

    private fun collection(): Uri = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)

    private fun legacyDir(): File {
        if (Environment.getExternalStorageState() != Environment.MEDIA_MOUNTED) throw Plain(NO_STORAGE)
        @Suppress("DEPRECATION")
        return File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), FOLDER)
    }

    private fun legacyAllowed(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    /** On Android 8 and 9 the old storage permission is asked for first; newer Android needs none. */
    private fun withStorage(call: PluginCall, work: () -> Unit) {
        if (modern || legacyAllowed()) work() else requestPermissionForAlias("legacyStorage", call, "storageAnswered")
    }

    @PermissionCallback
    private fun storageAnswered(call: PluginCall) {
        if (!legacyAllowed()) return call.reject(NOT_ALLOWED)
        when (call.methodName) {
            "backupBegin" -> backupBegin(call)
            "backupList" -> backupList(call)
            "backupDelete" -> backupDelete(call)
            "openForRead" -> openForRead(call)
            else -> call.reject(NOT_ALLOWED)
        }
    }

    /** A legacy backup file named by a file: address, or null when the address is not inside the backup folder. */
    private fun legacyFile(uri: Uri): File? {
        if (uri.scheme != "file") return null
        val file = File(uri.path ?: return null).canonicalFile
        return if (file.parentFile == legacyDir().canonicalFile) file else null
    }

    /** True when the address is a MediaStore entry inside Documents/ShopBackups that this app may see. */
    private fun isOurMediaEntry(uri: Uri): Boolean {
        if (!modern || uri.scheme != "content" || uri.authority != MediaStore.AUTHORITY) return false
        return try {
            context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.RELATIVE_PATH), null, null, null)?.use { c ->
                c.moveToFirst() && (c.getString(0) ?: "").trimEnd('/') == RELATIVE
            } ?: false
        } catch (_: Throwable) {
            false
        }
    }

    @PluginMethod
    fun backupBegin(call: PluginCall) {
        val name = call.getString("name") ?: return call.reject("name is required")
        if (!BACKUP_NAME.matches(name)) return call.reject("Bad file name")
        withStorage(call) {
            onWorker(call) {
                val handle = "w" + counter.incrementAndGet()
                if (modern) {
                    val values = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                        put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream")
                        put(MediaStore.MediaColumns.RELATIVE_PATH, RELATIVE)
                        put(MediaStore.MediaColumns.IS_PENDING, 1)
                    }
                    val resolver = context.contentResolver
                    val uri = try {
                        resolver.insert(collection(), values)
                    } catch (_: Throwable) {
                        null
                    } ?: throw Plain(NOT_CREATED)
                    val out = try {
                        resolver.openOutputStream(uri, "w")
                    } catch (_: Throwable) {
                        null
                    }
                    if (out == null) {
                        resolver.delete(uri, null, null)
                        throw Plain(NOT_CREATED)
                    }
                    writing[handle] = Writing(name, uri, null, out)
                } else {
                    val dir = legacyDir()
                    if (!dir.isDirectory && !dir.mkdirs()) throw Plain(NOT_CREATED)
                    val part = File(dir, ".$name.part")
                    val out = try {
                        FileOutputStream(part, false)
                    } catch (_: Throwable) {
                        throw Plain(NOT_CREATED)
                    }
                    writing[handle] = Writing(name, null, part, out)
                }
                JSObject().put("handle", handle)
            }
        }
    }

    private fun discard(entry: Writing) {
        try {
            entry.out.close()
        } catch (_: Throwable) {
        }
        try {
            if (entry.uri != null) context.contentResolver.delete(entry.uri, null, null)
            entry.part?.delete()
        } catch (_: Throwable) {
        }
    }

    @PluginMethod
    fun backupAppend(call: PluginCall) = onWorker(call) {
        val entry = writing[call.getString("handle") ?: ""] ?: throw Plain(NOT_OPEN)
        val data = bytesOf(call)
        try {
            entry.out.write(data)
        } catch (_: Throwable) {
            throw Plain(NOT_WRITTEN)
        }
        entry.bytes += data.size
        JSObject().put("bytes", entry.bytes)
    }

    @PluginMethod
    fun backupFinish(call: PluginCall) = onWorker(call) {
        val entry = writing.remove(call.getString("handle") ?: "") ?: throw Plain(NOT_OPEN)
        try {
            entry.out.flush()
            if (entry.out is FileOutputStream) entry.out.fd.sync()
            entry.out.close()
        } catch (_: Throwable) {
            discard(entry)
            throw Plain(NOT_WRITTEN)
        }
        if (entry.uri != null) {
            val resolver = context.contentResolver
            val done = try {
                resolver.update(entry.uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            } catch (_: Throwable) {
                0
            }
            if (done < 1) {
                discard(entry)
                throw Plain(NOT_WRITTEN)
            }
            // Android adds " (1)" when the name was taken, so read back the name it really gave.
            val name = try {
                resolver.query(entry.uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) c.getString(0) else null
                }
            } catch (_: Throwable) {
                null
            } ?: entry.name
            JSObject().put("name", name).put("bytes", entry.bytes).put("uri", entry.uri.toString())
        } else {
            val part = entry.part!!
            val target = File(part.parentFile, entry.name)
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) {
                part.delete()
                throw Plain(NOT_WRITTEN)
            }
            JSObject().put("name", entry.name).put("bytes", entry.bytes).put("uri", Uri.fromFile(target).toString())
        }
    }

    @PluginMethod
    fun backupAbort(call: PluginCall) = onWorker(call) {
        writing.remove(call.getString("handle") ?: "")?.let { discard(it) }
        null
    }

    @PluginMethod
    fun backupList(call: PluginCall) = withStorage(call) {
        onWorker(call) {
            val files = JSArray()
            if (modern) {
                val columns = arrayOf(
                    MediaStore.MediaColumns._ID,
                    MediaStore.MediaColumns.DISPLAY_NAME,
                    MediaStore.MediaColumns.SIZE,
                    MediaStore.MediaColumns.DATE_MODIFIED,
                )
                // Without a storage permission MediaStore shows only the files this install of the app made.
                context.contentResolver.query(
                    collection(),
                    columns,
                    MediaStore.MediaColumns.RELATIVE_PATH + " = ?",
                    arrayOf("$RELATIVE/"),
                    MediaStore.MediaColumns.DATE_MODIFIED + " DESC",
                )?.use { c ->
                    while (c.moveToNext()) {
                        files.put(
                            JSObject()
                                .put("name", c.getString(1))
                                .put("bytes", c.getLong(2))
                                .put("modified", c.getLong(3) * 1000)
                                .put("uri", ContentUris.withAppendedId(collection(), c.getLong(0)).toString()),
                        )
                    }
                }
            } else {
                val found = legacyDir().listFiles { f -> f.isFile && !f.name.startsWith(".") } ?: emptyArray()
                for (f in found.sortedByDescending { it.lastModified() }) {
                    files.put(JSObject().put("name", f.name).put("bytes", f.length()).put("modified", f.lastModified()).put("uri", Uri.fromFile(f).toString()))
                }
            }
            JSObject().put("files", files)
        }
    }

    @PluginMethod
    fun backupDelete(call: PluginCall) {
        val uri = Uri.parse(call.getString("uri") ?: return call.reject("uri is required"))
        withStorage(call) {
            onWorker(call) {
                val deleted = if (modern) {
                    if (!isOurMediaEntry(uri)) throw Plain(NOT_OURS)
                    context.contentResolver.delete(uri, null, null) > 0
                } else {
                    (legacyFile(uri) ?: throw Plain(NOT_OURS)).delete()
                }
                JSObject().put("deleted", deleted)
            }
        }
    }

    // ---------------------------------------------------------------- reading

    private fun describe(uri: Uri): Pair<String, Long> {
        if (uri.scheme == "file") {
            val file = File(uri.path ?: "")
            return file.name to file.length()
        }
        var name = uri.lastPathSegment ?: "file"
        var bytes = -1L
        try {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    if (!c.isNull(0)) name = c.getString(0)
                    if (!c.isNull(1)) bytes = c.getLong(1)
                }
            }
        } catch (_: Throwable) {
        }
        return name to bytes
    }

    private fun openStream(uri: Uri): Pair<ParcelFileDescriptor, FileInputStream> {
        val descriptor = try {
            if (uri.scheme == "file") {
                ParcelFileDescriptor.open(File(uri.path ?: ""), ParcelFileDescriptor.MODE_READ_ONLY)
            } else {
                context.contentResolver.openFileDescriptor(uri, "r")
            }
        } catch (_: Throwable) {
            null
        } ?: throw Plain(NOT_OPENED)
        return descriptor to FileInputStream(descriptor.fileDescriptor)
    }

    /** Opens the file and answers { handle, name, bytes }; bytes is -1 when the provider does not say. */
    private fun openHandle(uri: Uri): JSObject {
        val (descriptor, stream) = openStream(uri)
        var (name, bytes) = describe(uri)
        if (bytes < 0) bytes = descriptor.statSize
        val handle = "r" + counter.incrementAndGet()
        reading[handle] = Reading(uri, descriptor, stream)
        return JSObject().put("handle", handle).put("name", name).put("bytes", bytes)
    }

    private fun closeReading(entry: Reading) {
        try {
            entry.stream.close()
        } catch (_: Throwable) {
        }
        try {
            entry.descriptor.close()
        } catch (_: Throwable) {
        }
    }

    @PluginMethod
    fun pick(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        val types = call.getArray("mimeTypes")?.toList<String>()?.filter { it.isNotBlank() } ?: emptyList()
        if (types.size == 1) intent.type = types[0] else if (types.size > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
        try {
            startActivityForResult(call, intent, "picked")
        } catch (_: ActivityNotFoundException) {
            call.reject(NO_PICKER)
        }
    }

    @ActivityCallback
    private fun picked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) return call.reject(CANCELLED)
        onWorker(call) { openHandle(uri) }
    }

    @PluginMethod
    fun openForRead(call: PluginCall) {
        val uri = Uri.parse(call.getString("uri") ?: return call.reject("uri is required"))
        withStorage(call) {
            onWorker(call) {
                val ours = if (modern) isOurMediaEntry(uri) else legacyFile(uri) != null
                if (!ours) throw Plain(NOT_OURS)
                openHandle(uri)
            }
        }
    }

    @PluginMethod
    fun read(call: PluginCall) = onWorker(call) {
        val entry = reading[call.getString("handle") ?: ""] ?: throw Plain(NOT_OPEN)
        val length = (call.getInt("length") ?: 262_144).coerceIn(1, MAX_READ)
        val offset = (call.data.opt("offset") as? Number)?.toLong() ?: entry.position
        try {
            if (offset != entry.position) {
                // Not the next byte in line: jump there, or for a provider that cannot jump, start again and skip.
                try {
                    entry.channel.position(offset)
                } catch (_: Throwable) {
                    closeReading(entry)
                    val (descriptor, stream) = openStream(entry.uri)
                    entry.descriptor = descriptor
                    entry.stream = stream
                    var skipped = 0L
                    val scratch = ByteArray(65_536)
                    while (skipped < offset) {
                        val n = stream.read(scratch, 0, minOf(scratch.size.toLong(), offset - skipped).toInt())
                        if (n < 0) break
                        skipped += n
                    }
                }
                entry.position = offset
            }
            val buffer = ByteArray(length)
            var filled = 0
            while (filled < length) {
                val n = entry.stream.read(buffer, filled, length - filled)
                if (n < 0) break
                filled += n
            }
            entry.position += filled
            JSObject().put("data", Base64.encodeToString(buffer, 0, filled, Base64.NO_WRAP)).put("done", filled < length)
        } catch (error: Plain) {
            throw error
        } catch (_: Throwable) {
            throw Plain(NOT_READ)
        }
    }

    @PluginMethod
    fun release(call: PluginCall) = onWorker(call) {
        reading.remove(call.getString("handle") ?: "")?.let { closeReading(it) }
        null
    }

    // ------------------------------------------------------------ temp files

    @PluginMethod
    fun tempWrite(call: PluginCall) = onWorker(call) {
        val file = ShopTemp.file(context, call.getString("name"))
        val data = bytesOf(call)
        try {
            FileOutputStream(file, call.getBoolean("append", false) == true).use { it.write(data) }
        } catch (_: Throwable) {
            throw Plain(NOT_WRITTEN)
        }
        JSObject().put("bytes", file.length())
    }

    @PluginMethod
    fun tempDelete(call: PluginCall) = onWorker(call) {
        JSObject().put("deleted", ShopTemp.file(context, call.getString("name")).delete())
    }

    @PluginMethod
    fun tempPath(call: PluginCall) = onWorker(call) {
        val file = ShopTemp.file(context, call.getString("name"))
        JSObject().put("path", file.path).put("exists", file.isFile).put("bytes", if (file.isFile) file.length() else 0)
    }

    // --------------------------------------------------------- share, print

    private fun provided(file: File): Uri {
        if (!file.isFile) throw Plain(NOT_FOUND)
        return FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
    }

    /**
     * Shows Android's share sheet for a backup (uri), a temp file (tempName) or plain text.
     * It answers once the sheet is on screen: Android never tells an app whether the user really sent it.
     */
    @PluginMethod
    fun share(call: PluginCall) = onWorker(call) {
        val text = call.getString("text")
        val title = call.getString("title") ?: ""
        val given = call.getString("uri")
        val tempName = call.getString("tempName")
        val stream: Uri? = when {
            tempName != null -> provided(ShopTemp.file(context, tempName))
            given != null -> {
                val uri = Uri.parse(given)
                if (uri.scheme == "file") provided(legacyFile(uri) ?: throw Plain(NOT_OURS)) else if (isOurMediaEntry(uri)) uri else throw Plain(NOT_OURS)
            }
            else -> null
        }
        if (stream == null && text.isNullOrEmpty()) throw IllegalArgumentException("Nothing to share")
        val send = Intent(Intent.ACTION_SEND)
        send.type = call.getString("mimeType") ?: if (stream == null) "text/plain" else "application/octet-stream"
        if (!text.isNullOrEmpty()) send.putExtra(Intent.EXTRA_TEXT, text)
        if (title.isNotEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title)
        if (stream != null) {
            send.putExtra(Intent.EXTRA_STREAM, stream)
            send.clipData = ClipData.newRawUri(title, stream)
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(send, title.ifEmpty { null })
        if (stream != null) chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            activity.startActivity(chooser)
        } catch (_: Throwable) {
            throw Plain(NO_RECEIVER)
        }
        JSObject().put("shown", true)
    }

    /** Hands a page to Android's print service (any printer set up on the phone, or "Save as PDF"). Answers when the print screen is shown. */
    @PluginMethod
    fun printHtml(call: PluginCall) {
        val html = call.getString("html") ?: return call.reject("html is required")
        val jobName = call.getString("jobName")?.takeIf { it.isNotBlank() } ?: "Document"
        activity.runOnUiThread {
            try {
                val manager = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: throw Plain(NO_PRINTING)
                val view = WebView(activity)
                view.settings.javaScriptEnabled = false
                view.settings.blockNetworkLoads = true
                view.settings.allowFileAccess = false
                val answered = AtomicBoolean(false)
                view.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(finishedView: WebView, url: String?) {
                        if (!answered.compareAndSet(false, true)) return
                        try {
                            manager.print(
                                jobName,
                                finishedView.createPrintDocumentAdapter(jobName),
                                PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build(),
                            )
                            call.resolve(JSObject().put("shown", true))
                        } catch (_: Throwable) {
                            call.reject(NO_PRINTING)
                        }
                    }
                }
                printView = view // kept alive while Android draws the pages
                view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
            } catch (error: Throwable) {
                call.reject(if (error is Plain) error.message else NO_PRINTING)
            }
        }
    }

    override fun handleOnDestroy() {
        worker.execute {
            writing.values.forEach { discard(it) }
            writing.clear()
            reading.values.forEach { closeReading(it) }
            reading.clear()
        }
        worker.shutdown()
        printView = null
        super.handleOnDestroy()
    }
}
