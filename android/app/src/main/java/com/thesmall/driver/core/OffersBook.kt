package com.thesmall.driver.core

import org.json.JSONArray
import org.json.JSONObject

internal val OFFER_ACTIONS = setOf(EventKind.OFFER_ACCEPTED, EventKind.OFFER_DECLINED, EventKind.ORDER_PICKED_UP)

internal class OffersBook(saved: JSONObject) {
    private val tracked = saved.optJSONArray("tracked").objects().associateByTo(linkedMapOf()) { it.getString("id") }
    private val notices = saved.optJSONArray("notices").objects().associateByTo(linkedMapOf()) { it.getString("id") }
    private val seenRefusals = saved.optJSONArray("seen_refusals").strings().toMutableSet()
    private val collected = saved.optJSONArray("collected").strings().toMutableSet()
    private var incoming = emptyMap<String, JSONObject>()
    private var pending = emptyMap<String, List<QueuedEvent>>()
    var version = 0L
        private set

    val hasWork get() = pending.isNotEmpty() || incoming.isNotEmpty() || pickedUpCount > 0 ||
        tracked.values.any { it.optString("stage") == "accepted" }
    val pickedUpCount get() = (incoming.keys + tracked.keys).count { projectedStage(it) == "picked_up" }
    val alerts get() = incoming.values.filter { projectedStage(it.getString("id")) == "offered" }.map { offer ->
        val address = offer.getJSONObject("address")
        OrderAlert(
            offer.getString("id"), offer.stringOrNull("number"), alertAddress(offer),
            null, 0.0, 0.0, null, offer = true, floor = address.stringOrNull("floor"),
        )
    }

    fun stored() = JSONObject().apply {
        if (tracked.isNotEmpty()) put("tracked", JSONArray(tracked.values.toList()))
        if (notices.isNotEmpty()) put("notices", JSONArray(notices.values.toList()))
        if (seenRefusals.isNotEmpty()) put("seen_refusals", JSONArray(seenRefusals))
        if (collected.isNotEmpty()) put("collected", JSONArray(collected))
    }

    fun visibleNotices() = JSONArray(notices.values.filterNot { it.optBoolean("dismissed") })

    fun dismiss(id: String) {
        if (notices[id]?.optString("kind") == "pickup_refused") {
            // Keep a receipt so a later /orders refusal for the same pickup stays dismissed.
            notices[id] = copy(notices.getValue(id)).put("dismissed", true)
        } else {
            notices.remove(id)
        }
    }

    fun updatePending(events: List<QueuedEvent>) {
        val next = events.sortedBy { it.seq }.groupBy { it.payload.getString("order_id") }
        if (next.mapValues { (_, events) -> events.map { it.id } } !=
            pending.mapValues { (_, events) -> events.map { it.id } }
        ) version++
        pending = next
    }

    fun actionTarget(kind: EventKind, id: String): JSONObject? {
        val offer = projected(id) ?: return null
        return offer.takeIf {
            when (kind) {
                EventKind.OFFER_ACCEPTED -> it.optString("stage") == "offered"
                EventKind.OFFER_DECLINED -> it.optString("stage") in setOf("offered", "accepted")
                EventKind.ORDER_PICKED_UP -> it.optString("stage") == "accepted"
                else -> false
            }
        }
    }

    private fun pickupQueued(id: String) = pending[id].orEmpty().any { it.kind == EventKind.ORDER_PICKED_UP }

    fun remember(id: String, offer: JSONObject) {
        // Save the details before the queue insert. Only a queued event can project a new stage.
        if (id !in tracked) tracked[id] = copy(incoming[id] ?: offer)
        if (offer.optString("stage") == "offered") notices.remove("pickup:$id")
    }

    fun resolve(event: QueuedEvent, applied: Boolean, refusal: String?) {
        val id = event.payload.getString("order_id")
        val offer = tracked[id] ?: return
        if (event.seq <= offer.optLong("dispatch_seq")) return
        val stage = stageAfter(event.kind)
        val withdrawn = offer.optBoolean("pickup_refused") || (offer.optString("stage") == "hidden" &&
            (offer.optBoolean(SERVER_LISTED_PICKUP) || event.kind == EventKind.OFFER_ACCEPTED))
        tracked[id] = copy(offer)
            .put("stage", if (applied && !withdrawn) stage else "hidden")
            .put("dispatch_seq", event.seq)
            .apply {
                if (!applied && event.kind == EventKind.ORDER_PICKED_UP) put("pickup_refused", true)
            }
        if (!applied) {
            val code = refusal ?: "ORDER_NOT_AVAILABLE"
            if (event.kind == EventKind.ORDER_PICKED_UP) {
                pickupRefusal(id, offer.stringOrNull("number"), code)
            } else if (!(event.kind == EventKind.OFFER_ACCEPTED && pickupQueued(id))) {
                // A refused accept with its pickup still to come says nothing: the pickup's refusal
                // tells him the one thing that matters, to ask the store before he leaves.
                addNotice(event.id, "offer_refused", offer.stringOrNull("number"), code)
            }
        }
        version++
    }

