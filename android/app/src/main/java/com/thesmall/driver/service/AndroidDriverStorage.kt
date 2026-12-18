package com.thesmall.driver.service

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.content.ContentValues
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.thesmall.driver.core.DriverRecord
import com.thesmall.driver.core.DriverStorage
import com.thesmall.driver.core.EventKind
import com.thesmall.driver.core.EventQueue
import com.thesmall.driver.core.EventTime
import com.thesmall.driver.core.QueuedEvent
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class AndroidDriverStorage(context: Context) : DriverStorage {
    private val preferences = context.getSharedPreferences("driver_session", Context.MODE_PRIVATE)

    private val themePreferences by lazy {
        context.getSharedPreferences("driver_appearance", Context.MODE_PRIVATE)
    }

    fun claimFullScreenPrompt(): Boolean {
        if (themePreferences.getBoolean("full_screen_prompt_shown", false)) return false
        return themePreferences.edit().putBoolean("full_screen_prompt_shown", true).commit()
    }

    fun claimOverAppsPrompt(): Boolean {
        if (themePreferences.getBoolean("over_apps_prompt_shown", false)) return false
        return themePreferences.edit().putBoolean("over_apps_prompt_shown", true).commit()
    }

    fun getThemePreference(): String? =
        themePreferences.getString("theme", null)?.takeIf { it == "light" || it == "dark" }

    fun setThemePreference(value: String) {
        require(value == "light" || value == "dark")
        check(themePreferences.edit().putString("theme", value).commit())
    }

    fun getLanguagePreference(): String? =
        themePreferences.getString("language", null)?.takeIf(::isDriverLanguage)

    fun setLanguagePreference(tag: String) {
        require(isDriverLanguage(tag))
        check(themePreferences.edit().putString("language", tag).commit())
    }

    override fun load(): DriverRecord =
        preferences.getString("record", null)?.let { DriverRecord.fromJson(JSONObject(it)) } ?: DriverRecord()

    override fun token(): String? {
        val encrypted = preferences.getString("credential", null) ?: return null
        return runCatching {
            val (iv, token) = encrypted.split('.', limit = 2).map { Base64.decode(it, Base64.NO_WRAP) }
            val key = keyStore().getKey(KEY_ALIAS, null) as SecretKey
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            cipher.doFinal(token).toString(Charsets.UTF_8)
        }.getOrNull()
    }

    override fun save(record: DriverRecord) {
        check(preferences.edit().putString("record", record.toJson().toString()).commit())
    }

    override fun pair(token: String, record: DriverRecord) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val encrypted = listOf(cipher.iv, cipher.doFinal(token.toByteArray(Charsets.UTF_8)))
            .joinToString(".") { Base64.encodeToString(it, Base64.NO_WRAP) }
        check(preferences.edit()
            .putString("credential", encrypted)
            .putString("record", record.toJson().toString())
            .putLong("sequence", 0)
            .remove("unpaired_by_store")
            .commit())
    }

    override fun unpairedByStore(): Boolean = preferences.getBoolean("unpaired_by_store", false)

    override fun clear(unpairedByStore: Boolean) {
        check(preferences.edit().clear().putBoolean("unpaired_by_store", unpairedByStore).commit())
        runCatching { keyStore().deleteEntry(KEY_ALIAS) }
    }

    override fun lastSequence(): Long = preferences.getLong("sequence", 0)

    override fun saveSequence(sequence: Long) {
        check(preferences.edit().putLong("sequence", sequence).commit())
    }

    private fun getOrCreateKey(): SecretKey {
        val store = keyStore()
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            ).setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return generator.generateKey()
    }

    private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private companion object {
        const val KEY_ALIAS = "driver_credential_v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}

internal class SQLiteEventQueue(context: Context) : SQLiteOpenHelper(context, "driver_events.db", null, 2), EventQueue {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE events (
                seq INTEGER PRIMARY KEY,
                id TEXT NOT NULL UNIQUE,
                kind TEXT NOT NULL,
                payload TEXT NOT NULL,
                elapsed_ms INTEGER NOT NULL,
                boot_count INTEGER NOT NULL,
                user_action INTEGER NOT NULL,
                set_aside INTEGER NOT NULL DEFAULT 0,
                occurred_at_ms INTEGER
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX events_pending ON events(set_aside, seq)")
        db.execSQL("CREATE INDEX events_kind ON events(set_aside, kind, seq)")
    }

    override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) {
        if (from != 1 || to != 2) error("Unsupported driver event database version")
        db.execSQL("ALTER TABLE events ADD COLUMN occurred_at_ms INTEGER")
    }

    override fun insert(event: QueuedEvent, replaceArrival: Boolean) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            if (replaceArrival) db.delete("events", "set_aside=0 AND kind=?", arrayOf(EventKind.ARRIVED_STORE.wire))
            db.insertOrThrow("events", null, ContentValues().apply {
                put("seq", event.seq)
                put("id", event.id)
                put("kind", event.kind.wire)
                put("payload", event.payload.toString())
                put("elapsed_ms", event.time.elapsedMs)
                put("boot_count", event.time.bootCount)
                put("user_action", if (event.userAction) 1 else 0)
                event.occurredAtMs?.let { put("occurred_at_ms", it) }
            })
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun pending(limit: Int): List<QueuedEvent> =
        readableDatabase.query("events", COLUMNS, "set_aside=0", null, null, null, "seq ASC", limit.toString())
            .use { cursor -> buildList { while (cursor.moveToNext()) add(cursor.toEvent()) } }

    override fun pending(kind: EventKind): List<QueuedEvent> =
        readableDatabase.query(
            "events", COLUMNS, "set_aside=0 AND kind=?", arrayOf(kind.wire), null, null, "seq ASC",
        ).use { cursor -> buildList { while (cursor.moveToNext()) add(cursor.toEvent()) } }

    override fun first(kind: EventKind): QueuedEvent? =
        readableDatabase.query(
            "events", COLUMNS, "set_aside=0 AND kind=?", arrayOf(kind.wire), null, null, "seq ASC", "1",
        ).use { if (it.moveToFirst()) it.toEvent() else null }

    override fun remove(ids: Collection<String>) {
        if (ids.isEmpty()) return
        val placeholders = List(ids.size) { "?" }.joinToString(",")
        writableDatabase.delete("events", "id IN ($placeholders)", ids.toTypedArray())
    }

    override fun removePending(kind: EventKind) {
        writableDatabase.delete("events", "set_aside=0 AND kind=?", arrayOf(kind.wire))
    }

    override fun setAside(id: String) {
        writableDatabase.update("events", ContentValues().apply { put("set_aside", 1) }, "id=?", arrayOf(id))
    }

    override fun count(): Int = countWhere(0)
    override fun setAsideCount(): Int = countWhere(1)

    override fun clear() {
        writableDatabase.delete("events", null, null)
    }

    private fun countWhere(setAside: Int): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM events WHERE set_aside=?", arrayOf(setAside.toString()))
            .use { cursor -> if (cursor.moveToFirst()) cursor.getInt(0) else 0 }

    private fun Cursor.toEvent() = QueuedEvent(
        id = getString(0),
        seq = getLong(1),
        kind = EventKind.entries.first { it.wire == getString(2) },
        payload = JSONObject(getString(3)),
        time = EventTime(getLong(4), getInt(5)),
        userAction = getInt(6) != 0,
        occurredAtMs = if (isNull(7)) null else getLong(7),
    )

    private companion object {
        val COLUMNS = arrayOf("id", "seq", "kind", "payload", "elapsed_ms", "boot_count", "user_action", "occurred_at_ms")
    }
}
