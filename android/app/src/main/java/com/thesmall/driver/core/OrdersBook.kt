package com.thesmall.driver.core

import org.json.JSONArray
import org.json.JSONObject

internal class OrdersBook {
    var latestRevision: String? = null
        private set
    var revision: String? = null
        private set
    var version = 0L
        private set

    private var loadedAtMs: Long? = null
    private var failed = false
    private var hiddenPlatformOrders = 0
    private var orders = emptyList<JSONObject>()
    private var pendingDeliveries = emptySet<String>()
    private var pendingReturns = emptySet<String>()
    private var pendingAccepts = emptySet<String>()
    private val acknowledgedAlerts = mutableSetOf<String>()
    private val acceptanceReloads = mutableSetOf<String>()
    private val takenBack = linkedMapOf<String, String?>()
    private var collected = emptySet<String>()

    val count get() = orders.size
    val toDeliver get() = orders.count(::canDeliver)
    val alerts get() = orders.filter(::awaitsAcceptance).mapNotNull(::orderAlert)

    fun observeRevision(value: String?): Boolean {
        if (value == null || value == latestRevision) return false
        latestRevision = value
        return true
    }

    fun load(
        list: JSONArray, revision: String, hidden: Int, open: Boolean, wallMs: Long,
        watchAlerts: Boolean, collected: Set<String> = emptySet(),
    ) {
        val incoming = if (open) list.objects().map { parseOrder(it) } else emptyList()
        if (open && watchAlerts) {
            val incomingIds = incoming.mapTo(hashSetOf()) { it.stringOrNull("id") }
            for (order in orders) {
                val id = order.stringOrNull("id") ?: continue
                if (canDeliver(order) && id !in incomingIds &&
                    id !in acknowledgedAlerts &&
                    (awaitsAcceptance(order) || id in pendingAccepts || id in acceptanceReloads)
                ) {
                    takenBack[id] = order.stringOrNull("number")
                }
            }
            incomingIds.forEach(takenBack::remove)
        }
        acknowledgedAlerts.clear()
        acceptanceReloads.clear()
        orders = incoming
        this.collected = collected
        hiddenPlatformOrders = if (open) hidden else 0
        latestRevision = revision
        this.revision = revision
        loadedAtMs = wallMs
        failed = false
        version++
    }

    fun loadFailed() {
        if (!failed) version++
        failed = true
    }

    fun clear(resetRevision: Boolean = false) {
        if (loadedAtMs != null || failed) version++
        if (resetRevision) latestRevision = null
        revision = null
        loadedAtMs = null
        failed = false
        hiddenPlatformOrders = 0
        orders = emptyList()
        collected = emptySet()
        pendingDeliveries = emptySet()
        pendingReturns = emptySet()
        pendingAccepts = emptySet()
        acknowledgedAlerts.clear()
        acceptanceReloads.clear()
        takenBack.clear()
    }

    fun updatePending(deliveries: List<QueuedEvent>, returns: List<QueuedEvent>, accepts: List<QueuedEvent>) {
        val deliveryIds = deliveries.orderIds()
        val returnIds = returns.orderIds()
        val acceptIds = accepts.orderIds()
        val changed = orders.any {
            isDeliveryPending(it) != isDeliveryPending(it, deliveryIds) ||
                isReturnPending(it) != isReturnPending(it, returnIds) ||
                isAcceptPending(it) != isAcceptPending(it, acceptIds)
        }
        if (changed) version++
        pendingDeliveries = deliveryIds
        pendingReturns = returnIds
        pendingAccepts = acceptIds
    }

    fun canAccept(orderId: String): Boolean = orders.any { it.opt("id") == orderId && awaitsAcceptance(it) }

    fun resolveAlert(orderId: String, applied: Boolean) {
        if (orders.none { it.opt("id") == orderId }) return
        // Wait for the authoritative list before reconsidering an acknowledged or refused order.
        if (applied) acknowledgedAlerts.add(orderId) else acceptanceReloads.add(orderId)
        version++
    }

    fun dismissTakenBack(orderId: String) {
        if (!takenBack.containsKey(orderId)) return
        takenBack.remove(orderId)
        version++
    }

    fun canDeliver(orderId: String): Boolean = orders.any { it.opt("id") == orderId && canDeliver(it) }

    fun snapshot(shiftOpen: Boolean): JSONObject = JSONObject()
        .put("status", when {
            loadedAtMs == null -> if (failed) "failed" else "never_loaded"
            failed || revision != latestRevision -> "stale"
            else -> "loaded"
        })
        .put("loaded_at_ms", loadedAtMs.json())
        .put("revision", revision.json())
        .put("shift_open", shiftOpen)
        .put("hidden_platform_orders", hiddenPlatformOrders)
        .put("taken_back", JSONArray(takenBack.map { (id, number) ->
            JSONObject().put("id", id).put("number", number.json())
        }))
        .put("orders", JSONArray(orders.map {
            JSONObject(it.toString())
                .put("delivered_pending", isDeliveryPending(it))
                .put("return_pending", isReturnPending(it))
                .put("accept_pending", isAcceptPending(it))
                .put("awaiting_acceptance", awaitsAcceptance(it))
        }))