    fun load(offers: JSONArray?, refusals: JSONArray?, assignments: JSONArray, open: Boolean): Set<String> {
        val assigned = assignments.objects().mapNotNull { it.stringOrNull("id") }.toSet()
        incoming = if (open) offers.objects().mapNotNull { row ->
            val id = (row.opt("id") as? String)?.takeIf(String::isNotEmpty) ?: return@mapNotNull null
            val stage = row.optString("stage")
            if (stage !in STAGES || id in assigned) return@mapNotNull null
            id to parseOrder(row, includePayment = false).put("stage", stage)
        }.toMap() else emptyMap()

        val refusedOrders = hashSetOf<String>()
        for (row in refusals.objects()) {
            val pickup = row.stringOrNull("pickup_id") ?: continue
            val id = row.stringOrNull("order_id") ?: continue
            refusedOrders.add(id)
            if (seenRefusals.add(pickup)) {
                pickupRefusal(id, row.stringOrNull("number"), row.stringOrNull("reason_code"))
                val offer = tracked[id] ?: incoming[id]
                if (offer != null && projectedStage(id) == "picked_up") {
                    tracked[id] = copy(offer).put("stage", "hidden").put("pickup_refused", true)
                }
            }
        }
        for ((id, offer) in tracked.toMap()) {
            val stage = projectedStage(id)
            val pickup = stage == "picked_up"
            val serverListedPickup = offer.optBoolean(SERVER_LISTED_PICKUP)
            when {
                id in assigned -> {
                    if (pickup) collected.add(id)
                    tracked.remove(id)
                }
                // A read can predate the pickup until the server has listed it at least once.
                id in incoming || (open && pickup && !serverListedPickup) -> Unit
                else -> {
                    if (stage == "accepted" || (open && pickup && id !in refusedOrders)) {
                        addNotice("gone:$id", "offer_gone", offer.stringOrNull("number"))
                    }
                    if (pending[id].isNullOrEmpty()) tracked.remove(id)
                    else if (stage != "hidden") tracked[id] = copy(offer).put("stage", "hidden")
                }
            }
        }
        for ((id, offer) in incoming) {
            val local = tracked[id]
            val localStage = local?.optString("stage")
            val serverStage = offer.getString("stage")
            val serverPickedUp = serverStage == "picked_up"
            if (projectedStage(id) == "hidden" || (local == null && serverStage == "offered")) continue
            val stage = when {
                serverPickedUp || localStage == "picked_up" -> "picked_up"
                serverStage == "accepted" || localStage == "accepted" -> "accepted"
                else -> "offered"
            }
            tracked[id] = copy(offer).put("stage", stage).put("dispatch_seq", local?.optLong("dispatch_seq") ?: 0L)
                .apply {
                    if (serverPickedUp || local?.optBoolean(SERVER_LISTED_PICKUP) == true) {
                        put(SERVER_LISTED_PICKUP, true)
                    }
                }
        }
        if (!open) collected.clear()
        version++
        return collected.toSet()
    }

    fun snapshot() = JSONArray(visible())

    fun pendingDeclines() = JSONArray(pending.mapNotNull { (id, events) ->
        val offer = tracked[id] ?: incoming[id] ?: return@mapNotNull null
        if (events.none { it.kind == EventKind.OFFER_DECLINED && it.seq > offer.optLong("dispatch_seq") }) {
            return@mapNotNull null
        }
        JSONObject().put("id", id).put("number", offer.stringOrNull("number").json())
    })

    private fun visible() = (incoming.keys + tracked.keys).mapNotNull(::projected)

    private fun projected(id: String): JSONObject? {
        val server = incoming[id]
        val local = tracked[id]
        val offer = server ?: local ?: return null
        val stage = projectedStage(id) ?: return null
        if (stage == "hidden" || (server == null && stage == "offered")) return null
        val events = pending[id].orEmpty().filter { it.seq > (local?.optLong("dispatch_seq") ?: 0L) }
        return copy(offer).put("stage", stage)
            .put("accept_pending", events.any { it.kind == EventKind.OFFER_ACCEPTED })
            .put("pickup_pending", events.any { it.kind == EventKind.ORDER_PICKED_UP })
    }

    private fun projectedStage(id: String): String? {
        val local = tracked[id]
        val serverStage = incoming[id]?.optString("stage")
        val localStage = local?.optString("stage")
        val action = pending[id]?.lastOrNull { it.seq > (local?.optLong("dispatch_seq") ?: 0L) }
        return when {
            local?.optBoolean("pickup_refused") == true -> "hidden"
            localStage == "hidden" && local?.optBoolean(SERVER_LISTED_PICKUP) == true -> "hidden"
            action?.kind == EventKind.ORDER_PICKED_UP -> "picked_up"
            localStage == "hidden" -> "hidden"
            serverStage == "picked_up" || localStage == "picked_up" -> "picked_up"
            action != null -> stageAfter(action.kind)
            localStage == "accepted" -> localStage
            else -> serverStage ?: localStage
        }
    }

    private fun stageAfter(kind: EventKind) = when (kind) {
        EventKind.OFFER_ACCEPTED -> "accepted"
        EventKind.ORDER_PICKED_UP -> "picked_up"
        else -> "hidden"
    }

    private fun pickupRefusal(id: String, number: String?, code: String?) {
        val key = "pickup:$id"
        val previous = notices[key]
        addNotice(key, "pickup_refused", number ?: previous?.stringOrNull("number"), code,
            previous?.optBoolean("dismissed") == true)
    }

    private fun addNotice(id: String, kind: String, number: String?, code: String? = null, dismissed: Boolean = false) {
        notices[id] = JSONObject().put("id", id).put("kind", kind).put("number", number.json())
            .put("reason_code", code.json()).put("dismissed", dismissed)
    }

    private fun copy(value: JSONObject) = JSONObject(value.toString())

    private companion object {
        const val SERVER_LISTED_PICKUP = "server_listed_pickup"
        val STAGES = setOf("offered", "accepted", "picked_up")
    }
}

private fun JSONArray?.strings(): List<String> =
    if (this == null) emptyList() else (0 until length()).mapNotNull { opt(it) as? String }
