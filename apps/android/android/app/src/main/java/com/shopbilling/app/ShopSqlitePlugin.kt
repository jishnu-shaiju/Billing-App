package com.shopbilling.app

import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import io.requery.android.database.sqlite.SQLiteDatabase
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * The shop's database. One file, one connection, one thread.
 *
 * Each call runs one statement exactly as it was given; nothing is parsed or
 * rewritten here. Transactions, migrations and every rule live in the
 * TypeScript data layer (packages/data), which is the only caller.
 *
 * SQLite comes from io.requery:sqlite-android, so every phone runs the same
 * SQLite version whatever its Android version.
 *
 * Bytes travel as { "$b64": "…" } in both directions.
 *
 * Besides the shop's database, one "foreign" SQLite file (another program's
 * data, for import) can be open at the same time, read-only, on its own
 * connection. It never touches the shop connection.
 */
@CapacitorPlugin(name = "ShopSqlite")
class ShopSqlitePlugin : Plugin() {
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private var db: SQLiteDatabase? = null
    /** File name of the open shop database, so that it is never deleted while in use. */
    private var openName: String? = null
    private var foreign: SQLiteDatabase? = null

    /** Runs the work on the database thread and answers the call; any failure rejects it with the message. */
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

    private fun open(): SQLiteDatabase = db ?: throw IllegalStateException("The database is not open.")

    @PluginMethod
    fun open(call: PluginCall) {
        val name = call.getString("name") ?: return call.reject("name is required")
        if (!Regex("^[A-Za-z0-9_.-]+$").matches(name)) return call.reject("Bad database name")
        onWorker(call) {
            if (db == null) {
                val file = context.getDatabasePath(name)
                file.parentFile?.mkdirs()
                val opened = SQLiteDatabase.openOrCreateDatabase(file.path, null)
                opened.setForeignKeyConstraintsEnabled(true)
                db = opened
                openName = name
            }
            val version = open().rawQuery("SELECT sqlite_version()", null).use { c -> if (c.moveToFirst()) c.getString(0) else "" }
            JSObject().put("sqliteVersion", version)
        }
    }

    private fun bindArgs(call: PluginCall): Array<Any?> {
        val params = call.getArray("params") ?: JSArray()
        return Array(params.length()) { i ->
            when (val value = params.get(i)) {
                JSONObject.NULL -> null
                is JSONObject -> Base64.decode(value.getString("\$b64"), Base64.DEFAULT)
                is Boolean -> if (value) 1L else 0L
                is Int -> value.toLong()
                is Long, is Double, is String -> value
                is Number -> value.toDouble()
                else -> value.toString()
            }
        }
    }

    @PluginMethod
    fun run(call: PluginCall) {
        val sql = call.getString("sql") ?: return call.reject("sql is required")
        onWorker(call) {
            val database = open()
            val statement = database.compileStatement(sql)
            val changes = try {
                bindArgs(call).forEachIndexed { index, value ->
                    when (value) {
                        null -> statement.bindNull(index + 1)
                        is Long -> statement.bindLong(index + 1, value)
                        is Double -> statement.bindDouble(index + 1, value)
                        is ByteArray -> statement.bindBlob(index + 1, value)
                        else -> statement.bindString(index + 1, value.toString())
                    }
                }
                statement.executeUpdateDelete()
            } finally {
                statement.close()
            }
            JSObject().put("changes", changes)
        }
    }

    @PluginMethod
    fun query(call: PluginCall) {
        val sql = call.getString("sql") ?: return call.reject("sql is required")
        onWorker(call) {
            JSObject().put("rows", rowsOf(open(), sql, call))
        }
    }

