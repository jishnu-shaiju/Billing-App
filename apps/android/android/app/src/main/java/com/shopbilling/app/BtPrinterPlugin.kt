package com.shopbilling.app

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Bluetooth Classic (serial port profile) for receipt and label printers.
 *
 * It only moves bytes: what the bytes mean (ESC/POS, TSPL…) is decided in
 * TypeScript. Printers are chosen from the phone's already-paired devices,
 * so no discovery and no location permission is needed.
 *
 * One socket is kept open per printer. A printer that went to sleep is
 * reconnected on the next job. Every call ends within its time limit with
 * either a result or a plain sentence, so a print can never hold up a sale.
 */
@CapacitorPlugin(
    name = "BtPrinter",
    permissions = [
        Permission(alias = "bluetooth", strings = [Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN]),
    ],
)
class BtPrinterPlugin : Plugin() {
    private companion object {
        val SERIAL_PORT: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
        const val CONNECT_TIMEOUT_MS = 8_000L

        const val NO_BLUETOOTH = "This phone has no Bluetooth."
        const val SWITCHED_OFF = "Bluetooth is switched off."
        const val NOT_ALLOWED = "The app is not allowed to use Bluetooth."
        const val NOT_PAIRED = "This printer is not paired with the phone."
        const val OUT_OF_RANGE = "The printer is switched off or out of range."
        const val STOPPED = "The printer stopped answering while printing."
        const val TOO_SLOW = "The printer did not answer in time."
        const val NO_SETTINGS = "Bluetooth settings could not be opened."
    }

    /** A failure whose message is already a sentence for the shopkeeper. */
    private class Plain(message: String) : Exception(message)

    private val sockets = ConcurrentHashMap<String, BluetoothSocket>()
    private val workers = ConcurrentHashMap<String, ExecutorService>()
    private val general: ExecutorService = Executors.newSingleThreadExecutor()
    private val watchdog: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private var receiverRegistered = false

