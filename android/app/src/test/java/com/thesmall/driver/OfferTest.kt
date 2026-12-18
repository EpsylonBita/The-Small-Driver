package com.thesmall.driver

import com.thesmall.driver.core.DriverFailure
import com.thesmall.driver.core.DriverRecord
import com.thesmall.driver.core.EventKind
import com.thesmall.driver.core.HttpResult
import com.thesmall.driver.core.OFFER_ACTIONS
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class OfferTest {
    @Test
    fun assignedAlertWinsAndNotificationAcceptsOnlyTheGroupItShows() {
        val f = working(offer("28"), assignments = listOf(order("30").put("accepted_at", JSONObject.NULL)))
        assertEquals(listOf("30"), f.driver.serviceState().ringing.map { it.id })
        f.driver.acceptRingingOrders(listOf("28"), offer = true)
        assertTrue(f.queue.pending(EventKind.OFFER_ACCEPTED).isEmpty())
        f.driver.acceptRingingOrders(listOf("30"), offer = false)
        val alert = f.driver.serviceState().ringing.single()
        assertTrue(alert.offer)
        assertEquals("28", alert.id)
        assertNull(alert.paymentState)
        assertEquals("2", alert.floor)

        f.driver.startBreak()
        assertTrue(f.driver.serviceState().ringing.isEmpty())
        f.driver.acceptRingingOrders(listOf("28"), offer = true)
        assertTrue(f.queue.pending(EventKind.OFFER_ACCEPTED).isEmpty())
        f.driver.endBreak()
        f.driver.acceptRingingOrders(listOf("28"), offer = true)
        assertEquals(1, f.queue.pending(EventKind.OFFER_ACCEPTED).size)
        assertTrue(f.driver.serviceState().ringing.isEmpty())
    }

    @Test
    fun allThreeActionsAndPickupDetailsSurviveOfflineAndRestart() {
        val f = working(offer("28"), offer("29"))
        f.platform.connected = false
        f.driver.markOffers(EventKind.OFFER_ACCEPTED, listOf("28"))
        f.driver.markOffers(EventKind.OFFER_ACCEPTED, listOf("28"))
        // «Αποδοχή» is also «Παρέλαβα» (founder, 17/12/2026): one accept and one pickup, once.
        assertEquals(1, f.queue.pending(EventKind.OFFER_ACCEPTED).size)
        assertEquals(1, f.queue.pending(EventKind.ORDER_PICKED_UP).size)
        assertEquals("picked_up", f.driver.getOrders().firstOffer().getString("stage"))
        assertTrue(f.driver.getOrders().firstOffer().getBoolean("accept_pending"))
        assertFalse(f.driver.getOrders().firstOffer().has("payment"))
        f.driver.markOffers(EventKind.OFFER_DECLINED, listOf("29"))
        f.driver.tick()
        assertTrue(f.uploaded(EventKind.OFFER_ACCEPTED).isEmpty())

        f.store.record = DriverRecord.fromJson(JSONObject(f.store.record.toJson().toString()))
        val restarted = f.newController()
        assertTrue(restarted.getOrders().firstOffer().getBoolean("accept_pending"))
        restarted.markOffers(EventKind.ORDER_PICKED_UP, listOf("28", "28"))
        assertEquals(1, f.queue.pending(EventKind.ORDER_PICKED_UP).size)
        assertEquals("29", restarted.getOrders().getJSONArray("pending_declines").getJSONObject(0).getString("id"))
        assertEquals(1, restarted.state().getInt("orders_to_deliver"))
        assertTrue(restarted.getOrders().firstOffer().getBoolean("pickup_pending"))

        val again = f.newController()
        val picked = again.getOrders().firstOffer()
        assertEquals("picked_up", picked.getString("stage"))
        assertEquals("28", picked.getString("number"))
        assertTrue(picked.getBoolean("pickup_pending"))
        assertFalse(picked.has("payment"))
        assertEquals("ORDER_NOT_FOUND", runCatching { again.markDelivered("28") }.exceptionOrNull()
            .let { (it as DriverFailure).code })
        assertEquals(1, again.getOrders().getJSONArray("pending_declines").length())
        val queued = f.queue.pending(50)
        f.clock.boot++
        f.platform.connected = true
        f.transport.ordersResponse = { list("picked", offers = listOf(offer("28", "picked_up"))) }
        again.tick()
        val sent = f.transport.posts.flatten().filter { row -> OFFER_ACTIONS.any { it.wire == row.getString("kind") } }
        assertEquals(queued.map { it.id }, sent.map { it.getString("client_event_id") })
        assertEquals(listOf("28", "28", "29"), sent.map { it.getJSONObject("payload").getString("order_id") })
        assertEquals(listOf("offer_accepted", "order_picked_up", "offer_declined"), sent.map { it.getString("kind") })
        assertTrue(sent.all { it.getJSONObject("payload").length() == 1 })
        assertEquals(0, f.queue.count())
        assertFalse(again.getOrders().firstOffer().getBoolean("pickup_pending"))
        assertEquals(0, again.getOrders().getJSONArray("pending_declines").length())
        assertEquals("picked_up", f.newController().getOrders().firstOffer().getString("stage"))
    }

    @Test
    fun aPickupWithALostReplyRetriesWithTheSameEventIdAndOriginalTime() {
        val f = working(offer("28", "accepted"))
        f.driver.markOffers(EventKind.ORDER_PICKED_UP, listOf("28"))
        f.transport.response = { HttpResult(HttpResult.NO_RESPONSE) }
        f.driver.tick()
        assertTrue(f.driver.getOrders().firstOffer().getBoolean("pickup_pending"))
        f.clock.boot++
        f.clock.wall += 30_000
        f.transport.response = { FakeTransport.accepted(it, status = "duplicate") }
        val restarted = f.newController()
        restarted.tick()
        val sent = f.uploaded(EventKind.ORDER_PICKED_UP)
        assertEquals(2, sent.size)
        assertEquals(sent[0].getString("client_event_id"), sent[1].getString("client_event_id"))
        assertEquals(sent[0].getString("occurred_at"), sent[1].getString("occurred_at"))
        assertEquals("picked_up", restarted.getOrders().firstOffer().getString("stage"))
        assertFalse(restarted.getOrders().firstOffer().getBoolean("pickup_pending"))
        assertEquals(0, f.queue.count())
    }

    @Test
    fun aRefusedAcceptDoesNotHideTheBagWhileItsPickupDecisionIsStillPending() {
        val f = working(offer("28"))
        f.platform.connected = false
        f.driver.markOffers(EventKind.OFFER_ACCEPTED, listOf("28"))
        f.transport.response = { events ->
            // Only the first decision made it back to the phone.
            FakeTransport.accepted(events.take(1), status = "recorded", refusal = "ORDER_NOT_AVAILABLE")
        }
        f.platform.connected = true
        f.driver.tick()
        assertFalse(f.driver.getOrders().firstOffer().getBoolean("accept_pending"))
        assertTrue(f.newController().getOrders().firstOffer().getBoolean("pickup_pending"))

        f.transport.response = { FakeTransport.accepted(it, status = "recorded", refusal = "ORDER_NOT_AVAILABLE") }
        f.clock.elapsed += 2_000
        f.driver.tick()
        assertEquals(0, f.driver.getOrders().getJSONArray("offers").length())
        // One notice: the pickup's, which tells him to ask the store before he leaves.
        val notices = f.driver.state().getJSONArray("dispatch_notices")
        assertEquals(1, notices.length())
        assertEquals("pickup_refused", notices.getJSONObject(0).getString("kind"))
    }

    @Test
    fun declinesOneOrBothAndKeepsADeclinedOfferSilentWhileTheReadCatchesUp() {
        for (ids in listOf(listOf("28"), listOf("28", "29"))) {
            val f = working(offer("28"), offer("29"))
            f.driver.markOffers(EventKind.OFFER_DECLINED, ids)
            f.driver.markOffers(EventKind.OFFER_DECLINED, ids)
            f.driver.tick()
            assertEquals(ids, f.uploaded(EventKind.OFFER_DECLINED).map { it.getJSONObject("payload").getString("order_id") })
            assertEquals(listOf("28", "29") - ids.toSet(), f.driver.serviceState().ringing.map { it.id })
            assertEquals(0, f.driver.state().getJSONArray("dispatch_notices").length())
        }
    }

    @Test
    fun aVanishedAcceptedOfferNotifiesAndAnUnacceptedOfferIsSilent() {
        val f = working(offer("28", "accepted"), offer("29"))
        f.transport.ordersResponse = { list("gone") }
        f.driver.refreshOrders()
        assertTrue(f.driver.serviceState().ringing.isEmpty())
        val notice = f.driver.state().firstNotice()
        assertEquals("offer_gone", notice.getString("kind"))
        assertEquals("28", notice.getString("number"))
        assertEquals(1, f.driver.state().getJSONArray("dispatch_notices").length())
        f.driver.dismissDispatchNotice(notice.getString("id"))
        assertEquals(0, f.newController().state().getJSONArray("dispatch_notices").length())
    }

    @Test
    fun anUnlistedPickupSurvivesAnEmptyReadAndRestartWithOrWithoutAnEventReply() {
        for (acknowledged in listOf(false, true)) {
            val f = working(offer("28", "accepted"))
            f.driver.markOffers(EventKind.ORDER_PICKED_UP, listOf("28"))
            f.transport.ordersResponse = { list("before-pickup-is-listed") }
            if (acknowledged) f.driver.tick()
            val snapshot = f.driver.refreshOrders()
            assertEquals("picked_up", snapshot.firstOffer().getString("stage"))
            assertEquals(!acknowledged, snapshot.firstOffer().getBoolean("pickup_pending"))
            assertEquals(0, f.driver.state().getJSONArray("dispatch_notices").length())

            f.store.record = DriverRecord.fromJson(JSONObject(f.store.record.toJson().toString()))
            val restarted = f.newController()
            assertEquals("picked_up", restarted.refreshOrders().firstOffer().getString("stage"))
            assertEquals(1, restarted.state().getInt("orders_to_deliver"))
            assertEquals(0, restarted.state().getJSONArray("dispatch_notices").length())
        }
    }

    @Test
    fun aServerListedPickupSurvivesAFailedReadAndLeavesANoticeIfThenRemovedAfterRestart() {
        val f = working(offer("28", "picked_up"))
        f.store.record = DriverRecord.fromJson(JSONObject(f.store.record.toJson().toString()))
        val restarted = f.newController()
        f.transport.ordersResponse = { HttpResult(503) }
        assertEquals("picked_up", restarted.refreshOrders().firstOffer().getString("stage"))
        assertEquals(1, restarted.state().getInt("orders_to_deliver"))
        assertEquals(0, restarted.state().getJSONArray("dispatch_notices").length())

        f.transport.ordersResponse = { list("taken-back") }
        assertEquals(0, restarted.refreshOrders().getJSONArray("offers").length())
        assertEquals(0, restarted.state().getInt("orders_to_deliver"))
        val notice = restarted.state().firstNotice()
        assertEquals("offer_gone", notice.getString("kind"))
        assertEquals("28", notice.getString("number"))
        restarted.dismissDispatchNotice(notice.getString("id"))
        restarted.refreshOrders()
        assertEquals(0, restarted.state().getJSONArray("dispatch_notices").length())
    }

    @Test
    fun aWithdrawnPickupStaysGoneWhenTheEventRetryIsAcknowledged() {
        val f = working(offer("28", "accepted"))
        f.driver.markOffers(EventKind.ORDER_PICKED_UP, listOf("28"))
        f.transport.response = { HttpResult(HttpResult.NO_RESPONSE) }
        f.driver.tick()
        f.transport.ordersResponse = { list("writing", offers = listOf(offer("28", "picked_up"))) }
        assertTrue(f.driver.refreshOrders().firstOffer().getBoolean("pickup_pending"))
        f.transport.ordersResponse = { list("taken-back") }
        assertEquals(0, f.driver.refreshOrders().getJSONArray("offers").length())
        assertEquals("offer_gone", f.driver.state().firstNotice().getString("kind"))

        f.transport.response = { FakeTransport.accepted(it, status = "duplicate") }
        val restarted = f.newController()
        restarted.tick()
        assertTrue(f.queue.pending(EventKind.ORDER_PICKED_UP).isEmpty())
        assertEquals(0, restarted.getOrders().getJSONArray("offers").length())
        assertEquals(1, restarted.state().getJSONArray("dispatch_notices").length())
    }

    @Test
    fun theAssignmentAfterARestartReplacesAListedPickupWithoutANotice() {
        val f = working(offer("28", "picked_up"))
        val restarted = f.newController()
        f.transport.ordersResponse = {
            list("earning", assignments = listOf(order("28").put("accepted_at", JSONObject.NULL)))
        }
        val snapshot = restarted.refreshOrders()
        assertEquals(0, snapshot.getJSONArray("offers").length())
        assertEquals(1, restarted.state().getInt("orders_to_deliver"))
        assertFalse(snapshot.getJSONArray("orders").getJSONObject(0).getBoolean("awaiting_acceptance"))
        assertEquals(0, restarted.state().getJSONArray("dispatch_notices").length())
    }

    @Test
    fun offerResponseWarningsWaitForOfflineOrFailedUpload() {
        for (kind in listOf(EventKind.OFFER_ACCEPTED, EventKind.OFFER_DECLINED)) {
            val f = working(offer("28"))
            f.driver.markOffers(kind, listOf("28"))
            assertFalse(f.driver.state().getBoolean("accepts_waiting"))
            f.platform.connected = false
            assertTrue(f.driver.state().getBoolean("accepts_waiting"))
            f.platform.connected = true
            f.transport.response = { HttpResult(HttpResult.NO_RESPONSE) }
            f.driver.tick()
            assertTrue(f.driver.state().getBoolean("accepts_waiting"))
            f.transport.response = { FakeTransport.accepted(it) }
            f.clock.elapsed += 2_000
            f.driver.tick()
            assertFalse(f.driver.state().getBoolean("accepts_waiting"))
        }
    }

    @Test
    fun keepsPollingAwayAndAnAssignmentReplacesThePickupWithoutAnAlert() {
        val assigned = order("30").put("accepted_at", "2026-12-01T09:00:00Z")
        val f = working(offer("28", "accepted"), assignments = listOf(assigned))
        assertEquals(1, f.driver.state().getInt("orders_to_deliver"))
        f.driver.nextWake()
        f.clock.elapsed += 15_000
        f.driver.tick()
        assertEquals(1, f.transport.requests.count { it == ("GET" to "/me") })
        f.driver.markOffers(EventKind.ORDER_PICKED_UP, listOf("28"))
        assertEquals(2, f.driver.state().getInt("orders_to_deliver"))
        f.transport.ordersResponse = { list("writing", listOf(assigned), listOf(offer("28", "picked_up"))) }
        f.driver.tick()

        f.transport.meResponse = { FakeTransport.accepted(emptyList()).apply { body.put("orders_revision", "earning") } }
        f.transport.ordersResponse = { list("earning", listOf(assigned, order("28").put("accepted_at", JSONObject.NULL))) }
        f.clock.elapsed += 14_999
        f.driver.tick()
        assertEquals(1, f.transport.requests.count { it == ("GET" to "/me") })
        f.clock.elapsed++
        f.driver.tick()
        val list = f.driver.getOrders()
        assertEquals(0, list.getJSONArray("offers").length())
        assertFalse(list.getJSONArray("orders").getJSONObject(1).getBoolean("awaiting_acceptance"))
        assertEquals(2, f.driver.state().getInt("orders_to_deliver"))
        assertTrue(f.driver.serviceState().ringing.isEmpty())
        assertEquals(0, f.driver.state().getJSONArray("dispatch_notices").length())
    }

    @Test
    fun eventRefusalsClearThePendingStateAndKeepAnOrderSpecificNotice() {
        for (code in listOf("NO_OPEN_SHIFT", "OFF_DUTY", "ON_BREAK", "ORDER_NOT_AVAILABLE")) {
            for (kind in OFFER_ACTIONS) {
                val f = working(offer("28", if (kind == EventKind.ORDER_PICKED_UP) "accepted" else "offered"))
                val open = code != "NO_OPEN_SHIFT"
                f.driver.markOffers(kind, listOf("28"))
                f.transport.response = { FakeTransport.accepted(it, shiftOpen = open, status = "recorded", refusal = code) }
                f.transport.ordersResponse = { list("refused", open = open) }
                f.driver.tick()
                assertTrue(f.queue.pending(kind).isEmpty())
                assertEquals(0, f.driver.getOrders().getJSONArray("offers").length())
                val notice = f.driver.state().firstNotice()
                // A refused «Αποδοχή» is reported through its pickup, so only a decline says offer_refused.
                assertEquals(if (kind == EventKind.OFFER_DECLINED) "offer_refused" else "pickup_refused", notice.getString("kind"))
                assertEquals(1, f.driver.state().getJSONArray("dispatch_notices").length())
                assertEquals("28", notice.getString("number"))
                assertEquals(code, notice.getString("reason_code"))
            }
        }
    }

    @Test
    fun serverPickupRefusalsAreDismissibleAndDoNotReplayOnRefreshOrRestart() {
        for (code in listOf("ALREADY_ASSIGNED", "ORDER_CANCELLED", "SHIFT_CLOSED", "OTHER")) {
            val f = working(offer("28", "picked_up"))
            val refusal = JSONObject().put("pickup_id", "pickup-28").put("order_id", "28")
                .put("number", "28").put("reason_code", code)
            f.transport.ordersResponse = { list("refused", refusals = listOf(refusal)) }
            assertEquals(0, f.driver.refreshOrders().getJSONArray("offers").length())
            assertEquals(0, f.driver.state().getInt("orders_to_deliver"))
            val notice = f.driver.state().firstNotice()
            assertEquals("pickup_refused", notice.getString("kind"))
            assertEquals(code, notice.getString("reason_code"))
            f.driver.dismissDispatchNotice(notice.getString("id"))
            val restarted = f.newController()
            restarted.refreshOrders()
            assertEquals(0, restarted.state().getJSONArray("dispatch_notices").length())
        }
    }

    @Test
    fun oldServerHasOnlyAssignedOrders() {
        val f = working()
        f.transport.ordersResponse = {
            list("legacy", listOf(order("30").put("accepted_at", JSONObject.NULL))).apply {
                body.remove("offers")
                body.remove("refused_pickups")
            }
        }
        val snapshot = f.driver.refreshOrders()
        assertEquals(0, snapshot.getJSONArray("offers").length())
        assertEquals(1, snapshot.getJSONArray("orders").length())
        assertEquals("30", f.driver.serviceState().ringing.single().id)
    }

    private fun working(vararg initial: JSONObject, assignments: List<JSONObject> = emptyList()) = Fixture().apply {
        transport.availability = "away"
        transport.ordersResponse = { list("initial", assignments, initial.toList()) }
        driver.goOnDuty()
        driver.serviceAttached()
        driver.refreshOrders()
    }

    private fun JSONObject.firstOffer() = getJSONArray("offers").getJSONObject(0)
    private fun JSONObject.firstNotice() = getJSONArray("dispatch_notices").getJSONObject(0)

    private fun order(id: String) = JSONObject().put("id", id).put("number", id)
        .put("address", JSONObject().put("street", "Test street").put("floor", "2"))
        .put("payment", JSONObject().put("state", "cash").put("cash_amount", 15))

    private fun offer(id: String, stage: String = "offered") = order(id).put("stage", stage)

    private fun list(
        revision: String,
        assignments: List<JSONObject> = emptyList(),
        offers: List<JSONObject> = emptyList(),
        refusals: List<JSONObject> = emptyList(),
        open: Boolean = true,
    ) = HttpResult(200, JSONObject().put("orders_revision", revision)
        .put("shift", JSONObject().put("open", open))
        .put("orders", JSONArray(assignments))
        .put("offers", JSONArray(offers))
        .put("refused_pickups", JSONArray(refusals)))
}
