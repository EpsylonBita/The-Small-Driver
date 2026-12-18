package com.thesmall.driver.core

import org.json.JSONArray
import org.json.JSONObject

internal data class DriverServiceState(
    val keepRunning: Boolean,
    val trackLocation: Boolean,
    val stayAwake: Boolean,
    val onBreak: Boolean,
    val locationUnavailable: Boolean,
    val atStore: Boolean,
    val ringing: List<OrderAlert>,
)

internal class DriverController(
    private val clock: DriverClock,
    private val storage: DriverStorage,
    private val queue: EventQueue,
    private val transport: DriverTransport,
    private val platform: DriverPlatform,
    private val onChange: () -> Unit = {},
) : UploadSession {
    private var record = storage.load()
    private var credential = storage.token()
    private var unpairedByStore = storage.unpairedByStore()
    private val orders = OrdersBook()
    private var offers = OffersBook(record.offerState)
    private var handin: JSONObject? = null
    private var ordersLoadAt: Long? = null
    private var ordersBackoffMs = 2_000L
    private var profilePollAt: Long? = null
    private var profileIntervalMs: Long? = null
    private var ringPulse = 0
    private var ringOpenRequest = 0
    // Memory only: after a restart the break's start is unknown and the screen shows no time.
    private var breakSinceMs: Long? = null
    private var uploadRequested = false
    private val writer = EventWriter(storage, queue, clock)
    private val uploader = EventUploader(queue, clock, transport, this)
    private val dwell = DwellTracker()
    private val watch = LocationWatch()
    private var localDuty: String? = null
    private var serviceWanted = false
    private var serviceRunning = false
    private var locationUnavailable = false
    private var lastError: String? = null
    private var wasOnline = platform.online()

    init {
        if (credential == null) {
            if (record.pairing != null) storage.clear(unpairedByStore)
            record = DriverRecord()
            offers = OffersBook(record.offerState)
            queue.clear()
        } else {
            // A duty-on press must finish in its originating foreground session.
            queue.removePending(EventKind.DUTY_ON)
            updatePendingOrders()
            uploadRequested = !record.blockedByStore &&
                (ORDER_ACTIONS + OFFER_ACTIONS).any { queue.first(it) != null }
        }
    }

    fun state(): JSONObject {
        val driver = record.pairing?.optJSONObject("driver")
        val store = record.store
        val terminal = record.pairing?.optJSONObject("terminal")
        val location = platform.locationStatus()
        val paired = credential != null
        val blockedReason = when {
            !paired -> "not_paired"
            record.blockedByStore -> "switched_off_by_store"
            record.shiftOpen == false -> "no_open_shift"
            else -> null
        }
        return JSONObject()
            .put("paired", paired)
            .put("driver", driver?.let { JSONObject()
                .put("first_name", it.stringOrNull("first_name").json())
                .put("last_name", it.stringOrNull("last_name").json()) }.json())
            .put("store", store?.let { JSONObject()
                .put("name", it.stringOrNull("name").json())
                .put("has_coordinates", record.storeZone() != null) }.json())
            .put("terminal", terminal?.let { JSONObject()
                .put("name", it.stringOrNull("name").json()) }.json())
            .put("duty_status", localDuty ?: record.duty)
            .put("availability", record.availability)
            .put("availability_since", record.state?.stringOrNull("availability_since").json())
            .put("uncertainty_reason", record.state?.stringOrNull("uncertainty_reason").json())
            .put("shift_open", record.shiftOpen == true)
            .put("service_running", serviceRunning)
            .put("service_wanted", serviceWanted)
            .put("orders_revision", orders.latestRevision.json())
            .put("orders_version", orders.version + offers.version)
            .put("orders_count", orders.count + pickedUpCount())
            .put("orders_to_deliver", orders.toDeliver + pickedUpCount())
            .put("ringing_count", ringingOrders().size)
            .put("dispatch_notices", offers.visibleNotices())
            .put("accepts_waiting", (!online() || uploader.retryAt != null) &&
                (queue.first(EventKind.ORDER_ACCEPTED) != null ||
                    queue.first(EventKind.OFFER_ACCEPTED) != null ||
                    queue.first(EventKind.OFFER_DECLINED) != null))
            .put("ring_pulse", ringPulse)
            .put("ring_open_request", ringOpenRequest)
            .put("handin", handin.json())
            .put("unpaired_by_store", unpairedByStore)
            .put("break_since_ms", breakSinceMs.takeIf { (localDuty ?: record.duty) == "on_break" }.json())
            .put("location_permission", if (location.granted) "granted" else "denied")
            .put("location_enabled", location.enabled)
            .put("connection", if (online()) "online" else "offline")
            .put("pending_events", queue.count())
            .put("blocked_reason", blockedReason.json())
            .put("last_refusal", record.lastRefusal.json())
            .put("mode", record.mode.json())
    }

    fun diagnostics() = JSONObject()
        .put("queue_length", queue.count())
        .put("set_aside_count", queue.setAsideCount())
        .put("last_error_code", lastError.json())

    fun serviceState(): DriverServiceState {
        val tracking = serviceWanted && localDuty == "on_duty"
        val ringing = ringingOrders()
        return DriverServiceState(
            keepRunning = serviceWanted,
            trackLocation = tracking && platform.locationStatus().available,
            stayAwake = tracking || (serviceWanted && (queue.count() > 0 || pollInterval() != null)) ||
                ringing.isNotEmpty(),
            onBreak = localDuty == "on_break",
            locationUnavailable = locationUnavailable,
            atStore = record.availability == "at_store",
            ringing = ringing,
        )
    }

    fun pair(code: String, pin: String, label: String, appVersion: String): JSONObject {
        if (credential != null) throw DriverFailure("ALREADY_PAIRED")
        if (code.length > 128 || pin.length > 128) throw DriverFailure("VALIDATION_ERROR")
        val body = JSONObject().put("code", code).put("pin", pin).put(
            "device", JSONObject().put("platform", "android").put("label", label.take(120))
                .put("app_version", appVersion.take(40)),
        )
        val response = request("POST", "/pair", body = body)
        val token = response.body.stringOrNull("token") ?: fail("INVALID_RESPONSE")
        val profile = JSONObject(response.body.toString()).apply { remove("token") }
        if (profile.stringOrNull("device_id") == null) fail("INVALID_RESPONSE")
        val paired = DriverRecord(pairing = profile).applyResponse(response.body)
        queue.clear()
        storage.pair(token, paired)
        credential = token
        unpairedByStore = false
        record = paired
        offers = OffersBook(record.offerState)
        orders.clear(resetRevision = true)
        uploader.reset()
        diagnostic(null)
        // Pairing is already durable. An interrupted profile refresh can be repeated.
        runCatching { refresh() }
        return state()
    }

    fun refresh(): JSONObject {
        val token = credential ?: return state()
        val queueDutyOff = refreshProfile(token)
        if (queueDutyOff || queue.count() > 0) flushEvents(force = true)
        return state()
    }

    fun getOrders(): JSONObject {
        requirePairing()
        return ordersSnapshot()
    }

    fun refreshOrders(): JSONObject {
        requirePairing()
        loadOrders()
        return ordersSnapshot()
    }

    fun markAccepted(orderIds: Collection<String>): JSONObject {
        requirePairing()
        if (record.shiftOpen != true) fail("NO_OPEN_SHIFT")
        if (record.blockedByStore) fail("DISPATCH_DISABLED")
        var queued = false
        try {
            for (id in orderIds.distinct().filter(orders::canAccept)) {
                append(EventKind.ORDER_ACCEPTED, JSONObject().put("order_id", id))
                queued = true
            }
        } finally {
            if (queued) {
                updatePendingOrders()
                uploadRequested = true
                onChange()
            }
        }
        return ordersSnapshot()
    }

    fun dismissTakenBack(orderId: String): JSONObject {
        requirePairing()
        orders.dismissTakenBack(orderId)
        return ordersSnapshot()
    }

    fun markOffers(kind: EventKind, orderIds: Collection<String>): JSONObject {
        requirePairing()
        require(kind in OFFER_ACTIONS)
        if (record.shiftOpen != true) fail("NO_OPEN_SHIFT")
        if (record.blockedByStore) fail("DISPATCH_DISABLED")
        when (localDuty ?: record.duty) {
            "on_duty" -> Unit
            "on_break" -> fail("ON_BREAK")
            else -> fail("OFF_DUTY")
        }
        var queued = false
        try {
            for (id in orderIds.distinct()) {
                val offer = offers.actionTarget(kind, id) ?: continue
                offers.remember(id, offer)
                save(record)
                append(kind, JSONObject().put("order_id", id))
                // Founder, 17/12/2026: an offer reaches him only at the store for an order that is
                // ready on the counter, so «Αποδοχή» is also «Παρέλαβα». The accept goes first.
                if (kind == EventKind.OFFER_ACCEPTED) append(EventKind.ORDER_PICKED_UP, JSONObject().put("order_id", id))
                queued = true
            }
        } finally {
            if (queued) {
                updatePendingOrders()
                uploadRequested = true
                onChange()
            }
        }
        return ordersSnapshot()
    }

    fun acceptRingingOrders(ids: List<String>, offer: Boolean) {
        val shown = ringingOrders().filter { it.offer == offer }.mapTo(hashSetOf()) { it.id }
        val selected = ids.filter { it in shown }
        if (selected.isEmpty()) return
        if (offer) markOffers(EventKind.OFFER_ACCEPTED, selected) else markAccepted(selected)
    }

    fun dismissDispatchNotice(id: String): JSONObject {
        requirePairing()
        offers.dismiss(id)
        save(record)
        return state()
    }

    fun ringSounded() {
        if (ringingOrders().isNotEmpty()) ringPulse++
    }

    fun openRingScreen(): Boolean {
        if (ringingOrders().isEmpty()) return false
        ringOpenRequest++
        return true
    }

    fun markDelivered(orderId: String): JSONObject {
        requirePairing()
        if (!orders.canDeliver(orderId)) fail("ORDER_NOT_FOUND")
        return queueOrderAction(EventKind.ORDER_DELIVERED, JSONObject().put("order_id", orderId))
    }

    fun markReturned(orderId: String, reason: String): JSONObject {
        requirePairing()
        if (reason !in RETURN_REASONS) fail("VALIDATION_ERROR")
        if (!orders.canDeliver(orderId)) fail("ORDER_NOT_FOUND")
        return queueOrderAction(EventKind.ORDER_RETURNED, JSONObject().put("order_id", orderId).put("reason", reason))
    }

    fun activityVisibilityChanged() {
        val interval = pollInterval()
        if (interval != profileIntervalMs || profilePollAt == null) {
            profilePollAt = interval?.let { clock.elapsedMs() + it }
            profileIntervalMs = interval
        }
    }

    fun goOnDuty(): JSONObject {
        requirePairing()
        if (!online()) fail("OFFLINE")
        platform.checkServiceStart()
        if (record.blockedByStore) refresh()
        flushEvents(force = true).error?.let { fail(it) }
        val event = append(EventKind.DUTY_ON)
        val result = try {
            flushEvents(force = true, watch = event)
        } finally {
            // An ambiguous response may have reached the server. A fresh press is
            // required before tracking, even if the previous request reached it.
            queue.remove(listOf(event.id))
        }
        requireDecision(result)
        if (credential == null || record.blockedByStore || record.shiftOpen == false) {
            fail(result.error ?: "NO_OPEN_SHIFT")
        }
        try {
            beginTracking()
        } catch (failure: DriverFailure) {
            runCatching { goOffDuty() }
            fail(failure.code)
        }
        return state()
    }

    fun goOffDuty(): JSONObject {
        requirePairing()
        val event = append(EventKind.DUTY_OFF)
        localDuty = "off_duty"
        stopTracking()
        onChange()
        sendAction(event)
        return state()
    }

    fun startBreak(): JSONObject {
        requirePairing()
        val event = append(EventKind.BREAK_START)
        localDuty = "on_break"
        breakSinceMs = clock.wallMs()
        dwell.resetEvidence()
        onChange()
        sendAction(event)
        return state()
    }

    fun endBreak(): JSONObject {
        requirePairing()
        if (record.blockedByStore) refresh()
        if (!serviceWanted) platform.checkServiceStart()
        if (record.shiftOpen == false) fail("NO_OPEN_SHIFT")
        val event = append(EventKind.BREAK_END)
        try {
            beginTracking()
        } catch (failure: DriverFailure) {
            queue.remove(listOf(event.id))
            fail(failure.code)
        }
        sendAction(event)
        return state()
    }

    fun manualReturn(): JSONObject {
        requirePairing()
        val event = append(EventKind.RETURNED_MANUAL)
        sendAction(event)
        return state()
    }

    fun unpair(): JSONObject {
        val token = credential
        stopTracking()
        onChange()
        val response = try {
            token?.let { if (online()) transport.request("POST", "/unpair", it) else HttpResult(0) }
        } finally {
            clearPairing()
        }
        if (response != null && response.status != 200) fail(response.error)
        return state()
    }

    fun serviceAttached() {
        serviceRunning = serviceWanted
    }

    fun serviceDetached() {
        serviceRunning = false
        serviceWanted = false
        localDuty = null
        watch.reset()
        dwell.resetVisit()
    }

    fun serviceStartFailed() {
        serviceDetached()
        if (credential != null) {
            append(EventKind.DUTY_OFF, userAction = false)
            flushEvents(force = true)
        }
        diagnostic("SERVICE_START_FAILED")
    }

    fun locationFailed() {
        if (checkLocation(locationUsable = false)) flushEvents()
    }

    fun onFix(fix: Fix) {
        if (!isTracking() || !platform.locationStatus().available) return
        val now = clock.elapsedMs()
        if (!watch.accept(fix, now)) return
        val atStore = record.availability == "at_store"
        if (watch.restored()) {
            locationUnavailable = false
            append(EventKind.LOCATION_RESTORED)
        }
        if (now - fix.elapsedMs <= fixAgeLimitMs()) {
            when (val event = dwell.fix(fix, record.storeZone(), atStore)) {
                is ZoneEvent.Arrived -> append(
                    EventKind.ARRIVED_STORE, fix.payload().put("dwell_seconds", event.dwellSeconds), fix.elapsedMs,
                )
                ZoneEvent.Left -> {
                    append(EventKind.LEFT_STORE, elapsedMs = fix.elapsedMs)
                    queue.removePending(EventKind.ARRIVED_STORE)
                }
                null -> Unit
            }
        }
        if (watch.shouldPing(fix, atStore)) {
            append(EventKind.LOCATION, fix.locationPayload(), fix.elapsedMs)
        }
        if (queue.count() > 0) flushEvents()
    }

    fun onConnectivityChanged(appVisible: Boolean, newlyAvailable: Boolean = false) {
        val online = online()
        // A "stopped" that never left the phone still has to reach the store, service or not.
        val wanted = serviceWanted || appVisible || queue.count() > 0
        if ((newlyAvailable || !wasOnline) && online && wanted && !record.blockedByStore && credential != null) {
            uploader.reset()
            flushEvents(force = true)
        }
        wasOnline = online
    }

    fun tick() {
        activityVisibilityChanged()
        uploader.expireManual()
        if (record.blockedByStore) return
        // Retries outlive the service: a duty-off sent with no signal must not wait for the app to reopen.
        val lost = serviceWanted && checkLocation(platform.locationStatus().available)
        val retryDue = uploader.retryAt?.let { clock.elapsedMs() >= it } ?: false
        if (lost || retryDue || uploadRequested) flushEvents(force = uploadRequested)

        val token = credential
        if (token != null && isDue(profilePollAt)) {
            if (runCatching { refreshProfile(token) }.getOrDefault(false)) flushEvents()
        }
        if (credential != null && !record.blockedByStore && isDue(ordersLoadAt)) loadOrders()
    }

    fun nextWake(): Long? {
        activityVisibilityChanged()
        val now = clock.elapsedMs()
        val retry = uploader.retryAt.takeIf { serviceWanted || queue.count() > 0 }
        val healthCheck = (now + 5_000L).takeIf { isTracking() }
        val upload = now.takeIf { uploadRequested && !record.blockedByStore }
        return listOfNotNull(retry, healthCheck, uploader.nextManualExpiry(), upload, profilePollAt, ordersLoadAt)
            .minOrNull()
    }

    override fun token(): String? = credential
    override fun online(): Boolean = platform.online()
    override fun manualAgeLimitMs(): Long = record.thresholds.optInt("max_manual_age_seconds", 120) * 1_000L
    override fun fixAgeLimitMs(): Long = record.thresholds.optInt("max_fix_age_seconds", 30) * 1_000L

    override fun refused(event: QueuedEvent, code: String) {
        if (event.kind in OFFER_ACTIONS) {
            offers.resolve(event, applied = false, refusal = code)
            save(record)
            scheduleOrdersLoad()
        } else if (event.userAction) save(withRefusal(record, event, code))
        diagnostic(code)
    }

    override fun queueChanged() {
        updatePendingOrders()
        onChange()
    }

    override fun accepted(body: JSONObject, decisions: Map<QueuedEvent, EventDecision>) {
        applyServerRecord(body, decisions)
    }

    override fun blocked(response: HttpResult): Boolean {
        if (response.status == 401 && response.error in REVOKED) {
            clearPairing(revokedByStore = true)
            return true
        }
        val handinCleared = (response.status == 401 || response.status == 403) && handin != null
        if (response.status == 401 || response.status == 403) {
            handin = null
            orders.clear()
            resetOrdersLoad()
        }
        if (response.status == 403 && response.error in DISABLED) {
            save(record.copy(blockedByStore = true))
            localDuty = null
            stopTracking()
            uploader.reset()
            uploadRequested = false
            activityVisibilityChanged()
            onChange()
            return true
        }
        if (handinCleared) onChange()
        return false
    }

    override fun diagnostic(code: String?) {
        lastError = code
    }

    private fun refreshProfile(token: String): Boolean {
        profilePollAt = null
        try {
            return applyServerRecord(request("GET", "/me", token).body, emptyMap(), publishChanges = true)
        } finally {
            activityVisibilityChanged()
        }
    }

    private fun loadOrders() {
        val token = credential ?: return
        ordersLoadAt = null
        val response = if (online()) transport.request("GET", "/orders", token) else HttpResult(0)
        val body = response.body
        val revision = body.opt("orders_revision") as? String
        val open = body.optJSONObject("shift")?.opt("open") as? Boolean
        val list = body.optJSONArray("orders")
        if (response.status == 200) {
            if (open != null && (record.shiftOpen != open || record.blockedByStore)) {
                val shift = (record.shift?.let { JSONObject(it.toString()) } ?: JSONObject()).put("open", open)
                val profile = JSONObject().put("shift", shift).put("handin", body.optJSONObject("handin"))
                if (applyServerRecord(profile, emptyMap())) uploadRequested = true
            } else {
                updateHandin(body, record.shiftOpen)
            }
            orders.observeRevision(revision)
        } else {
            blocked(response)
        }
        if (credential == null) return
        if (response.status != 200 || revision == null || open == null || list == null) {
            orders.loadFailed()
            if (!record.blockedByStore && record.shiftOpen != false && response.status != 401 && response.status != 403) {
                ordersLoadAt = clock.elapsedMs() + ordersBackoffMs
                ordersBackoffMs = (ordersBackoffMs * 2).coerceAtMost(60_000L)
            }
            onChange()
            return
        }

        val watchAlerts = alertPolicy().active
        val collected = offers.load(body.optJSONArray("offers"), body.optJSONArray("refused_pickups"), list, open)
        if (offers.stored().toString() != record.offerState.toString()) save(record)
        orders.load(list, revision, body.optInt("hidden_platform_orders"), open, clock.wallMs(), watchAlerts, collected)
        updatePendingOrders()
        resetOrdersLoad()
        onChange()
    }

    private fun resetOrdersLoad() {
        ordersLoadAt = null
        ordersBackoffMs = 2_000L
    }

    private fun scheduleOrdersLoad() {
        if (ordersLoadAt == null) ordersLoadAt = clock.elapsedMs()
    }

    private fun queueOrderAction(kind: EventKind, payload: JSONObject): JSONObject {
        append(kind, payload)
        updatePendingOrders()
        uploadRequested = true
        onChange()
        return ordersSnapshot()
    }

    private fun updatePendingOrders() {
        if (orders.count > 0) {
            orders.updatePending(
                queue.pending(EventKind.ORDER_DELIVERED), queue.pending(EventKind.ORDER_RETURNED),
                queue.pending(EventKind.ORDER_ACCEPTED),
            )
        }
        offers.updatePending(OFFER_ACTIONS.flatMap { queue.pending(it) })
    }

    private fun ordersOpen() = record.shiftOpen == true && !record.blockedByStore

    private fun pickedUpCount() = if (ordersOpen()) offers.pickedUpCount else 0

    private fun ordersSnapshot() = orders.snapshot(ordersOpen())
        .put("offers", if (ordersOpen()) offers.snapshot() else JSONArray())
        .put("pending_declines", if (ordersOpen()) offers.pendingDeclines() else JSONArray())

    private fun alertPolicy() = OrderAlertPolicy(
        serviceRunning, credential != null, record.shiftOpen == true, record.blockedByStore, localDuty ?: record.duty,
    )

    private fun ringingOrders(): List<OrderAlert> {
        val policy = alertPolicy()
        return policy.ringing(orders.alerts).ifEmpty { policy.ringingOffers(offers.alerts) }
    }

    private fun pollInterval() = alertPolicy().profileIntervalMs(
        visible = platform.appVisible(),
        ordersToDeliver = orders.toDeliver + pickedUpCount(),
        ringing = ringingOrders().isNotEmpty(),
        atStore = record.availability == "at_store",
        offerWork = offers.hasWork,
    )

    private fun isDue(deadline: Long?) = deadline != null && clock.elapsedMs() >= deadline

    private fun flushEvents(force: Boolean = false, watch: QueuedEvent? = null): UploadResult {
        uploadRequested = false
        return uploader.flush(force, watch)
    }

    private fun applyServerRecord(
        body: JSONObject,
        decisions: Map<QueuedEvent, EventDecision>,
        publishChanges: Boolean = false,
    ): Boolean {
        var updated = record.applyResponse(body)
        for ((event, decision) in decisions) {
            val refusal = decision.refusal
            val applied = decision.applied || (decision.status == "duplicate" && refusal == null)
            if (event.kind in OFFER_ACTIONS) {
                offers.resolve(event, applied, refusal)
                scheduleOrdersLoad()
                continue
            }
            if (event.kind in ORDER_ACTIONS) {
                val id = event.payload.stringOrNull("order_id") ?: continue
                if (applied) orders.resolveAlert(id, applied = true)
                if (event.kind == EventKind.ORDER_ACCEPTED) {
                    if (refusal in ORDER_RELOAD_REFUSALS) {
                        orders.resolveAlert(id, applied = false)
                        scheduleOrdersLoad()
                        continue
                    }
                    if (applied) scheduleOrdersLoad()
                }
            }
            refusal?.let { updated = withRefusal(updated, event, it) }
        }
        val closed = body.optJSONObject("shift")?.optBoolean("open") == false
        val closing = closed && record.shiftOpen != false
        if (closing) {
            orders.clear()
            resetOrdersLoad()
            offers.load(null, null, JSONArray(), open = false)
        }
        val needsOff = closed && (record.shiftOpen != false || serviceWanted || updated.duty != "off_duty") &&
            queue.first(EventKind.DUTY_OFF) == null
        if (needsOff) append(EventKind.DUTY_OFF, userAction = false)
        val breakEndPending = queue.first(EventKind.BREAK_END)?.let { pending ->
            decisions.keys.none { it.id == pending.id }
        } == true
        if (closed || (serviceWanted && updated.duty == "off_duty" && !breakEndPending)) {
            localDuty = if (closed) "off_duty" else null
            stopTracking()
        }
        save(updated)
        val handinChanged = updateHandin(body, updated.shiftOpen)
        val revision = body.opt("orders_revision") as? String
        val changed = orders.observeRevision(revision)
        if (revision != null && revision != orders.revision && (!closed || changed)) scheduleOrdersLoad()
        if (decisions.any { (event, decision) ->
                (event.kind == EventKind.ORDER_DELIVERED || event.kind == EventKind.ORDER_RETURNED) &&
                    decision.refusal in ORDER_RELOAD_REFUSALS
            }
        ) scheduleOrdersLoad()
        activityVisibilityChanged()
        if (publishChanges && (changed || closing || handinChanged)) onChange()
        return needsOff
    }

    private fun updateHandin(body: JSONObject, shiftOpen: Boolean?): Boolean {
        val source = body.optJSONObject("handin")?.takeUnless { shiftOpen == false }
        val value = source?.let { fields ->
            JSONObject().apply {
                for (key in HANDIN_AMOUNTS) (fields.opt(key) as? Number)?.let { put(key, it) }
                for (key in HANDIN_TEXT) (fields.opt(key) as? String)?.let { put(key, it) }
            }
        }
        if (value?.toString() == handin?.toString()) return false
        handin = value
        return true
    }

    private fun withRefusal(value: DriverRecord, event: QueuedEvent, code: String): DriverRecord =
        if (event.userAction && event.seq >= value.lastRefusalSeq) {
            value.copy(lastRefusal = code, lastRefusalSeq = event.seq)
        } else value

    private fun save(value: DriverRecord) {
        val updated = value.copy(offerState = offers.stored())
        storage.save(updated)
        record = updated
    }

    private fun clearPairing(revokedByStore: Boolean = false) {
        stopTracking()
        unpairedByStore = unpairedByStore || revokedByStore
        storage.clear(unpairedByStore)
        credential = null
        record = DriverRecord()
        offers = OffersBook(record.offerState)
        localDuty = null
        uploader.reset()
        uploadRequested = false
        profilePollAt = null
        handin = null
        orders.clear(resetRevision = true)
        resetOrdersLoad()
        queue.clear()
        diagnostic(null)
        onChange()
    }

    private fun requirePairing() {
        if (credential == null) fail("NOT_PAIRED")
    }

    private fun request(method: String, path: String, token: String? = null, body: JSONObject? = null): HttpResult {
        val response = if (online()) transport.request(method, path, token, body) else HttpResult(0)
        if (response.status != 200) {
            if (token != null) blocked(response)
            fail(response.error)
        }
        return response
    }

    private fun requireDecision(result: UploadResult) {
        if (result.decision?.applied != true) {
            fail(result.decision?.refusal ?: result.error ?: "DUTY_NOT_APPLIED")
        }
    }

    private fun sendAction(event: QueuedEvent) {
        val result = flushEvents(force = true, watch = event)
        if (result.decision?.status == "recorded" && record.duty == "off_duty" &&
            event.kind in setOf(EventKind.BREAK_START, EventKind.BREAK_END)
        ) {
            localDuty = null
            stopTracking()
        }
        result.decision?.refusal?.let { fail(it) }
        if (result.error in REVOKED || result.error in DISABLED) fail(checkNotNull(result.error))
    }

    private fun beginTracking() {
        if (!serviceWanted) {
            platform.startService()
            serviceWanted = true
            locationUnavailable = record.state?.stringOrNull("uncertainty_reason") == "location_unavailable" ||
                queue.first(EventKind.LOCATION_UNAVAILABLE) != null
        }
        localDuty = "on_duty"
        dwell.resetEvidence()
        watch.start(clock.elapsedMs(), locationUnavailable)
        onChange()
    }

    private fun stopTracking() {
        if (serviceWanted) platform.stopService()
        serviceWanted = false
        serviceRunning = false
        locationUnavailable = false
        watch.reset()
        dwell.resetVisit()
    }

    private fun isTracking() = serviceWanted && localDuty == "on_duty"

    private fun checkLocation(locationUsable: Boolean): Boolean {
        if (!isTracking() || !watch.check(clock.elapsedMs(), locationUsable)) return false
        append(EventKind.LOCATION_UNAVAILABLE)
        locationUnavailable = true
        dwell.resetEvidence()
        return true
    }

    private fun append(
        kind: EventKind,
        payload: JSONObject = JSONObject(),
        elapsedMs: Long = clock.elapsedMs(),
        userAction: Boolean = kind.userAction,
    ): QueuedEvent = writer.append(kind, payload, elapsedMs, userAction)

    private fun fail(code: String): Nothing {
        diagnostic(code)
        throw DriverFailure(code)
    }

    private companion object {
        val ORDER_ACTIONS = setOf(EventKind.ORDER_DELIVERED, EventKind.ORDER_RETURNED, EventKind.ORDER_ACCEPTED)
        val RETURN_REASONS = setOf("wrong_assignment", "cannot_deliver", "customer_unreachable", "other")
        val ORDER_RELOAD_REFUSALS = setOf("ORDER_NOT_YOURS", "ALREADY_DELIVERED", "ALREADY_RETURNED")
        val HANDIN_AMOUNTS = listOf(
            "total_cents", "opening_float_cents", "cash_from_orders_cents", "expenses_cents", "kept_tips_cents",
        )
        val HANDIN_TEXT = listOf("currency", "computed_at")
        val REVOKED = setOf("DRIVER_DEVICE_REVOKED", "DRIVER_AUTH_REQUIRED")
        val DISABLED = setOf("DISPATCH_DISABLED", "MODULE_REQUIRED")
    }
}
