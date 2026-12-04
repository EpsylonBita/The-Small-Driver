package com.thesmall.driver

import com.thesmall.driver.core.*
import org.json.JSONArray
import org.json.JSONObject

internal class FakeClock : DriverClock {
    var elapsed = 1_000L
    var wall = 1_784_000_000_000L
    var boot = 5
    override fun elapsedMs() = elapsed
    override fun wallMs() = wall
    override fun bootCount() = boot
}

internal class MemoryStorage : DriverStorage {
    var credential: String? = "fixture-token"
    var record = DriverRecord(
        pairing = JSONObject().put("device_id", "fixture-device")
            .put("driver", JSONObject().put("first_name", "Test"))
            .put("store", JSONObject().put("name", "Store").put("latitude", 0).put("longitude", 0)),
        shift = JSONObject().put("open", true),
    )
    private var sequence = 0L
    private var revokedByStore = false

    override fun load() = record
    override fun token() = credential
    override fun save(record: DriverRecord) { this.record = record }
    override fun pair(token: String, record: DriverRecord) {
        credential = token
        save(record)
        sequence = 0
        revokedByStore = false
    }
    override fun unpairedByStore() = revokedByStore
    override fun clear(unpairedByStore: Boolean) {
        revokedByStore = unpairedByStore
        credential = null
        record = DriverRecord()
        sequence = 0
    }
    override fun lastSequence() = sequence
    override fun saveSequence(sequence: Long) { this.sequence = sequence }
}

internal class MemoryQueue : EventQueue {
    private val events = sortedMapOf<Long, QueuedEvent>()
    private val aside = mutableSetOf<String>()
    var failNextInsert = false

    override fun insert(event: QueuedEvent, replaceArrival: Boolean) {
        if (failNextInsert) {
            failNextInsert = false
            error("Simulated process failure")
        }
        if (replaceArrival) removePending(EventKind.ARRIVED_STORE)
        check(events.put(event.seq, event) == null)
    }

    override fun pending(limit: Int) = events.values.asSequence().filter { it.id !in aside }.take(limit).toList()
    override fun pending(kind: EventKind) = pending(Int.MAX_VALUE).filter { it.kind == kind }
    override fun first(kind: EventKind) = pending(kind).firstOrNull()
    override fun remove(ids: Collection<String>) { events.values.removeAll { it.id in ids } }
    override fun removePending(kind: EventKind) { events.values.removeAll { it.kind == kind && it.id !in aside } }
    override fun setAside(id: String) { aside.add(id) }
    override fun count() = events.size - aside.size
    override fun setAsideCount() = aside.size
    override fun clear() {
        events.clear()
        aside.clear()
    }
}

internal class FakePlatform : DriverPlatform {
    var connected = true
    var visible = false
    var permission = true
    var locationEnabled = true
    var starts = 0
    var stops = 0

    override fun online() = connected
    override fun appVisible() = visible
    override fun locationStatus() = LocationStatus(permission, locationEnabled)
    override fun checkServiceStart() = Unit
    override fun startService() { starts++ }
    override fun stopService() { stops++ }
}

internal class FakeTransport : DriverTransport {
    val posts = mutableListOf<List<JSONObject>>()
    val requests = mutableListOf<Pair<String, String>>()
    var duty = "off_duty"
    var availability = "unknown"
    var shiftOpen = true
    var meResponse: () -> HttpResult = { accepted(emptyList(), duty, availability, shiftOpen) }
    var ordersResponse: () -> HttpResult = { failed(503, "INTERNAL_ERROR") }
    var response: (List<JSONObject>) -> HttpResult = { events ->
        for (event in events) {
            when (event.getString("kind")) {
                "duty_on", "break_end" -> duty = "on_duty"
                "duty_off" -> duty = "off_duty"
                "break_start" -> duty = "on_break"
                "arrived_store", "returned_manual" -> availability = "at_store"
                "left_store" -> availability = "away"
            }
        }
        accepted(events, duty, availability, shiftOpen)
    }

    override fun request(method: String, path: String, token: String?, body: JSONObject?): HttpResult {
        requests += method to path
        when (method to path) {
            "GET" to "/me" -> return meResponse()
            "GET" to "/orders" -> return ordersResponse()
            "POST" to "/unpair" -> return HttpResult(200)
            "POST" to "/pair" -> return HttpResult(200, JSONObject()
                .put("device_id", "new-fixture-device").put("token", "new-fixture-token"))
        }
        check(method == "POST" && path == "/events")
        val array = checkNotNull(body).getJSONArray("events")
        val batch = (0 until array.length()).map(array::getJSONObject)
        posts.add(batch)
        return response(batch)
    }

    companion object {
        fun accepted(
            events: List<JSONObject>,
            duty: String = "on_duty",
            availability: String = "away",
            shiftOpen: Boolean = true,
            status: String = "applied",
            refusal: String? = null,
        ) = HttpResult(
            200,
            JSONObject().put("results", JSONArray(events.map { decision(it, status, refusal) }))
                .put("state", JSONObject().put("duty_status", duty).put("availability", availability))
                .put("shift", JSONObject().put("open", shiftOpen))
                .put("thresholds", JSONObject().put("max_manual_age_seconds", 30)),
        )

        fun decision(event: JSONObject, status: String, refusal: String? = null) = JSONObject()
            .put("client_event_id", event.getString("client_event_id"))
            .put("status", status).put("refusal_code", refusal ?: JSONObject.NULL)

        fun failed(status: Int, code: String) = HttpResult(status, JSONObject().put("error", code))
    }
}

internal class Fixture {
    val clock = FakeClock()
    val store = MemoryStorage()
    val queue = MemoryQueue()
    val transport = FakeTransport()
    val platform = FakePlatform()
    val published = mutableListOf<JSONObject>()
    val driver = newController()
    fun newController(): DriverController {
        lateinit var controller: DriverController
        controller = DriverController(clock, store, queue, transport, platform) { published += controller.state() }
        return controller
    }
    val writer = EventWriter(store, queue, clock)

    fun fixAt(seconds: Long, meters: Double = 0.0, accuracy: Double = 3.0, delayMs: Long = 0L) {
        val elapsed = seconds * 1_000
        clock.elapsed = elapsed + delayMs
        driver.onFix(Fix(0.0, meters / 111_195, accuracy, elapsed * 1_000_000))
    }

    fun uploaded(kind: EventKind) = transport.posts.flatten().filter { it.getString("kind") == kind.wire }
}