    private fun rowsOf(database: SQLiteDatabase, sql: String, call: PluginCall): JSArray {
        val rows = JSArray()
        database.rawQuery(sql, bindArgs(call)).use { cursor ->
            val names = cursor.columnNames
            while (cursor.moveToNext()) {
                val row = JSObject()
                for (i in names.indices) {
                    when (cursor.getType(i)) {
                        android.database.Cursor.FIELD_TYPE_NULL -> row.put(names[i], JSONObject.NULL)
                        android.database.Cursor.FIELD_TYPE_INTEGER -> row.put(names[i], cursor.getLong(i))
                        android.database.Cursor.FIELD_TYPE_FLOAT -> row.put(names[i], cursor.getDouble(i))
                        android.database.Cursor.FIELD_TYPE_BLOB -> row.put(names[i], JSObject().put("\$b64", Base64.encodeToString(cursor.getBlob(i), Base64.NO_WRAP)))
                        else -> row.put(names[i], cursor.getString(i))
                    }
                }
                rows.put(row)
            }
        }
        return rows
    }

    @PluginMethod
    fun begin(call: PluginCall) = onWorker(call) {
        // IMMEDIATE: takes the write lock at once, as the data layer expects.
        open().beginTransactionNonExclusive()
        null
    }

    @PluginMethod
    fun commit(call: PluginCall) = onWorker(call) {
        val database = open()
        database.setTransactionSuccessful()
        database.endTransaction()
        null
    }

    @PluginMethod
    fun rollback(call: PluginCall) = onWorker(call) {
        val database = open()
        if (database.inTransaction()) database.endTransaction()
        null
    }

    @PluginMethod
    fun close(call: PluginCall) = onWorker(call) {
        db?.close()
        db = null
        openName = null
        null
    }

    // ------------------------------------------------ a second, foreign file

    /** Opens, read-only, a file that ShopFiles.tempWrite put in the app's working folder. */
    @PluginMethod
    fun foreignOpen(call: PluginCall) = onWorker(call) {
        val file = ShopTemp.file(context, call.getString("tempName"))
        if (!file.isFile) throw IllegalStateException("The file was not found.")
        foreign?.close()
        foreign = null
        foreign = try {
            val opened = SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY)
            // Reading the list of tables proves it really is a database.
            opened.rawQuery("SELECT count(*) FROM sqlite_master", null).use { it.moveToFirst() }
            opened
        } catch (_: Throwable) {
            throw IllegalStateException("This file is not a database that can be read.")
        }
        null
    }

    @PluginMethod
    fun foreignQuery(call: PluginCall) {
        val sql = call.getString("sql") ?: return call.reject("sql is required")
        onWorker(call) {
            val database = foreign ?: throw IllegalStateException("The other database is not open.")
            JSObject().put("rows", rowsOf(database, sql, call))
        }
    }

    @PluginMethod
    fun foreignClose(call: PluginCall) = onWorker(call) {
        foreign?.close()
        foreign = null
        null
    }

    // ------------------------------------------------------ database files

    /** Names of the database files in the app's private databases folder (side files such as -wal are left out). */
    @PluginMethod
    fun databaseList(call: PluginCall) = onWorker(call) {
        val names = JSArray()
        context.databaseList().filter { n -> listOf("-journal", "-wal", "-shm").none { n.endsWith(it) } }.sorted().forEach { names.put(it) }
        JSObject().put("names", names).put("open", openName ?: JSONObject.NULL)
    }

    /** Deletes a database file and its side files. The database that is open is never deleted. */
    @PluginMethod
    fun databaseDelete(call: PluginCall) {
        val name = call.getString("name") ?: return call.reject("name is required")
        if (!Regex("^[A-Za-z0-9_.-]+$").matches(name)) return call.reject("Bad database name")
        onWorker(call) {
            if (name == openName) throw IllegalStateException("The database that is open cannot be deleted.")
            JSObject().put("deleted", SQLiteDatabase.deleteDatabase(context.getDatabasePath(name)))
        }
    }

    override fun handleOnDestroy() {
        worker.execute {
            db?.close()
            db = null
            openName = null
            foreign?.close()
            foreign = null
        }
        worker.shutdown()
        super.handleOnDestroy()
    }
}