    private fun canDeliver(order: JSONObject) =
        order.isNull("delivered_at") && !isDeliveryPending(order) &&
            order.opt("return_state") != "returning" && !isReturnPending(order)

    private fun isDeliveryPending(order: JSONObject, ids: Set<String> = pendingDeliveries) =
        order.isNull("delivered_at") && (order.opt("id") as? String) in ids

    private fun isReturnPending(order: JSONObject, ids: Set<String> = pendingReturns) =
        (order.opt("id") as? String) in ids

    private fun isAcceptPending(order: JSONObject, ids: Set<String> = pendingAccepts) =
        order.isNull("accepted_at") && (order.opt("id") as? String) in ids

    private fun awaitsAcceptance(order: JSONObject) =
        order.has("accepted_at") && order.isNull("accepted_at") && canDeliver(order) &&
            order.stringOrNull("id") !in collected &&
            !isAcceptPending(order) && order.stringOrNull("id") !in acknowledgedAlerts &&
            order.stringOrNull("id") !in acceptanceReloads

    private fun orderAlert(order: JSONObject): OrderAlert? {
        val id = order.stringOrNull("id") ?: return null
        val payment = order.getJSONObject("payment")
        return OrderAlert(
            id, order.stringOrNull("number"), alertAddress(order),
            payment.stringOrNull("state"), payment.optDouble("cash_amount", 0.0),
            payment.optDouble("card_amount", 0.0), payment.stringOrNull("currency"),
        )
    }

    private fun List<QueuedEvent>.orderIds() =
        mapNotNull { it.payload.stringOrNull("order_id") }.toSet()
}

internal fun alertAddress(order: JSONObject): String {
    if (order.optBoolean("address_missing")) return ""
    val address = order.getJSONObject("address")
    return listOfNotNull(address.stringOrNull("street"), address.stringOrNull("city")).joinToString(", ")
}

internal fun parseOrder(order: JSONObject, includePayment: Boolean = true): JSONObject = order.strings(
    "id", "number", "platform", "assigned_at", "delivered_at", "notes", "return_state", "returned_at",
).apply {
    if (order.has("accepted_at")) put("accepted_at", order.stringOrNull("accepted_at").json())
}.put("address", parseAddress(order.optJSONObject("address") ?: JSONObject()))
    .put("address_missing", order.optBoolean("address_missing"))
    .put("customer", (order.optJSONObject("customer") ?: JSONObject()).strings("name", "phone"))
    .put("items", JSONArray(order.optJSONArray("items").objects().map(::parseItem)))
    .apply {
        if (includePayment) put("payment", parsePayment(order.optJSONObject("payment") ?: JSONObject()))
    }

private fun parseAddress(address: JSONObject): JSONObject = address.strings(
    "street", "city", "postal_code", "floor", "ringer", "notes",
).put("latitude", address.number("latitude").json())
    .put("longitude", address.number("longitude").json())

private fun parseItem(item: JSONObject): JSONObject = item.strings("name", "notes")
    .put("quantity", item.number("quantity") ?: 0)
    .put("modifiers", JSONArray(item.optJSONArray("modifiers").objects().map(::parseModifier)))
    .put("children", JSONArray(item.optJSONArray("children").objects().map(::parseItem)))

private fun parseModifier(modifier: JSONObject): JSONObject = modifier.strings("text")
    .put("quantity", modifier.number("quantity") ?: 0)
    .put("without", modifier.optBoolean("without"))
    .put("little", modifier.optBoolean("little"))

private fun parsePayment(payment: JSONObject): JSONObject = payment.strings("currency")
    .put("state", (payment.opt("state") as? String)?.let { if (it in PAYMENT_STATES) it else "unknown" }.json())
    .put("cash_amount", payment.number("cash_amount") ?: 0)
    .put("card_amount", payment.number("card_amount") ?: 0)
    // The driver's tip on the order (founder, 06/12/2026); servers before that day send none.
    .put("tip_amount", payment.number("tip_amount") ?: 0)

private val PAYMENT_STATES = setOf("cash", "card", "cash_and_card", "paid_online", "unknown")

private fun JSONObject.strings(vararg keys: String) = JSONObject().apply {
    for (key in keys) put(key, (this@strings.opt(key) as? String).json())
}

private fun JSONObject.number(key: String) = (opt(key) as? Number)?.takeIf { it.toDouble().isFinite() }

internal fun JSONArray?.objects(): List<JSONObject> =
    if (this == null) emptyList() else (0 until length()).mapNotNull(::optJSONObject)
