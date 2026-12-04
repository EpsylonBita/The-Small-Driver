package com.thesmall.driver.core

import org.json.JSONObject
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

internal data class Fix(
    val lat: Double,
    val lng: Double,
    val accuracyM: Double,
    val elapsedRealtimeNanos: Long,
    val speedMps: Double? = null,
) {
    val elapsedMs get() = elapsedRealtimeNanos / 1_000_000L
    val valid get() = lat in -90.0..90.0 && lng in -180.0..180.0 &&
        accuracyM in 0.0..Float.MAX_VALUE.toDouble() && elapsedRealtimeNanos > 0

    fun payload() = JSONObject().put("lat", lat).put("lng", lng).put("accuracy_m", accuracyM)

    fun locationPayload() = payload().apply {
        speedMps?.takeIf { it in 0.0..Float.MAX_VALUE.toDouble() }?.let { put("speed_mps", it) }
    }
}

internal data class StoreZone(
    val lat: Double,
    val lng: Double,
    val radiusM: Int,
    val exitMarginM: Int,
    val entrySeconds: Int,
    val exitSeconds: Int,
    val maxAccuracyM: Int,
)

internal fun DriverRecord.storeZone(): StoreZone? {
    val coordinates = store ?: return null
    val lat = coordinates.optDouble("latitude")
    val lng = coordinates.optDouble("longitude")
    if (lat !in -90.0..90.0 || lng !in -180.0..180.0) return null
    return StoreZone(
        lat, lng, thresholds.optInt("geofence_radius_m", 70),
        thresholds.optInt("exit_margin_m", 30), thresholds.optInt("dwell_seconds", 45),
        thresholds.optInt("exit_dwell_seconds", 60), thresholds.optInt("max_accuracy_m", 40),
    )
}

internal sealed interface ZoneEvent {
    data class Arrived(val dwellSeconds: Double) : ZoneEvent
    data object Left : ZoneEvent
}

internal class DwellTracker {
    private var zone: StoreZone? = null
    private var insideSince: Long? = null
    private var outsideSince: Long? = null
    private var lastAccurate: Long? = null
    private var lastArrival: Long? = null
    private var reportedVisit = false
    private var leftReported = false
    private var previousAtStore = false

    fun resetVisit() {
        resetEvidence()
        lastArrival = null
        reportedVisit = false
        leftReported = false
        previousAtStore = false
    }

    fun resetEvidence() {
        insideSince = null
        outsideSince = null
        lastAccurate = null
    }

    fun fix(fix: Fix, store: StoreZone?, serverAtStore: Boolean): ZoneEvent? {
        if (zone != store) {
            zone = store
            resetEvidence()
        }
        if (store == null || !fix.valid || fix.accuracyM > store.maxAccuracyM) return null
        val now = fix.elapsedRealtimeNanos
        val previous = lastAccurate
        if (previous != null && now <= previous) return null
        // A gap without accurate fixes is insufficient evidence of continuous dwell.
        if (previous != null && now - previous >= LOCATION_TIMEOUT_MS * 1_000_000L) resetEvidence()
        lastAccurate = now
        if (serverAtStore && !previousAtStore) leftReported = false
        previousAtStore = serverAtStore

        val distance = distanceToStore(fix, store)
        if (distance <= store.radiusM) {
            outsideSince = null
            val start = insideSince ?: now.also { insideSince = it }
            val duration = (now - start) / 1_000_000_000.0
            val recent = lastArrival?.let { now - it < 20_000_000_000L } ?: false
            if ((!serverAtStore || leftReported) && duration >= store.entrySeconds && !recent) {
                lastArrival = now
                reportedVisit = true
                leftReported = false
                return ZoneEvent.Arrived(duration)
            }
            return null
        }

        insideSince = null
        if (distance <= store.radiusM + store.exitMarginM || leftReported || (!serverAtStore && !reportedVisit)) {
            outsideSince = null
            return null
        }
        val start = outsideSince ?: now.also { outsideSince = it }
        if (now - start < store.exitSeconds * 1_000_000_000L) return null
        leftReported = true
        reportedVisit = false
        return ZoneEvent.Left
    }

    private fun distanceToStore(fix: Fix, store: StoreZone): Double {
        val lat = Math.toRadians(fix.lat)
        val storeLat = Math.toRadians(store.lat)
        val deltaLng = Math.toRadians(store.lng - fix.lng)
        val a = sin((storeLat - lat) / 2).pow(2) + cos(lat) * cos(storeLat) * sin(deltaLng / 2).pow(2)
        return 2 * 6_371_000 * asin(sqrt(a.coerceIn(0.0, 1.0)))
    }
}

internal const val LOCATION_TIMEOUT_MS = 180_000L

internal class LocationWatch {
    private var startedAt = 0L
    private var latestFix: Long? = null
    private var unavailable = false
    private var lastPing: Long? = null

    fun start(now: Long, wasUnavailable: Boolean) {
        startedAt = now
        latestFix = null
        unavailable = wasUnavailable
    }

    fun reset() {
        lastPing = null
    }

    fun check(now: Long, locationUsable: Boolean): Boolean {
        if (unavailable || (locationUsable && now - (latestFix ?: startedAt) < LOCATION_TIMEOUT_MS)) return false
        unavailable = true
        return true
    }

    fun accept(fix: Fix, now: Long): Boolean {
        if (!fix.valid || fix.elapsedMs > now || now - fix.elapsedMs >= LOCATION_TIMEOUT_MS) return false
        if (fix.elapsedMs < startedAt || latestFix?.let { fix.elapsedMs <= it } == true) return false
        latestFix = fix.elapsedMs
        return true
    }

    fun restored(): Boolean = unavailable.also { unavailable = false }

    fun shouldPing(fix: Fix, atStore: Boolean): Boolean {
        val interval = if (atStore) 300_000L else 60_000L
        if (lastPing?.let { fix.elapsedMs - it < interval } == true) return false
        lastPing = fix.elapsedMs
        return true
    }
}
