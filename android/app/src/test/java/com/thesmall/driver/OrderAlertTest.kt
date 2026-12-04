package com.thesmall.driver

import com.thesmall.driver.core.EventKind
import com.thesmall.driver.core.HttpResult
import com.thesmall.driver.core.OrderAlertPolicy
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class OrderAlertTest {
    @Test
    fun ringsOnlyDuringAnActiveShiftForOrdersStillAwaitingAcceptance() {
        val policy = OrderAlertPolicy(
            serviceRunning = true, paired = true, shiftOpen = true,
            blockedByStore = false, duty = "on_duty",
        )
        assertEquals(listOf("47"), policy.ringing(listOf("47")))
        assertEquals(listOf("47"), policy.copy(duty = "on_break").ringing(listOf("47")))
        assertTrue(policy.ringing(emptyList<String>()).isEmpty())
        for (inactive in listOf(
            policy.copy(shiftOpen = false), policy.copy(duty = "off_duty"),
            policy.copy(paired = false), policy.copy(blockedByStore = true),
            policy.copy(serviceRunning = false),
        )) {
            assertTrue(inactive.ringing(listOf("47")).isEmpty())
        }
    }

    @Test
    fun queuesAcceptOfflineOnlyOnceAndSendsItWhenSignalReturns() {
        val f = working()
        assertEquals(listOf(id(1)), f.ringing())
        f.platform.connected = false
        assertTrue(f.driver.markAccepted(listOf(id(1), id(1))).firstOrder().getBoolean("accept_pending"))
        assertTrue(f.driver.state().getBoolean("accepts_waiting"))
        assertEquals(1, f.driver.state().getInt("orders_to_deliver"))
        assertTrue(f.ringing().isEmpty())
        f.driver.markAccepted(listOf(id(1)))
        f.driver.tick()
        assertEquals(1, f.queue.pending(EventKind.ORDER_ACCEPTED).size)
        assertTrue(f.uploaded(EventKind.ORDER_ACCEPTED).isEmpty())

        val queuedAt = f.queue.first(EventKind.ORDER_ACCEPTED)?.occurredAtMs
        assertEquals(f.clock.wall, queuedAt)
        f.transport.ordersResponse = { list("accepted", order(1).put("accepted_at", ACCEPTED_AT)) }
        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = false, newlyAvailable = true)
        // The acknowledgement stops ringing even before the revised list is read.
        assertTrue(f.ringing().isEmpty())
        f.driver.tick()
        val sent = f.uploaded(EventKind.ORDER_ACCEPTED).single()
        assertEquals(id(1), sent.getJSONObject("payload").getString("order_id"))
        assertEquals(1, sent.getJSONObject("payload").length())
        assertEquals(ACCEPTED_AT, f.driver.getOrders().firstOrder().getString("accepted_at"))
        assertFalse(f.driver.getOrders().firstOrder().getBoolean("accept_pending"))
        f.driver.markAccepted(listOf(id(1)))
        assertTrue(f.queue.pending(EventKind.ORDER_ACCEPTED).isEmpty())
    }

    @Test
    fun acknowledgesEverySelectedOrderOnBreakAndRecoversQueuedAcceptAfterRestart() {
        val f = working(order(1), order(2))
        f.driver.startBreak()
        assertEquals(listOf(id(1), id(2)), f.ringing())
        f.platform.connected = false
        f.driver.markAccepted(listOf(id(1), id(2)))
        assertTrue(f.ringing().isEmpty())
        assertFalse(f.driver.serviceState().trackLocation)

        val restarted = f.newController()
        f.platform.connected = true
        f.transport.ordersResponse = {
            list("accepted", order(1).put("accepted_at", ACCEPTED_AT), order(2).put("accepted_at", ACCEPTED_AT))
        }
        restarted.tick()
        assertTrue(f.queue.pending(EventKind.ORDER_ACCEPTED).isEmpty())
        assertEquals(listOf(id(1), id(2)), f.uploaded(EventKind.ORDER_ACCEPTED).map {
            it.getJSONObject("payload").getString("order_id")
        })
    }

    @Test
    fun refusalsClearPendingAcceptanceAndRefreshTheOrders() {
        for (code in listOf("ORDER_NOT_YOURS", "ALREADY_RETURNED", "ALREADY_DELIVERED")) {
            val f = working()
            f.driver.markAccepted(listOf(id(1)))
            f.transport.response = { events ->
                FakeTransport.accepted(events, duty = "on_duty", status = "recorded", refusal = code)
            }
            val revised = order(1)
            f.transport.ordersResponse = {
                when (code) {
                    "ALREADY_DELIVERED" -> list("after", revised.put("delivered_at", ACCEPTED_AT))
                    "ALREADY_RETURNED" -> list("after", revised.put("return_state", "returning"))
                    else -> list("after")
                }
            }
            f.driver.tick()
            assertEquals(code, 0, f.queue.pending(EventKind.ORDER_ACCEPTED).size)
            assertEquals(code, 2, f.transport.requests.count { it == ("GET" to "/orders") })
            assertTrue(code, f.ringing().isEmpty())
            val snapshot = f.driver.getOrders()
            if (code == "ORDER_NOT_YOURS") {
                assertEquals("47", snapshot.getJSONArray("taken_back").getJSONObject(0).getString("number"))
            } else {
                assertFalse(code, snapshot.firstOrder().getBoolean("accept_pending"))
            }
        }
    }

    @Test
    fun closedShiftRefusalClearsThePendingAcceptance() {
        val f = working()
        f.driver.markAccepted(listOf(id(1)))
        f.transport.response = { events ->
            FakeTransport.accepted(events, duty = "off_duty", shiftOpen = false,
                status = "recorded", refusal = "NO_OPEN_SHIFT")
        }
        f.driver.tick()
        assertEquals(0, f.queue.pending(EventKind.ORDER_ACCEPTED).size)
        assertEquals("NO_OPEN_SHIFT", f.driver.state().getString("last_refusal"))
        assertFalse(f.driver.state().getBoolean("shift_open"))
        assertTrue(f.ringing().isEmpty())
    }

    @Test
    fun stopsWhenAnOrderLeavesAndKeepsTheTakenBackNoticeUntilDismissed() {
        val f = working(order(1), order(2))
        f.transport.ordersResponse = { list("changed", order(2)) }
        f.driver.refreshOrders()
        assertEquals(listOf(id(2)), f.ringing())
        assertEquals("47", f.driver.getOrders().getJSONArray("taken_back").getJSONObject(0).getString("number"))
        assertEquals(0, f.driver.dismissTakenBack(id(1)).getJSONArray("taken_back").length())
        f.transport.ordersResponse = { list("empty") }
        f.driver.refreshOrders()
        assertTrue(f.ringing().isEmpty())
    }

    @Test
    fun ownReturnOrDeliveryNeverRestartsAnAlertOrLooksLikeAnOrderTakenBack() {
        for (returning in listOf(true, false)) {
            val f = working()
            if (returning) f.driver.markReturned(id(1), "other") else f.driver.markDelivered(id(1))
            assertTrue(f.ringing().isEmpty())
            f.transport.ordersResponse = { HttpResult(0) }
            f.driver.tick()
            assertTrue(f.ringing().isEmpty())
            f.transport.ordersResponse = { list("empty") }
            val snapshot = f.driver.refreshOrders()
            assertEquals(0, snapshot.getJSONArray("taken_back").length())
        }
    }

    @Test
    fun stopsOnShiftClosureDutyOffUnpairDisableOrServiceStop() {
        for (stop in listOf<(Fixture) -> Unit>(
            { it.transport.shiftOpen = false; it.driver.refresh() },
            { it.driver.goOffDuty() },
            { it.driver.unpair() },
            { it.transport.meResponse = { FakeTransport.failed(403, "DISPATCH_DISABLED") }
                runCatching { it.driver.refresh() } },
            { it.driver.serviceDetached() },
        )) {
            val f = working()
            assertEquals(listOf(id(1)), f.ringing())
            stop(f)
            assertTrue(f.ringing().isEmpty())
        }
    }

    @Test
    fun waitsFifteenSecondsInBackgroundWithoutSendingExtraLocationEvents() {
        val f = working(*emptyArray())
        f.driver.startBreak()
        f.transport.meResponse = { FakeTransport.accepted(emptyList(), duty = "on_break")
            .apply { body.put("orders_revision", "assignment") } }
        f.transport.ordersResponse = { list("assignment", order(1)) }
        f.driver.nextWake()
        f.clock.elapsed += 14_999
        f.driver.tick()
        assertFalse(f.transport.requests.contains("GET" to "/me"))
        f.clock.elapsed++
        f.driver.tick()
        assertEquals(1, f.transport.requests.count { it == ("GET" to "/me") })
        assertEquals(listOf(id(1)), f.ringing())
        f.transport.meResponse = { FakeTransport.accepted(emptyList(), duty = "on_break")
            .apply { body.put("orders_revision", "taken-back") } }
        f.transport.ordersResponse = { list("taken-back") }
        f.clock.elapsed += 15_000
        f.driver.tick()
        assertEquals(2, f.transport.requests.count { it == ("GET" to "/me") })
        assertTrue(f.ringing().isEmpty())
        assertTrue(f.uploaded(EventKind.LOCATION).isEmpty())
    }

    @Test
    fun pollsAfterFifteenSecondsInBackgroundWhileRingingAwayFromStore() {
        val f = working(availability = "away")
        assertEquals(1, f.driver.state().getInt("orders_to_deliver"))
        assertEquals(listOf(id(1)), f.ringing())
        f.transport.meResponse = { FakeTransport.accepted(emptyList(), availability = "away")
            .apply { body.put("orders_revision", "second-order") } }
        f.transport.ordersResponse = { list("second-order", order(1), order(2)) }

        f.driver.nextWake()
        f.clock.elapsed += 14_999
        f.driver.tick()
        assertFalse(f.transport.requests.contains("GET" to "/me"))
        f.clock.elapsed++
        f.driver.tick()
        assertEquals(1, f.transport.requests.count { it == ("GET" to "/me") })
        assertEquals(listOf(id(1), id(2)), f.ringing())
    }

    @Test
    fun pollsAfterFifteenSecondsInBackgroundAtStoreWithAnAcceptedOrder() {
        val f = working(order(1).put("accepted_at", ACCEPTED_AT), availability = "at_store")
        assertEquals(1, f.driver.state().getInt("orders_to_deliver"))
        assertTrue(f.ringing().isEmpty())

        f.driver.nextWake()
        f.clock.elapsed += 14_999
        f.driver.tick()
        assertFalse(f.transport.requests.contains("GET" to "/me"))
        f.clock.elapsed++
        f.driver.tick()
        assertEquals(1, f.transport.requests.count { it == ("GET" to "/me") })
    }

    @Test
    fun keepsExistingForegroundAndBackgroundCadenceWhileDelivering() {
        val f = working(order(1).put("accepted_at", ACCEPTED_AT), availability = "away")
        f.driver.nextWake()
        f.clock.elapsed += 15_000
        f.driver.tick()
        assertFalse(f.transport.requests.contains("GET" to "/me"))
        f.platform.visible = true
        f.driver.activityVisibilityChanged()
        f.clock.elapsed += 19_999
        f.driver.tick()
        assertFalse(f.transport.requests.contains("GET" to "/me"))
        f.clock.elapsed++
        f.driver.tick()
        assertEquals(1, f.transport.requests.count { it == ("GET" to "/me") })
    }

    private fun working(vararg initial: JSONObject = arrayOf(order(1)), availability: String = "unknown"): Fixture =
        Fixture().apply {
            transport.availability = availability
            transport.ordersResponse = { list("initial", *initial) }
            driver.goOnDuty()
            driver.serviceAttached()
            driver.refreshOrders()
        }

    private fun Fixture.ringing() = driver.serviceState().ringing.map { it.id }
    private fun JSONObject.firstOrder() = getJSONArray("orders").getJSONObject(0)

    private fun order(n: Int) = JSONObject()
        .put("id", id(n)).put("number", (46 + n).toString()).put("accepted_at", JSONObject.NULL)

    private fun list(revision: String, vararg orders: JSONObject) = HttpResult(200, JSONObject()
        .put("orders_revision", revision).put("shift", JSONObject().put("open", true))
        .put("orders", JSONArray(orders.toList())))

    private fun id(n: Int) = "00000000-0000-4000-8000-00000000000$n"

    private companion object {
        const val ACCEPTED_AT = "2026-12-03T15:00:00Z"
    }
}
