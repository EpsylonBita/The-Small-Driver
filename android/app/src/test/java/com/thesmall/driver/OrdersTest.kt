package com.thesmall.driver

import com.thesmall.driver.core.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class OrdersTest {
    @Test
    fun loadsOnlyContractFieldsAndToleratesNullsAcrossAllPaymentStates() {
        val f = Fixture()
        val states = listOf("cash", "card", "cash_and_card", "paid_online", "unknown")
        val source = states.mapIndexed { index, state ->
            order(id = orderId(index + 1)).apply {
                getJSONObject("payment").put("state", state)
                    .put("cash_amount", if (state in listOf("cash", "cash_and_card")) 18.5 else 0)
                    .put("card_amount", if (state in listOf("card", "cash_and_card")) 9 else 0)
                    .put("tip_amount", if (state == "paid_online") 1.5 else JSONObject.NULL)
                if (index == 4) {
                    put("customer", JSONObject.NULL)
                    put("address", JSONObject.NULL)
                    put("items", JSONObject.NULL)
                    put("address_missing", true)
                }
            }
        }
        f.transport.ordersResponse = { response(orders = source, hidden = 2) }

        val snapshot = f.driver.refreshOrders()
        assertEquals("loaded", snapshot.getString("status"))
        assertEquals(f.clock.wall, snapshot.getLong("loaded_at_ms"))
        assertEquals(REVISION, snapshot.getString("revision"))
        assertTrue(snapshot.getBoolean("shift_open"))
        assertEquals(2, snapshot.getInt("hidden_platform_orders"))
        assertEquals(5, f.driver.state().getInt("orders_count"))
        assertEquals(5, f.driver.state().getInt("orders_to_deliver"))
        assertEquals(5, f.published.last().getInt("orders_count"))
        for ((index, state) in states.withIndex()) {
            val value = snapshot.order(index)
            assertEquals(orderId(index + 1), value.getString("id"))
            assertTrue(value.isNull("platform"))
            assertTrue(value.isNull("delivered_at"))
            assertTrue(value.isNull("notes"))
            assertFalse(value.has("extra"))
            assertFalse(value.getBoolean("delivered_pending"))
            val payment = value.getJSONObject("payment")
            assertEquals(state, payment.getString("state"))
            assertEquals(if (state in listOf("cash", "cash_and_card")) 18.5 else 0.0, payment.getDouble("cash_amount"), 0.0)
            assertEquals(if (state in listOf("card", "cash_and_card")) 9.0 else 0.0, payment.getDouble("card_amount"), 0.0)
            assertEquals(if (state == "paid_online") 1.5 else 0.0, payment.getDouble("tip_amount"), 0.0)
            assertFalse(payment.has("extra"))
        }
        val first = snapshot.order()
        val address = first.getJSONObject("address")
        assertEquals(STREET, address.getString("street"))
        assertEquals(38.05, address.getDouble("latitude"), 0.0)
        assertTrue(address.isNull("longitude"))
        assertTrue(address.isNull("floor"))
        assertFalse(address.has("extra"))
        assertFalse(first.getJSONObject("customer").has("extra"))
        val item = first.getJSONArray("items").getJSONObject(0)
        assertEquals(ITEM, item.getString("name"))
        assertFalse(item.has("extra"))
        val modifier = item.getJSONArray("modifiers").getJSONObject(0)
        assertEquals(MODIFIER, modifier.getString("text"))
        assertTrue(modifier.getBoolean("little"))
        assertFalse(modifier.has("extra"))
        val child = item.getJSONArray("children").getJSONObject(0)
        assertTrue(child.isNull("name"))
        assertFalse(child.has("extra"))
        assertEquals(0, child.getJSONArray("children").length())
        val missing = snapshot.order(4)
        assertTrue(missing.getBoolean("address_missing"))
        assertTrue(missing.getJSONObject("address").isNull("street"))
        assertTrue(missing.getJSONObject("customer").isNull("phone"))
        assertEquals(0, missing.getJSONArray("items").length())
        assertEquals(1, f.requests("/orders"))
        assertEquals(snapshot.toString(), f.driver.getOrders().toString())
        assertEquals(1, f.requests("/orders"))
    }

    @Test
    fun reportsNeverLoadedFailedLoadedAndStaleWithoutLosingLoadTime() {
        val f = Fixture()
        val before = f.driver.getOrders()
        assertEquals("never_loaded", before.getString("status"))
        assertTrue(before.isNull("loaded_at_ms"))
        assertTrue(before.isNull("revision"))
        assertEquals(0, f.requests("/orders"))
        assertTrue(f.driver.state().isNull("orders_revision"))

        assertEquals("failed", f.driver.refreshOrders().getString("status"))
        f.transport.ordersResponse = { response() }
        assertEquals("loaded", f.driver.refreshOrders().getString("status"))
        val loadedAt = f.clock.wall

        f.transport.meResponse = { me(NEW_REVISION) }
        f.driver.refresh()
        val outdated = f.driver.getOrders()
        assertEquals("stale", outdated.getString("status"))
        assertEquals(REVISION, outdated.getString("revision"))
        assertEquals(NEW_REVISION, f.driver.state().getString("orders_revision"))
        assertEquals(NEW_REVISION, f.published.last().getString("orders_revision"))
        assertEquals(loadedAt, outdated.getLong("loaded_at_ms"))

        f.clock.wall += 5_000
        f.transport.ordersResponse = { response(NEW_REVISION) }
        f.driver.tick()
        assertEquals(f.clock.wall, f.driver.getOrders().getLong("loaded_at_ms"))
        f.clock.wall += 5_000
        f.transport.ordersResponse = { HttpResult(0) }
        val failedReload = f.driver.refreshOrders()
        assertEquals(NEW_REVISION, failedReload.getString("revision"))
        assertEquals("stale", failedReload.getString("status"))
        assertEquals(loadedAt + 5_000, failedReload.getLong("loaded_at_ms"))
        assertEquals(orderId(1), failedReload.order().getString("id"))
    }

    @Test
    fun meRevisionSchedulesExactlyOneLoad() {
        val f = Fixture()
        f.transport.meResponse = { me(REVISION) }
        f.transport.ordersResponse = { response() }
        f.driver.refresh()
        f.driver.refresh()
        assertEquals(f.clock.elapsed, f.driver.nextWake())
        f.driver.tick()
        f.driver.refresh()
        f.driver.tick()
        assertEquals(1, f.requests("/orders"))
    }

    @Test
    fun eventsRevisionSchedulesExactlyOneLoad() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        f.transport.response = { events ->
            FakeTransport.accepted(events).apply { body.put("orders_revision", NEW_REVISION) }
        }
        f.transport.ordersResponse = { response(NEW_REVISION) }
        f.driver.manualReturn()
        assertEquals("stale", f.driver.getOrders().getString("status"))
        f.driver.manualReturn()
        f.driver.tick()
        f.driver.manualReturn()
        f.driver.tick()
        assertEquals(2, f.requests("/orders"))
        assertEquals(NEW_REVISION, f.driver.getOrders().getString("revision"))
    }

    @Test
    fun pollsMeEveryTwentySecondsOnlyInEligibleVisibleSessions() {
        val f = Fixture()
        f.driver.activityVisibilityChanged()
        f.advance(20_000)
        assertEquals(0, f.requests("/me"))

        f.platform.visible = true
        f.driver.activityVisibilityChanged()
        assertEquals(f.clock.elapsed + 20_000, f.driver.nextWake())
        f.advance(19_999)
        assertEquals(0, f.requests("/me"))
        f.advance(1)
        assertEquals(1, f.requests("/me"))
        f.advance(20_000)
        assertEquals(2, f.requests("/me"))

        f.platform.visible = false
        f.advance(20_000)
        assertEquals(2, f.requests("/me"))
        assertNull(f.driver.nextWake())

        for (condition in listOf("closed shift", "switched off", "unpaired")) {
            val next = Fixture()
            next.platform.visible = true
            next.driver.activityVisibilityChanged()
            when (condition) {
                "closed shift" -> {
                    next.transport.shiftOpen = false
                    next.driver.refresh()
                }
                "switched off" -> {
                    next.transport.meResponse = { FakeTransport.failed(403, "DISPATCH_DISABLED") }
                    assertThrows(DriverFailure::class.java) { next.driver.refresh() }
                }
                "unpaired" -> next.driver.unpair()
            }
            val before = next.requests("/me")
            next.advance(60_000)
            assertEquals(condition, before, next.requests("/me"))
            assertNull(condition, next.driver.nextWake())
        }
    }

    @Test
    fun failedLoadsBackOffFromTwoSecondsToSixtyAndResetOnSuccess() {
        val f = Fixture()
        f.transport.meResponse = { me(REVISION) }
        f.driver.refresh()
        f.driver.tick()
        for (delay in listOf(2_000L, 4_000L, 8_000L, 16_000L, 32_000L, 60_000L, 60_000L)) {
            val attempts = f.requests("/orders")
            assertEquals(f.clock.elapsed + delay, f.driver.nextWake())
            f.driver.refresh()
            f.advance(delay - 1)
            assertEquals(attempts, f.requests("/orders"))
            f.advance(1)
            assertEquals(attempts + 1, f.requests("/orders"))
        }
        f.transport.ordersResponse = { response() }
        f.advance(60_000)
        assertNull(f.driver.nextWake())
        f.transport.ordersResponse = { FakeTransport.failed(429, "RATE_LIMITED") }
        assertEquals("stale", f.driver.refreshOrders().getString("status"))
        assertEquals(f.clock.elapsed + 2_000, f.driver.nextWake())
    }

    @Test
    fun failedLoadRetriesAreCancelledWhenClosedDisabledOrUnpaired() {
        for (condition in listOf("closed shift", "switched off", "unpaired")) {
            val f = Fixture()
            f.driver.refreshOrders()
            assertNotNull(f.driver.nextWake())
            when (condition) {
                "closed shift" -> {
                    f.transport.meResponse = { me("closed", open = false) }
                    f.transport.ordersResponse = { response("closed", open = false) }
                    f.driver.refresh()
                    f.driver.tick()
                }
                "switched off" -> {
                    f.transport.meResponse = { FakeTransport.failed(403, "MODULE_REQUIRED") }
                    assertThrows(DriverFailure::class.java) { f.driver.refresh() }
                }
                "unpaired" -> f.driver.unpair()
            }
            val attempts = f.requests("/orders")
            f.advance(60_000)
            assertEquals(condition, attempts, f.requests("/orders"))
            assertNull(condition, f.driver.nextWake())
        }
    }

    @Test
    fun marksOptimisticallyAndConfirmsOnReloadWithoutUsingLocationService() {
        val f = Fixture()
        f.platform.permission = false
        f.platform.locationEnabled = false
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        assertFalse(f.driver.state().getBoolean("service_wanted"))
        val marked = f.driver.markDelivered(orderId(1))
        assertTrue(marked.order().getBoolean("delivered_pending"))
        assertTrue(marked.order().isNull("delivered_at"))
        assertEquals(0, f.driver.state().getInt("orders_to_deliver"))
        assertEquals(0, f.published.last().getInt("orders_to_deliver"))
        assertTrue(f.queue.pending(EventKind.ORDER_DELIVERED).single().userAction)
        assertEquals(0, f.transport.posts.size)

        f.transport.response = { events ->
            FakeTransport.accepted(events, duty = "off_duty").apply { body.put("orders_revision", NEW_REVISION) }
        }
        f.transport.ordersResponse = { response(NEW_REVISION, listOf(order(deliveredAt = DELIVERED))) }
        f.driver.tick()

        val uploaded = f.uploaded(EventKind.ORDER_DELIVERED).single()
        val payload = uploaded.getJSONObject("payload")
        assertEquals(setOf("order_id"), payload.keys().asSequence().toSet())
        assertEquals(orderId(1), payload.getString("order_id"))
        assertEquals(0, f.queue.count())
        val confirmed = f.driver.getOrders().order()
        assertEquals(DELIVERED, confirmed.getString("delivered_at"))
        assertFalse(confirmed.getBoolean("delivered_pending"))
        assertEquals(0, f.driver.state().getInt("orders_to_deliver"))
        assertEquals(2, f.requests("/orders"))
        assertEquals(0, f.platform.starts)
        assertEquals(0, f.platform.stops)
    }

    @Test
    fun offlineMarkSurvivesRestartAndKeepsDoorTimeWhenEventuallySent() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = false)
        val pressedAt = f.clock.wall
        assertTrue(f.driver.markDelivered(orderId(1)).order().getBoolean("delivered_pending"))
        f.driver.tick()
        val pending = f.queue.first(EventKind.ORDER_DELIVERED)!!
        assertEquals(0, f.transport.posts.size)

        f.clock.boot++
        f.clock.elapsed = 1_000
        f.clock.wall += 3 * 86_400_000
        val restarted = f.newController()
        assertEquals("never_loaded", restarted.getOrders().getString("status"))
        assertTrue(restarted.state().isNull("orders_revision"))
        f.platform.connected = true
        assertTrue(restarted.refreshOrders().order().getBoolean("delivered_pending"))
        assertEquals(0, restarted.state().getInt("orders_to_deliver"))
        restarted.onConnectivityChanged(appVisible = false)
        val uploaded = f.uploaded(EventKind.ORDER_DELIVERED).single()
        assertEquals(pending.id, uploaded.getString("client_event_id"))
        assertEquals(pending.seq, uploaded.getLong("seq"))
        assertEquals(pressedAt, Instant.parse(uploaded.getString("occurred_at")).toEpochMilli())
        assertEquals(0, f.queue.count())
        assertEquals(0, f.platform.starts)
    }

    @Test
    fun refusalRemovesThePendingMarkReloadsAndAppearsInLastRefusal() {
        for (refusal in listOf("ORDER_NOT_YOURS", "ALREADY_DELIVERED")) {
            val f = Fixture()
            f.transport.ordersResponse = { response() }
            f.driver.refreshOrders()
            assertTrue(f.driver.markDelivered(orderId(1)).order().getBoolean("delivered_pending"))
            f.transport.response = { events ->
                FakeTransport.accepted(events, duty = "off_duty", status = "recorded", refusal = refusal)
                    .apply { body.put("orders_revision", REVISION) }
            }
            f.transport.ordersResponse = {
                response(orders = if (refusal == "ORDER_NOT_YOURS") emptyList() else listOf(order(deliveredAt = DELIVERED)))
            }
            f.driver.tick()
            assertEquals(2, f.requests("/orders"))
            assertEquals(0, f.queue.count())
            assertEquals(refusal, f.driver.state().getString("last_refusal"))
            val snapshot = f.driver.getOrders()
            if (refusal == "ORDER_NOT_YOURS") assertEquals(0, snapshot.getJSONArray("orders").length())
            else assertFalse(snapshot.order().getBoolean("delivered_pending"))
        }
    }

    @Test
    fun rejectsUnknownDeliveredAndAlreadyPendingIds() {
        val f = Fixture()
        f.transport.ordersResponse = { response(orders = listOf(order(), order(orderId(2), DELIVERED))) }
        f.driver.refreshOrders()
        for (id in listOf(orderId(3), orderId(2))) {
            assertEquals("ORDER_NOT_FOUND", assertThrows(DriverFailure::class.java) {
                f.driver.markDelivered(id)
            }.code)
        }
        assertEquals(0, f.queue.count())
        f.driver.markDelivered(orderId(1))
        assertEquals("ORDER_NOT_FOUND", assertThrows(DriverFailure::class.java) {
            f.driver.markDelivered(orderId(1))
        }.code)
        assertEquals(1, f.queue.count())
    }

    @Test
    fun returnMarksOptimisticallyAndConfirmsAsReturningWithoutLocation() {
        val f = Fixture()
        f.platform.permission = false
        f.platform.locationEnabled = false
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()

        val marked = f.driver.markReturned(orderId(1), "wrong_assignment").order()
        assertTrue(marked.getBoolean("return_pending"))
        assertTrue(marked.isNull("return_state"))
        assertTrue(marked.isNull("returned_at"))
        assertFalse(marked.getBoolean("delivered_pending"))
        assertEquals(0, f.published.last().getInt("orders_to_deliver"))
        assertTrue(f.queue.pending(EventKind.ORDER_RETURNED).single().userAction)
        assertTrue(f.transport.posts.isEmpty())

        f.transport.response = { events ->
            FakeTransport.accepted(events, duty = "off_duty").apply { body.put("orders_revision", NEW_REVISION) }
        }
        f.transport.ordersResponse = { response(NEW_REVISION, listOf(returningOrder())) }
        f.driver.tick()

        val event = f.uploaded(EventKind.ORDER_RETURNED).single()
        val payload = event.getJSONObject("payload")
        assertEquals(setOf("order_id", "reason"), payload.keys().asSequence().toSet())
        assertEquals(orderId(1), payload.getString("order_id"))
        assertEquals("wrong_assignment", payload.getString("reason"))
        assertEquals(0, f.queue.count())
        val confirmed = f.driver.getOrders().order()
        assertEquals("returning", confirmed.getString("return_state"))
        assertEquals(RETURNED, confirmed.getString("returned_at"))
        assertFalse(confirmed.getBoolean("return_pending"))
        assertEquals(0, f.driver.state().getInt("orders_to_deliver"))
        assertEquals(2, f.requests("/orders"))
        assertEquals(0, f.platform.starts)
        assertEquals(0, f.platform.stops)
    }

    @Test
    fun offlineReturnSendsOnReconnectionWithoutExpiring() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = false)

        assertTrue(f.driver.markReturned(orderId(1), "cannot_deliver").order().getBoolean("return_pending"))
        f.advance(3 * 86_400_000L)
        assertTrue(f.transport.posts.isEmpty())
        assertNotNull(f.queue.first(EventKind.ORDER_RETURNED))

        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = false)
        val payload = f.uploaded(EventKind.ORDER_RETURNED).single().getJSONObject("payload")
        assertEquals("cannot_deliver", payload.getString("reason"))
        assertEquals(0, f.queue.count())
        assertEquals(0, f.platform.starts)
        assertEquals(0, f.platform.stops)
    }

    @Test
    fun queuedReturnRestoresPendingMarkAndOriginalEventAfterRestart() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        f.platform.connected = false
        val pressedAt = f.clock.wall
        f.driver.markReturned(orderId(1), "customer_unreachable")
        val pending = f.queue.pending(EventKind.ORDER_RETURNED).single()

        f.clock.boot++
        f.clock.elapsed = 1_000
        f.clock.wall += 3 * 86_400_000L
        val restarted = f.newController()
        assertEquals("never_loaded", restarted.getOrders().getString("status"))
        f.platform.connected = true
        assertTrue(restarted.refreshOrders().order().getBoolean("return_pending"))
        assertEquals(0, restarted.state().getInt("orders_to_deliver"))
        f.transport.ordersResponse = { response(NEW_REVISION, listOf(returningOrder())) }
        val returning = restarted.refreshOrders().order()
        assertEquals("returning", returning.getString("return_state"))
        assertTrue(returning.getBoolean("return_pending"))
        assertEquals(f.clock.elapsed, restarted.nextWake())
        restarted.tick()

        val event = f.uploaded(EventKind.ORDER_RETURNED).single()
        assertEquals(pending.id, event.getString("client_event_id"))
        assertEquals(pending.seq, event.getLong("seq"))
        assertEquals(pressedAt, Instant.parse(event.getString("occurred_at")).toEpochMilli())
        assertEquals("customer_unreachable", event.getJSONObject("payload").getString("reason"))
        assertEquals(0, f.queue.count())
        assertFalse(restarted.getOrders().order().getBoolean("return_pending"))
    }

    @Test
    fun eachReturnRefusalRemovesMarkReloadsAndAppearsInLastRefusal() {
        for (refusal in listOf("ORDER_NOT_YOURS", "ALREADY_DELIVERED", "ALREADY_RETURNED")) {
            val f = Fixture()
            f.transport.ordersResponse = { response() }
            f.driver.refreshOrders()
            assertTrue(f.driver.markReturned(orderId(1), "other").order().getBoolean("return_pending"))
            f.transport.response = { events ->
                FakeTransport.accepted(events, duty = "off_duty", status = "recorded", refusal = refusal)
                    .apply { body.put("orders_revision", REVISION) }
            }
            f.transport.ordersResponse = {
                response(orders = when (refusal) {
                    "ORDER_NOT_YOURS" -> emptyList()
                    "ALREADY_DELIVERED" -> listOf(order(deliveredAt = DELIVERED))
                    else -> listOf(returningOrder())
                })
            }
            f.driver.tick()

            assertEquals(refusal, 2, f.requests("/orders"))
            assertEquals(refusal, 0, f.queue.count())
            assertEquals(refusal, f.driver.state().getString("last_refusal"))
            assertEquals(0, f.driver.state().getInt("orders_to_deliver"))
            val snapshot = f.driver.getOrders()
            if (refusal == "ORDER_NOT_YOURS") assertEmpty(snapshot)
            else assertFalse(snapshot.order().getBoolean("return_pending"))
        }
    }

    @Test
    fun markReturnedRejectsUnknownDeliveredDeliveredPendingReturningAndReturnPendingOrders() {
        val f = Fixture()
        f.transport.ordersResponse = {
            response(orders = listOf(order(), order(orderId(2), DELIVERED), returningOrder(orderId(3)), order(orderId(4))))
        }
        f.driver.refreshOrders()
        f.driver.markDelivered(orderId(1))
        f.driver.markReturned(orderId(4), "other")
        for (index in 1..5) {
            assertEquals("ORDER_NOT_FOUND", assertThrows(DriverFailure::class.java) {
                f.driver.markReturned(orderId(index), "other")
            }.code)
        }
        assertEquals(2, f.queue.count())
    }

    @Test
    fun markReturnedRejectsInvalidReasonWithoutQueueing() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        assertEquals("VALIDATION_ERROR", assertThrows(DriverFailure::class.java) {
            f.driver.markReturned(orderId(1), "unknown_reason")
        }.code)
        assertEquals(0, f.queue.count())
        assertFalse(f.driver.getOrders().order().getBoolean("return_pending"))
        assertTrue(f.transport.posts.isEmpty())
    }

    @Test
    fun deliveryCountExcludesReturningAndReturnPendingButIncludesRefusedReturns() {
        val f = Fixture()
        val refused = order(orderId(3)).put("return_state", "refused").put("returned_at", RETURNED)
        f.transport.ordersResponse = { response(orders = listOf(order(), returningOrder(orderId(2)), refused)) }
        f.driver.refreshOrders()
        assertEquals(2, f.driver.state().getInt("orders_to_deliver"))
        f.driver.markReturned(orderId(1), "other")
        assertEquals(3, f.driver.state().getInt("orders_count"))
        assertEquals(1, f.driver.state().getInt("orders_to_deliver"))
        assertEquals("refused", f.driver.getOrders().order(2).getString("return_state"))
        assertTrue(f.driver.markReturned(orderId(3), "other").order(2).getBoolean("return_pending"))
        assertEquals(0, f.driver.state().getInt("orders_to_deliver"))
    }

    @Test
    fun markDeliveredRejectsReturningAndReturnPendingOrders() {
        val f = Fixture()
        f.transport.ordersResponse = { response(orders = listOf(returningOrder(), order(orderId(2)))) }
        f.driver.refreshOrders()
        f.driver.markReturned(orderId(2), "other")
        for (index in 1..2) {
            assertEquals("ORDER_NOT_FOUND", assertThrows(DriverFailure::class.java) {
                f.driver.markDelivered(orderId(index))
            }.code)
        }
        assertTrue(f.queue.pending(EventKind.ORDER_DELIVERED).isEmpty())
    }

    @Test
    fun appliedReturnCanDisappearAndLeavesNoPendingMarkOnReassignment() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        f.driver.markReturned(orderId(1), "other")
        f.transport.response = { events ->
            FakeTransport.accepted(events, duty = "off_duty").apply { body.put("orders_revision", NEW_REVISION) }
        }
        f.transport.ordersResponse = { response(NEW_REVISION, emptyList()) }
        f.driver.tick()
        assertEmpty(f.driver.getOrders())
        assertEquals(0, f.queue.count())

        f.transport.ordersResponse = { response() }
        assertFalse(f.driver.refreshOrders().order().getBoolean("return_pending"))
        assertEquals(1, f.driver.state().getInt("orders_to_deliver"))
    }

    @Test
    fun driverUnpairClearsOrdersWithoutRecordingStoreRevocation() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        f.driver.markDelivered(orderId(1))
        val state = f.driver.unpair()
        assertFalse(state.getBoolean("unpaired_by_store"))
        assertFalse(f.newController().state().getBoolean("unpaired_by_store"))
        assertEquals(0, state.getInt("orders_count"))
        assertEquals(0, state.getInt("orders_to_deliver"))
        assertTrue(state.isNull("orders_revision"))
        assertEquals(0, f.queue.count())
        for (action in listOf({ f.driver.getOrders() }, { f.driver.refreshOrders() })) {
            assertEquals("NOT_PAIRED", assertThrows(DriverFailure::class.java) { action() }.code)
        }
        assertEquals(1, f.requests("/orders"))
    }

    @Test
    fun orders401WipesOrdersAndPersistsStoreRevocationUntilPairing() {
        for (error in listOf("DRIVER_DEVICE_REVOKED", "DRIVER_AUTH_REQUIRED")) {
            val f = Fixture()
            f.transport.ordersResponse = { response() }
            f.driver.refreshOrders()
            f.transport.ordersResponse = { FakeTransport.failed(401, error) }
            assertEmpty(f.driver.refreshOrders())
            val restarted = f.newController()
            assertFalse(restarted.state().getBoolean("paired"))
            assertTrue(restarted.state().getBoolean("unpaired_by_store"))
            assertTrue(restarted.state().isNull("orders_revision"))
            assertEquals(0, restarted.state().getInt("orders_count"))
            assertFalse(restarted.pair("code", "pin", "phone", "1").getBoolean("unpaired_by_store"))
            assertFalse(f.newController().state().getBoolean("unpaired_by_store"))
        }
    }

    @Test
    fun orders403EmptiesSnapshotAndKeepsPairing() {
        for (error in listOf("DISPATCH_DISABLED", "MODULE_REQUIRED")) {
            val f = Fixture()
            f.transport.ordersResponse = { response() }
            f.driver.refreshOrders()
            f.transport.ordersResponse = { FakeTransport.failed(403, error) }
            assertEmpty(f.driver.refreshOrders())
            assertEmpty(f.driver.getOrders())
            val state = f.driver.state()
            assertTrue(state.getBoolean("paired"))
            assertFalse(state.getBoolean("unpaired_by_store"))
            assertEquals("switched_off_by_store", state.getString("blocked_reason"))
            assertEquals(REVISION, state.getString("orders_revision"))
            assertEquals(0, state.getInt("orders_count"))
            assertNull(f.driver.nextWake())
        }
    }

    @Test
    fun closingShiftClearsOrdersFromMeEventsAndOrdersAnswers() {
        for (path in listOf("/me", "/events", "/orders")) {
            val f = Fixture()
            f.transport.ordersResponse = { response() }
            f.driver.refreshOrders()
            when (path) {
                "/me" -> {
                    f.transport.shiftOpen = false
                    f.transport.meResponse = { me("closed", open = false) }
                    f.driver.refresh()
                }
                "/events" -> {
                    f.transport.response = { events -> FakeTransport.accepted(events, shiftOpen = false)
                        .apply { body.put("orders_revision", "closed") } }
                    f.driver.manualReturn()
                }
                "/orders" -> {
                    f.transport.ordersResponse = { response("closed", open = false, hidden = 3) }
                    f.driver.refreshOrders()
                }
            }
            val snapshot = f.driver.getOrders()
            assertEmpty(snapshot)
            assertFalse(path, snapshot.getBoolean("shift_open"))
            assertEquals("closed", f.driver.state().getString("orders_revision"))
        }
    }

    @Test
    fun handinUsesTheLatestObjectFromMeEventsAndOrders() {
        val f = Fixture()
        assertTrue(f.driver.state().isNull("handin"))

        val fromMe = handin()
        f.transport.meResponse = { me(REVISION).apply { body.put("handin", fromMe) } }
        assertHandin(fromMe, f.driver.refresh())

        val fromEvents = handin(totalCents = -400, cashCents = 600)
        f.transport.response = { events ->
            FakeTransport.accepted(events, duty = "off_duty").apply { body.put("handin", fromEvents) }
        }
        assertHandin(fromEvents, f.driver.manualReturn())
        assertHandin(fromEvents, f.published.last())

        val fromOrders = handin(totalCents = 900, cashCents = 1_900)
        f.transport.ordersResponse = { response().apply { body.put("handin", fromOrders) } }
        f.driver.refreshOrders()
        assertHandin(fromOrders, f.driver.state())
        assertHandin(fromOrders, f.published.last())
        assertTrue(f.newController().state().isNull("handin"))
    }

    @Test
    fun handinBecomesNullForMissingOrNullFieldsFromEveryEndpoint() {
        for (path in listOf("/me", "/events", "/orders")) {
            for (includeNull in listOf(false, true)) {
                val f = Fixture()
                f.transport.ordersResponse = { response().apply { body.put("handin", handin()) } }
                f.driver.refreshOrders()

                fun HttpResult.withNoHandin() = apply {
                    if (includeNull) body.put("handin", JSONObject.NULL)
                }
                when (path) {
                    "/me" -> {
                        f.transport.meResponse = { me(REVISION).withNoHandin() }
                        f.driver.refresh()
                    }
                    "/events" -> {
                        f.transport.response = { events -> FakeTransport.accepted(events).withNoHandin() }
                        f.driver.manualReturn()
                    }
                    "/orders" -> {
                        f.transport.ordersResponse = { response().withNoHandin() }
                        f.driver.refreshOrders()
                    }
                }
                assertTrue(path, f.driver.state().has("handin"))
                assertTrue(path, f.driver.state().isNull("handin"))
                assertTrue(path, f.published.last().isNull("handin"))
            }
        }
    }

    @Test
    fun handinClearsOnUnpair401And403() {
        val f = Fixture()
        f.transport.ordersResponse = { response().apply { body.put("handin", handin()) } }
        f.driver.refreshOrders()
        assertTrue(f.driver.unpair().isNull("handin"))
        assertTrue(f.published.last().isNull("handin"))

        for ((status, code) in listOf(
            401 to "DRIVER_DEVICE_REVOKED", 401 to "HTTP_401",
            403 to "DISPATCH_DISABLED", 403 to "HTTP_403",
        )) {
            val paired = Fixture()
            paired.transport.ordersResponse = { response().apply { body.put("handin", handin()) } }
            paired.driver.refreshOrders()
            assertNotNull(paired.driver.state().optJSONObject("handin"))
            paired.transport.meResponse = { FakeTransport.failed(status, code) }

            assertEquals(code, assertThrows(DriverFailure::class.java) { paired.driver.refresh() }.code)
            assertTrue(code, paired.driver.state().isNull("handin"))
            assertTrue(code, paired.published.last().isNull("handin"))
        }
    }

    @Test
    fun handinClearsWhenAnyEndpointClosesTheShift() {
        for (path in listOf("/me", "/events", "/orders")) {
            val f = Fixture()
            f.transport.ordersResponse = { response().apply { body.put("handin", handin()) } }
            f.driver.refreshOrders()
            f.transport.shiftOpen = false
            when (path) {
                "/me" -> {
                    f.transport.meResponse = { me("closed", open = false).apply { body.put("handin", handin()) } }
                    f.driver.refresh()
                }
                "/events" -> {
                    f.transport.response = { events ->
                        FakeTransport.accepted(events, duty = "off_duty", shiftOpen = false)
                            .apply { body.put("orders_revision", "closed").put("handin", handin()) }
                    }
                    f.driver.manualReturn()
                }
                "/orders" -> {
                    f.transport.ordersResponse = { response("closed", open = false).apply { body.put("handin", handin()) } }
                    f.driver.refreshOrders()
                }
            }
            assertFalse(path, f.driver.state().getBoolean("shift_open"))
            assertTrue(path, f.driver.state().isNull("handin"))
            assertTrue(path, f.published.last().isNull("handin"))
        }
    }

    @Test
    fun handinChangePublishesOnceAndSameValuesInAnotherKeyOrderDoNotPublish() {
        val f = Fixture()
        f.transport.ordersResponse = { response() }
        f.driver.refreshOrders()
        val first = handin()
        f.published.clear()

        f.transport.meResponse = { me(REVISION).apply { body.put("handin", first) } }
        f.driver.refresh()
        assertHandin(first, f.published.single())
        val reordered = JSONObject().apply {
            first.keys().asSequence().toList().reversed().forEach { put(it, first.get(it)) }
        }
        f.transport.meResponse = { me(REVISION).apply { body.put("handin", reordered) } }
        f.driver.refresh()
        assertEquals(1, f.published.size)

        val second = handin(totalCents = 800, cashCents = 1_800)
        f.published.clear()
        f.transport.response = { events ->
            FakeTransport.accepted(events, duty = "off_duty")
                .apply { body.put("orders_revision", NEW_REVISION).put("handin", second) }
        }
        f.driver.manualReturn()
        assertHandin(second, f.published.single())

        val third = handin(totalCents = 900, cashCents = 1_900)
        f.published.clear()
        f.transport.ordersResponse = { response(NEW_REVISION).apply { body.put("handin", third) } }
        f.driver.refreshOrders()
        assertHandin(third, f.published.single())
    }

    @Test
    fun serviceWantedIsIndependentOfWhetherTheServiceHasAttached() {
        val f = Fixture()
        val started = f.driver.goOnDuty()
        assertTrue(started.getBoolean("service_wanted"))
        assertFalse(started.getBoolean("service_running"))
        f.driver.serviceAttached()
        assertTrue(f.driver.state().getBoolean("service_running"))
        assertFalse(f.driver.goOffDuty().getBoolean("service_wanted"))
    }

    @Test
    fun privateOrderDetailsNeverEnterDriverRecordStateOrDiagnostics() {
        val f = Fixture()
        val number = "PRIVATE-ORDER-47"
        val amounts = handin()
        val orders = listOf(returningOrder(), order(orderId(2)).put("number", number))
        f.transport.ordersResponse = { response(orders = orders).apply { body.put("handin", amounts) } }
        val raw = f.driver.refreshOrders().toString()
        val marked = f.driver.markReturned(orderId(2), "other")
        assertTrue(marked.order(1).getBoolean("return_pending"))
        assertEquals("returning", marked.order().getString("return_state"))

        val record = f.store.load()
        val preferencesJson = record.toJson()
        val state = f.driver.state()
        val diagnostics = f.driver.diagnostics()
        val protected = listOf(record, preferencesJson, state, diagnostics) + f.published
        val event = f.queue.pending(50).single()
        assertEquals(EventKind.ORDER_RETURNED, event.kind)
        assertEquals(setOf("order_id", "reason"), event.payload.keys().asSequence().toSet())
        for (secret in listOf(STREET, PERSON, PHONE, ITEM, MODIFIER, number, orderId(1), orderId(2))) {
            assertTrue(raw.contains(secret))
            for (value in protected) assertFalse(value.toString().contains(secret))
            if (secret != orderId(2)) assertFalse(event.payload.toString().contains(secret))
        }
        assertFalse(preferencesJson.has("orders_revision"))
        for (value in listOf(record, preferencesJson, diagnostics, event.payload)) {
            assertFalse(value.toString().contains("total_cents"))
        }
        assertHandin(amounts, state)
        assertFalse(state.has("orders"))
    }

    private fun assertHandin(expected: JSONObject, state: JSONObject) {
        val actual = state.getJSONObject("handin")
        val keys = expected.keys().asSequence().toSet()
        assertEquals(keys, actual.keys().asSequence().toSet())
        for (key in keys) assertEquals(expected.get(key), actual.get(key))
    }

    private fun handin(totalCents: Int = 650, cashCents: Int = 1_650) = JSONObject()
        .put("total_cents", totalCents)
        .put("opening_float_cents", 500)
        .put("cash_from_orders_cents", cashCents)
        .put("expenses_cents", 1_250)
        .put("kept_tips_cents", 250)
        .put("currency", "EUR")
        .put("computed_at", RETURNED)

    private fun returningOrder(id: String = orderId(1)) =
        order(id).put("return_state", "returning").put("returned_at", RETURNED)

    private fun assertEmpty(snapshot: JSONObject) {
        assertEquals(0, snapshot.getJSONArray("orders").length())
        assertEquals(0, snapshot.getInt("hidden_platform_orders"))
    }

    private fun Fixture.requests(path: String) = transport.requests.count { it == ("GET" to path) }

    private fun Fixture.advance(ms: Long) {
        clock.elapsed += ms
        clock.wall += ms
        driver.tick()
    }

    private fun JSONObject.order(index: Int = 0) = getJSONArray("orders").getJSONObject(index)

    private fun response(
        revision: String = REVISION,
        orders: List<JSONObject> = listOf(order()),
        open: Boolean = true,
        hidden: Int = 0,
    ) = HttpResult(200, JSONObject()
        .put("shift", JSONObject().put("open", open))
        .put("orders_revision", revision)
        .put("hidden_platform_orders", hidden)
        .put("orders", JSONArray(orders)))

    private fun me(revision: String, open: Boolean = true) =
        FakeTransport.accepted(emptyList(), duty = "off_duty", shiftOpen = open)
            .apply { body.put("orders_revision", revision) }

    private fun order(id: String = orderId(1), deliveredAt: String? = null) = JSONObject()
        .put("id", id).put("number", "47").put("platform", JSONObject.NULL)
        .put("assigned_at", "2026-11-26T14:05:00.000Z").put("delivered_at", deliveredAt ?: JSONObject.NULL)
        .put("address", JSONObject().put("street", STREET).put("city", "Thessaloniki")
            .put("postal_code", "546 22").put("floor", JSONObject.NULL)
            .put("ringer", "Ring twice").put("notes", JSONObject.NULL)
            .put("latitude", 38.05).put("longitude", JSONObject.NULL).put("extra", "unrecognised"))
        .put("address_missing", false)
        .put("customer", JSONObject().put("name", PERSON).put("phone", PHONE).put("extra", "unrecognised"))
        .put("notes", JSONObject.NULL)
        .put("items", JSONArray().put(JSONObject().put("name", ITEM).put("quantity", 2)
            .put("notes", JSONObject.NULL).put("extra", "unrecognised")
            .put("modifiers", JSONArray().put(JSONObject().put("text", MODIFIER).put("quantity", 1)
                .put("without", false).put("little", true).put("extra", "unrecognised")))
            .put("children", JSONArray().put(JSONObject().put("name", JSONObject.NULL)
                .put("quantity", 1).put("extra", "unrecognised")))))
        .put("payment", JSONObject().put("state", "cash").put("cash_amount", 18.5)
            .put("card_amount", 0).put("currency", "EUR").put("extra", "unrecognised"))
        .put("extra", "unrecognised")

    private fun orderId(index: Int) = "00000000-0000-4000-8000-00000000000" + index

    private companion object {
        const val REVISION = "9f2c41d07ab3e658"
        const val NEW_REVISION = "ecdca48e28a319eb"
        const val DELIVERED = "2026-11-26T14:21:07.000Z"
        const val RETURNED = "2026-11-26T14:24:10.000Z"
        const val STREET = "Private Example Street 124"
        const val PERSON = "Private Customer Name"
        const val PHONE = "6940000000"
        const val ITEM = "Private Ordered Item"
        const val MODIFIER = "Private Modifier"
    }
}