    /** When Android says a printer's link has gone (it slept or was switched off), forget its socket so the next job reconnects. */
    private val linkLost = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val device: BluetoothDevice? = if (Build.VERSION.SDK_INT >= 33) {
                intent?.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent?.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
            }
            device?.address?.let { closeSocket(it) }
        }
    }

    override fun load() {
        try {
            ContextCompat.registerReceiver(
                context,
                linkLost,
                IntentFilter(BluetoothDevice.ACTION_ACL_DISCONNECTED),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            receiverRegistered = true
        } catch (_: Throwable) {
            // Without it a lost link is still found when the next write fails.
        }
    }

    private fun adapter(): BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    private fun granted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        return ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
    }

    private fun permissionWord(): String = when {
        granted() -> "granted"
        getPermissionState("bluetooth") == PermissionState.DENIED -> "denied"
        else -> "prompt"
    }

    private fun statusNow(): JSObject {
        val adapter = adapter()
        val enabled = try {
            adapter?.isEnabled == true
        } catch (_: SecurityException) {
            false
        }
        return JSObject().put("supported", adapter != null).put("enabled", enabled).put("permission", permissionWord())
    }

    @PluginMethod
    fun status(call: PluginCall) = call.resolve(statusNow())

    @PluginMethod
    fun requestPermission(call: PluginCall) {
        if (granted()) return call.resolve(statusNow())
        requestPermissionForAlias("bluetooth", call, "permissionAnswered")
    }

    @PermissionCallback
    private fun permissionAnswered(call: PluginCall) = call.resolve(statusNow())

    /** The adapter, or a plain sentence saying why Bluetooth cannot be used now. */
    private fun ready(): BluetoothAdapter {
        val adapter = adapter() ?: throw Plain(NO_BLUETOOTH)
        if (!granted()) throw Plain(NOT_ALLOWED)
        if (!adapter.isEnabled) throw Plain(SWITCHED_OFF)
        return adapter
    }

    private fun reject(call: PluginCall, error: Throwable) = call.reject(
        when (error) {
            is Plain -> error.message
            is SecurityException -> NOT_ALLOWED
            else -> error.message ?: error.toString()
        },
    )

    @PluginMethod
    fun paired(call: PluginCall) {
        general.execute {
            try {
                val devices = JSArray()
                for (device in ready().bondedDevices ?: emptySet()) {
                    val major = device.bluetoothClass?.majorDeviceClass
                    devices.put(
                        JSObject()
                            .put("name", device.name ?: device.address)
                            .put("address", device.address)
                            .put("printerLike", major == BluetoothClass.Device.Major.IMAGING || major == BluetoothClass.Device.Major.UNCATEGORIZED),
                    )
                }
                call.resolve(JSObject().put("devices", devices))
            } catch (error: Throwable) {
                reject(call, error)
            }
        }
    }

    private fun closeSocket(address: String) {
        try {
            sockets.remove(address)?.close()
        } catch (_: Throwable) {
        }
    }

    /** Connects within the time allowed; closing the socket from the watchdog is what ends a connect that hangs. */
    private fun connectOnce(socket: BluetoothSocket, limitMs: Long) {
        val finished = AtomicBoolean(false)
        val guard = watchdog.schedule({
            if (!finished.get()) {
                try {
                    socket.close()
                } catch (_: Throwable) {
                }
            }
        }, limitMs, TimeUnit.MILLISECONDS)
        try {
            socket.connect()
        } finally {
            finished.set(true)
            guard.cancel(false)
        }
    }

    private fun connect(adapter: BluetoothAdapter, address: String, deadline: Long, gaveUp: AtomicBoolean): BluetoothSocket {
        val device = adapter.getRemoteDevice(address)
        if (device.bondState != BluetoothDevice.BOND_BONDED) throw Plain(NOT_PAIRED)
        try {
            // Discovery slows a connection down badly; it is never started here, but another app may have.
            adapter.cancelDiscovery()
        } catch (_: Throwable) {
        }
        var socket: BluetoothSocket? = null
        for (secure in booleanArrayOf(true, false)) {
            val left = deadline - System.currentTimeMillis()
            if (gaveUp.get() || left <= 0) break
            try {
                socket = if (secure) device.createRfcommSocketToServiceRecord(SERIAL_PORT) else device.createInsecureRfcommSocketToServiceRecord(SERIAL_PORT)
                connectOnce(socket, minOf(CONNECT_TIMEOUT_MS, left))
                if (gaveUp.get()) break
                sockets[address] = socket
                return socket
            } catch (error: SecurityException) {
                throw error
            } catch (_: IOException) {
                try {
                    socket?.close()
                } catch (_: Throwable) {
                }
            }
        }
        try {
            socket?.close()
        } catch (_: Throwable) {
        }
        throw Plain(OUT_OF_RANGE)
    }

    private fun send(socket: BluetoothSocket, data: ByteArray, chunkSize: Int, pauseMs: Long, gaveUp: AtomicBoolean) {
        val out = socket.outputStream
        var offset = 0
        while (offset < data.size) {
            if (gaveUp.get()) throw IOException("gave up")
            val count = minOf(chunkSize, data.size - offset)
            out.write(data, offset, count)
            offset += count
            // A cheap printer's buffer is small: give it a moment between pieces.
            if (offset < data.size && pauseMs > 0) Thread.sleep(pauseMs)
        }
        out.flush()
    }

    @PluginMethod
    fun write(call: PluginCall) {
        val address = call.getString("address")?.uppercase() ?: return call.reject("address is required")
        if (!BluetoothAdapter.checkBluetoothAddress(address)) return call.reject(NOT_PAIRED)
        val data = try {
            Base64.decode(call.getString("data") ?: return call.reject("data is required"), Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return call.reject("data is not base64")
        }
        val chunkSize = (call.getInt("chunkSize") ?: 512).coerceIn(16, 4096)
        val pauseMs = (call.getInt("pauseMs") ?: 10).coerceIn(0, 200).toLong()
        // Default: 15 seconds plus time for the bytes themselves (a receipt printed as a picture is large).
        val timeoutMs = (call.getInt("timeoutMs") ?: (15_000 + data.size / 10)).coerceIn(3_000, 120_000).toLong()
        val deadline = System.currentTimeMillis() + timeoutMs

        val answered = AtomicBoolean(false)
        val gaveUp = AtomicBoolean(false)
        // Whatever the Bluetooth stack does, the caller hears back when the time is up.
        val guard = watchdog.schedule({
            gaveUp.set(true)
            if (answered.compareAndSet(false, true)) call.reject(TOO_SLOW)
            closeSocket(address) // unblocks a write or connect that is stuck
        }, timeoutMs, TimeUnit.MILLISECONDS)

        val worker = workers.computeIfAbsent(address) { Executors.newSingleThreadExecutor() }
        worker.execute {
            try {
                if (gaveUp.get()) return@execute // waited behind another job for the whole time allowed
                val adapter = ready()
                var socket = sockets[address]?.takeIf { it.isConnected }
                var reconnected = false
                if (socket == null) {
                    closeSocket(address)
                    socket = connect(adapter, address, deadline, gaveUp)
                    reconnected = true
                }
                try {
                    send(socket, data, chunkSize, pauseMs, gaveUp)
                } catch (error: IOException) {
                    closeSocket(address)
                    if (gaveUp.get()) return@execute
                    // The kept connection was dead (the printer slept): connect again and send the whole job once more.
                    if (reconnected) throw Plain(STOPPED)
                    socket = connect(adapter, address, deadline, gaveUp)
                    try {
                        send(socket, data, chunkSize, pauseMs, gaveUp)
                    } catch (_: IOException) {
                        closeSocket(address)
                        throw Plain(STOPPED)
                    }
                }
                if (answered.compareAndSet(false, true)) call.resolve(JSObject().put("bytes", data.size))
            } catch (error: Throwable) {
                if (answered.compareAndSet(false, true)) reject(call, error)
            } finally {
                guard.cancel(false)
            }
        }
    }

    @PluginMethod
    fun disconnect(call: PluginCall) {
        val address = call.getString("address")?.uppercase()
        if (address != null) closeSocket(address) else sockets.keys.toList().forEach { closeSocket(it) }
        call.resolve()
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        try {
            activity.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
            call.resolve()
        } catch (_: Throwable) {
            call.reject(NO_SETTINGS)
        }
    }

    override fun handleOnDestroy() {
        if (receiverRegistered) {
            try {
                context.unregisterReceiver(linkLost)
            } catch (_: Throwable) {
            }
        }
        sockets.keys.toList().forEach { closeSocket(it) }
        workers.values.forEach { it.shutdownNow() }
        general.shutdownNow()
        watchdog.shutdownNow()
        super.handleOnDestroy()
    }
}
