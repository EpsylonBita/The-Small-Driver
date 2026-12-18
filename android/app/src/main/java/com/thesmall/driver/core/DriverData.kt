package com.thesmall.driver.core

import org.json.JSONObject
import java.net.URI

internal enum class EventKind(val wire: String, val userAction: Boolean = false) {
    DUTY_ON("duty_on", true),
    DUTY_OFF("duty_off", true),
    BREAK_START("break_start", true),
    BREAK_END("break_end", true),
    RETURNED_MANUAL("returned_manual", true),
    ORDER_ACCEPTED("order_accepted", userAction = true),
    ORDER_DELIVERED("order_delivered", userAction = true),
    ORDER_RETURNED("order_returned", userAction = true),
    OFFER_ACCEPTED("offer_accepted", userAction = true),
    OFFER_DECLINED("offer_declined", userAction = true),
    ORDER_PICKED_UP("order_picked_up", userAction = true),
    LOCATION("location"),
    ARRIVED_STORE("arrived_store"),
    LEFT_STORE("left_store"),
    LOCATION_UNAVAILABLE("location_unavailable"),
    LOCATION_RESTORED("location_restored"),
}

internal data class EventTime(val elapsedMs: Long, val bootCount: Int) {
    fun ageAt(now: EventTime): Long =
        if (bootCount < 0 || bootCount != now.bootCount) 86_400_000L
        else (now.elapsedMs - elapsedMs).coerceAtLeast(0)
}

internal data class QueuedEvent(
    val id: String,
    val seq: Long,
    val kind: EventKind,
    val payload: JSONObject,
    val time: EventTime,
    val userAction: Boolean = kind.userAction,
    val occurredAtMs: Long? = null,
)

internal interface DriverClock {
    fun elapsedMs(): Long
    fun wallMs(): Long
    fun bootCount(): Int
    fun now() = EventTime(elapsedMs(), bootCount())
}

internal interface DriverStorage {
    fun load(): DriverRecord
    fun token(): String?
    fun save(record: DriverRecord)
    fun pair(token: String, record: DriverRecord)
    fun unpairedByStore(): Boolean
    fun clear(unpairedByStore: Boolean)
    fun lastSequence(): Long
    fun saveSequence(sequence: Long)
}

internal interface EventQueue {
    fun insert(event: QueuedEvent, replaceArrival: Boolean = false)
    fun pending(limit: Int): List<QueuedEvent>
    fun pending(kind: EventKind): List<QueuedEvent>
    fun first(kind: EventKind): QueuedEvent?
    fun remove(ids: Collection<String>)
    fun removePending(kind: EventKind)
    fun setAside(id: String)
    fun count(): Int
    fun setAsideCount(): Int
    fun clear()
}

internal data class HttpResult(val status: Int, val body: JSONObject = JSONObject()) {
    val error: String
        get() = body.stringOrNull("error")?.takeIf { it.matches(Regex("[A-Z0-9_]{1,64}")) } ?: when (status) {
            0 -> "OFFLINE"
            NO_RESPONSE -> "NO_RESPONSE"
            else -> "HTTP_$status"
        }

    companion object {
        /** Sent while the phone had a network, and no answer came back. */
        const val NO_RESPONSE = -1
    }
}

internal interface DriverTransport {
    fun request(method: String, path: String, token: String? = null, body: JSONObject? = null): HttpResult
}

internal data class LocationStatus(val granted: Boolean, val enabled: Boolean) {
    val available: Boolean get() = granted && enabled
}

internal interface LocationSource {
    fun start(onFix: (Fix) -> Unit, onFailure: () -> Unit)
    fun stop()
}

internal interface DriverPlatform {
    fun online(): Boolean
    fun appVisible(): Boolean
    fun locationStatus(): LocationStatus
    fun checkServiceStart()
    fun startService()
    fun stopService()
}

internal class DriverFailure(val code: String) : RuntimeException(code)

internal fun JSONObject.stringOrNull(key: String): String? =
    if (isNull(key)) null else optString(key).takeIf(String::isNotEmpty)

internal fun Any?.json(): Any = this ?: JSONObject.NULL

internal data class DriverRecord(
    val pairing: JSONObject? = null,
    val state: JSONObject? = null,
    val shift: JSONObject? = null,
    val thresholds: JSONObject = JSONObject(),
    val blockedByStore: Boolean = false,
    val lastRefusal: String? = null,
    val lastRefusalSeq: Long = 0,
    val offerState: JSONObject = JSONObject(),
) {
    val duty: String get() = state?.stringOrNull("duty_status") ?: "off_duty"
    val availability: String get() = state?.stringOrNull("availability") ?: "unknown"
    val shiftOpen: Boolean? get() = shift?.optBoolean("open")
    val mode: String? get() = pairing?.stringOrNull("mode")
    val store: JSONObject? get() = pairing?.optJSONObject("store")

    fun applyResponse(body: JSONObject): DriverRecord {
        val profile = pairing?.let { existing ->
            JSONObject(existing.toString()).apply {
                for (key in listOf("driver", "store", "mode", "server_time")) {
                    if (body.has(key)) put(key, body.get(key))
                }
            }
        }
        return copy(
            pairing = profile,
            state = if (body.has("state")) body.optJSONObject("state") else state,
            shift = body.optJSONObject("shift") ?: shift,
            thresholds = body.optJSONObject("thresholds") ?: thresholds,
            blockedByStore = false,
        )
    }

    fun toJson(): JSONObject = JSONObject()
        .put("pairing", pairing)
        .put("state", state)
        .put("shift", shift)
        .put("thresholds", thresholds)
        .put("blocked_by_store", blockedByStore)
        .put("last_refusal", lastRefusal)
        .put("last_refusal_seq", lastRefusalSeq)
        .put("offer_state", offerState)

    companion object {
        fun fromJson(body: JSONObject) = DriverRecord(
            pairing = body.optJSONObject("pairing"),
            state = body.optJSONObject("state"),
            shift = body.optJSONObject("shift"),
            thresholds = body.optJSONObject("thresholds") ?: JSONObject(),
            blockedByStore = body.optBoolean("blocked_by_store"),
            lastRefusal = body.stringOrNull("last_refusal"),
            lastRefusalSeq = body.optLong("last_refusal_seq"),
            offerState = body.optJSONObject("offer_state") ?: JSONObject(),
        )
    }
}

internal object PairingCode {
    private val payload = Regex("thesmall-driver://pair\\?v=1&code=([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4})")

    fun parse(value: String?): String? = value?.let { payload.matchEntire(it)?.groupValues?.get(1) }
}

internal fun validateBaseUrl(value: String, debug: Boolean): String {
    val uri = runCatching { URI(value.trim()) }.getOrNull() ?: throw DriverFailure("INVALID_BASE_URL")
    val schemeAllowed = uri.scheme == "https" || (debug && uri.scheme == "http")
    if (!schemeAllowed || uri.host.isNullOrEmpty() || uri.userInfo != null ||
        uri.rawQuery != null || uri.rawFragment != null || (uri.port != -1 && uri.port !in 1..65535) ||
        uri.rawPath !in listOf("", "/")
    ) {
        throw DriverFailure("INVALID_BASE_URL")
    }
    return uri.toString().trimEnd('/')
}
