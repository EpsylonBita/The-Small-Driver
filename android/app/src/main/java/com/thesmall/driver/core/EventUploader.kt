package com.thesmall.driver.core

import org.json.JSONObject

internal data class EventDecision(val status: String, val refusal: String?) {
    val applied get() = status == "applied"
}

internal data class UploadResult(val decision: EventDecision?, val error: String?)

internal interface UploadSession {
    fun token(): String?
    fun online(): Boolean
    fun manualAgeLimitMs(): Long
    fun fixAgeLimitMs(): Long
    fun refused(event: QueuedEvent, code: String)
    fun queueChanged()
    fun accepted(body: JSONObject, decisions: Map<QueuedEvent, EventDecision>)
    fun blocked(response: HttpResult): Boolean
    fun diagnostic(code: String?)
}

internal class EventUploader(
    private val queue: EventQueue,
    private val clock: DriverClock,
    private val transport: DriverTransport,
    private val session: UploadSession,
) {
    var retryAt: Long? = null
        private set
    private var backoffMs = 2_000L
    private var lastFailure: String? = null

    fun reset() {
        retryAt = null
        lastFailure = null
        backoffMs = 2_000L
    }

    fun nextManualExpiry(): Long? {
        val event = queue.first(EventKind.RETURNED_MANUAL) ?: return null
        val now = clock.now()
        return if (event.time.bootCount < 0 || event.time.bootCount != now.bootCount) now.elapsedMs
        else event.time.elapsedMs + session.manualAgeLimitMs() + 1L
    }

    fun expireManual() {
        while (true) {
            val event = queue.first(EventKind.RETURNED_MANUAL) ?: return
            if (event.time.ageAt(clock.now()) <= session.manualAgeLimitMs()) return
            queue.remove(listOf(event.id))
            session.refused(event, "STALE_FIX")
        }
    }

    fun flush(force: Boolean = false, watch: QueuedEvent? = null): UploadResult {
        expireManual()
        val token = session.token() ?: return UploadResult(null, "NOT_PAIRED")
        if (!force && retryAt?.let { clock.elapsedMs() < it } == true) return UploadResult(null, lastFailure)

        var decision: EventDecision? = null
        while (true) {
            val batch = queue.pending(50)
            if (batch.isEmpty()) {
                reset()
                return UploadResult(decision, null)
            }
            val error = send(batch, token) { event, result ->
                if (event.id == watch?.id) decision = result
            }
            if (error != null) return UploadResult(decision, error)
        }
    }

    private fun send(
        candidates: List<QueuedEvent>,
        token: String,
        decide: (QueuedEvent, EventDecision) -> Unit,
    ): String? {
        val now = clock.now()
        val batch = candidates.filter { event ->
            val limit = when (event.kind) {
                EventKind.RETURNED_MANUAL -> session.manualAgeLimitMs()
                EventKind.ARRIVED_STORE -> session.fixAgeLimitMs()
                else -> return@filter true
            }
            if (event.time.ageAt(now) <= limit) return@filter true
            queue.remove(listOf(event.id))
            if (event.kind == EventKind.RETURNED_MANUAL) {
                session.refused(event, "STALE_FIX")
                decide(event, EventDecision("recorded", "STALE_FIX"))
            }
            false
        }
        if (batch.isEmpty()) return null

        val response = if (session.online()) {
            transport.request("POST", "/events", token, eventBatch(batch, clock))
        } else {
            HttpResult(0)
        }
        if (response.status == 200) {
            val results = response.body.optJSONArray("results") ?: return retry("INVALID_RESPONSE")
            val byId = batch.associateBy { it.id }
            val decisions = buildMap {
                for (index in 0 until results.length()) {
                    val entry = results.optJSONObject(index) ?: continue
                    val event = byId[entry.optString("client_event_id")] ?: continue
                    val status = entry.optString("status")
                    if (status in ACKNOWLEDGED) {
                        val refusal = entry.stringOrNull("refusal_code")?.takeIf {
                            it.matches(Regex("[A-Z0-9_]{1,64}"))
                        }
                        put(event, EventDecision(status, refusal))
                    }
                }
            }
            // Save the server state before deleting acknowledged rows. A crash between
            // the two writes leaves safe, idempotent retries carrying the same IDs.
            session.accepted(response.body, decisions)
            queue.remove(decisions.keys.map { it.id })
            session.queueChanged()
            decisions.forEach(decide)
            if (decisions.size < batch.size) return retry("INVALID_RESPONSE")
            reset()
            return null
        }

        val code = response.error
        if (response.status == 400 && code == "VALIDATION_ERROR") {
            session.diagnostic(code)
            if (batch.size == 1) {
                val event = batch.single()
                queue.setAside(event.id)
                session.refused(event, code)
                session.queueChanged()
                val decision = EventDecision("recorded", code)
                decide(event, decision)
                return null
            }
            val middle = batch.size / 2
            return send(batch.subList(0, middle), token, decide)
                ?: send(batch.subList(middle, batch.size), token, decide)
        }
        if (session.blocked(response)) {
            reset()
            session.diagnostic(code)
            return code
        }
        return retry(code)
    }

    private fun retry(code: String): String {
        lastFailure = code
        retryAt = clock.elapsedMs() + backoffMs
        backoffMs = (backoffMs * 2).coerceAtMost(60_000L)
        session.diagnostic(code)
        return code
    }

    private companion object {
        val ACKNOWLEDGED = setOf("applied", "recorded", "duplicate")
    }
}
