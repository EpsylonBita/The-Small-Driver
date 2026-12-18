package com.thesmall.driver.core

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

internal class EventWriter(
    private val store: DriverStorage,
    private val queue: EventQueue,
    private val clock: DriverClock,
) {
    fun append(
        kind: EventKind,
        payload: JSONObject = JSONObject(),
        elapsedMs: Long = clock.elapsedMs(),
        userAction: Boolean = kind.userAction,
    ): QueuedEvent {
        val occurredAtMs = when (kind) {
            EventKind.ORDER_ACCEPTED, EventKind.ORDER_DELIVERED, EventKind.ORDER_RETURNED,
            EventKind.OFFER_ACCEPTED, EventKind.OFFER_DECLINED, EventKind.ORDER_PICKED_UP -> clock.wallMs()
            else -> null
        }
        val sequence = store.lastSequence() + 1
        check(sequence > 0)
        // Commit the counter first. A crash here can skip a number but cannot reuse it.
        store.saveSequence(sequence)
        val event = QueuedEvent(
            UUID.randomUUID().toString(), sequence, kind, payload,
            EventTime(elapsedMs, clock.bootCount()), userAction,
            occurredAtMs = occurredAtMs,
        )
        queue.insert(event, replaceArrival = kind == EventKind.ARRIVED_STORE)
        return event
    }
}

internal fun eventBatch(events: List<QueuedEvent>, clock: DriverClock): JSONObject {
    val sentAt = clock.wallMs()
    val now = clock.now()
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
    }
    val entries = JSONArray()
    for (event in events) {
        val occurredAtMs = event.occurredAtMs ?: (sentAt - event.time.ageAt(now))
        entries.put(
            JSONObject()
                .put("client_event_id", event.id)
                .put("seq", event.seq)
                .put("kind", event.kind.wire)
                .put("occurred_at", format.format(Date(occurredAtMs)))
                .put("payload", event.payload),
        )
    }
    return JSONObject().put("sent_at", format.format(Date(sentAt))).put("events", entries)
}
