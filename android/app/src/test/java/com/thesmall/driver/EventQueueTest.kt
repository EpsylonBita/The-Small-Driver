package com.thesmall.driver

import com.thesmall.driver.core.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class EventQueueTest {
    @Test
    fun sequenceSurvivesRestartAndGapsAfterCrash() {
        val f = Fixture()
        val first = f.writer.append(EventKind.DUTY_OFF)
        assertEquals(1L, first.seq)
        f.queue.failNextInsert = true
        assertThrows(IllegalStateException::class.java) { f.writer.append(EventKind.BREAK_START) }
        assertEquals(2L, f.store.lastSequence())
        val afterRestart = EventWriter(f.store, f.queue, f.clock).append(EventKind.BREAK_END)
        assertEquals(3L, afterRestart.seq)
        assertNotEquals(first.id, afterRestart.id)
        assertEquals(listOf(1L, 3L), f.queue.pending(50).map { it.seq })
    }

    @Test
    fun eventAgeUsesMonotonicTimeAcrossWallClockChangesAndAgesEarlierBoot() {
        val f = Fixture()
        val event = f.writer.append(EventKind.DUTY_OFF)
        f.clock.elapsed += 35_000L
        fun age() = ageOf(eventBatch(listOf(event), f.clock))
        assertEquals(35_000L, age())
        f.clock.wall += 18 * 3_600_000L
        assertEquals(35_000L, age())
        f.clock.wall -= 36 * 3_600_000L
        assertEquals(35_000L, age())
        f.clock.boot++
        f.clock.elapsed = 250
        assertEquals(86_400_000L, age())
    }

    @Test
    fun locationUsesFixTimeEvenWhenDeliveredLate() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.platform.connected = false
        f.fixAt(2, delayMs = 2_345)
        val fix = f.queue.first(EventKind.LOCATION)!!
        assertEquals(2_000L, fix.time.elapsedMs)
        assertEquals(2_345L, ageOf(eventBatch(listOf(fix), f.clock)))
    }

    @Test
    fun successRemovesExactlyNamedEventsAndStoresAuthoritativeResponse() {
        val f = Fixture()
        val events = List(5) { f.writer.append(EventKind.LOCATION_UNAVAILABLE) }
        val statuses = listOf("applied", "recorded", "duplicate", "unrecognized")
        f.transport.response = { batch ->
            val response = FakeTransport.accepted(batch, availability = "at_store")
            response.body.put("results", org.json.JSONArray(statuses.mapIndexed { index, status ->
                FakeTransport.decision(batch[index], status)
            }).put(JSONObject().put("client_event_id", "other").put("status", "applied")))
            response
        }
        f.driver.onConnectivityChanged(appVisible = true)
        // A queued refresh is the explicit retry entry point when there is no service.
        f.driver.refresh()
        assertEquals(events.takeLast(2).map { it.id }, f.queue.pending(50).map { it.id })
        assertEquals("at_store", f.store.record.availability)
        assertEquals("on_duty", f.store.record.duty)
        assertEquals(true, f.store.record.shiftOpen)
        assertEquals(30, f.store.record.thresholds.getInt("max_manual_age_seconds"))
    }

    @Test
    fun validationSplitIsolatesSingleBadEventBetweenGoodOnes() {
        val f = Fixture()
        val events = List(50) { f.writer.append(EventKind.LOCATION_UNAVAILABLE) }
        val bad = events[27]
        val applied = mutableListOf<Long>()
        f.transport.response = { batch ->
            if (batch.any { it.getString("client_event_id") == bad.id }) {
                FakeTransport.failed(400, "VALIDATION_ERROR")
            } else {
                applied += batch.map { it.getLong("seq") }
                FakeTransport.accepted(batch)
            }
        }
        f.driver.refresh()
        assertEquals(0, f.queue.count())
        assertEquals(1, f.queue.setAsideCount())
        assertEquals(events.filter { it != bad }.map { it.seq }, applied)
        assertEquals(1, f.transport.posts.count { batch ->
            batch.singleOrNull()?.getString("client_event_id") == bad.id
        })
        assertEquals("VALIDATION_ERROR", f.driver.diagnostics().getString("last_error_code"))
    }

    @Test
    fun batchesAreAscendingAndNeverExceedFifty() {
        val f = Fixture()
        val sequence = List(113) { f.writer.append(EventKind.LOCATION_UNAVAILABLE).seq }
        f.driver.refresh()
        assertEquals(listOf(50, 50, 13), f.transport.posts.map { it.size })
        assertEquals(sequence, f.transport.posts.flatten().map { it.getLong("seq") })
        assertEquals(0, f.queue.count())
    }

    @Test
    fun revokedAndMissingAuthStopServiceAndClearTokenAndQueue() {
        for (error in listOf("DRIVER_DEVICE_REVOKED", "DRIVER_AUTH_REQUIRED")) {
            val f = Fixture()
            f.driver.goOnDuty()
            val aside = f.writer.append(EventKind.LOCATION_UNAVAILABLE)
            f.queue.setAside(aside.id)
            f.transport.response = { FakeTransport.failed(401, error) }
            val failure = assertThrows(DriverFailure::class.java) { f.driver.manualReturn() }
            assertEquals(error, failure.code)
            assertEquals(1, f.platform.stops)
            assertNull(f.store.credential)
            assertEquals(0, f.queue.count())
            assertEquals(0, f.queue.setAsideCount())
            assertEquals("not_paired", f.driver.state().getString("blocked_reason"))
        }
    }

    @Test
    fun disabledKeepsPairingStopsServiceAndCancelsRetries() {
        for (error in listOf("DISPATCH_DISABLED", "MODULE_REQUIRED")) {
            val f = Fixture()
            f.driver.goOnDuty()
            f.transport.response = { FakeTransport.failed(403, error) }
            f.fixAt(2, meters = 150.0)
            assertEquals(1, f.platform.stops)
            assertNotNull(f.store.credential)
            assertEquals(1, f.queue.count())
            assertEquals("switched_off_by_store", f.driver.state().getString("blocked_reason"))
            assertNull(f.driver.nextWake())
            val sent = f.transport.posts.size
            f.clock.elapsed += 60_000L
            f.driver.tick()
            assertEquals(sent, f.transport.posts.size)
            f.transport.response = { FakeTransport.accepted(it) }
            f.driver.refresh()
            assertEquals(0, f.queue.count())
            assertTrue(f.driver.state().isNull("blocked_reason"))
        }
    }

    @Test
    fun transientFailuresBackOffAndKeepTheSameEvent() {
        val failures = listOf(
            FakeTransport.failed(409, "DISPATCH_BUSY"), FakeTransport.failed(429, "RATE_LIMITED"),
            FakeTransport.failed(503, "INTERNAL_ERROR"), HttpResult(0),
        )
        for (response in failures) {
            val f = Fixture()
            f.driver.goOnDuty()
            f.transport.response = { response }
            f.driver.startBreak()
            assertEquals(1, f.queue.count())
            val id = f.queue.first(EventKind.BREAK_START)!!.id
            for (delay in listOf(2_000L, 4_000L, 8_000L, 16_000L, 32_000L, 60_000L, 60_000L)) {
                val attempts = f.transport.posts.size
                assertEquals(f.clock.elapsed + delay, f.driver.nextWake())
                f.clock.elapsed += delay - 1
                f.driver.tick()
                assertEquals(attempts, f.transport.posts.size)
                f.clock.elapsed++
                f.driver.tick()
                assertEquals(attempts + 1, f.transport.posts.size)
                assertEquals(id, f.queue.first(EventKind.BREAK_START)!!.id)
            }
        }
    }

    @Test
    fun connectivityRecoveryRetriesWithoutWaitingForBackoff() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = false)
        f.driver.startBreak()
        assertEquals(1, f.queue.count())
        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = false)
        assertEquals(0, f.queue.count())
        assertEquals(1, f.uploaded(EventKind.BREAK_START).size)
    }

    @Test
    fun closedShiftStopsLocationAndQueuesDutyOffOnce() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.transport.response = { batch ->
            if (batch.any { it.getString("kind") == "duty_off" }) {
                FakeTransport.failed(409, "DISPATCH_BUSY")
            } else {
                FakeTransport.accepted(batch, shiftOpen = false)
            }
        }
        f.fixAt(2)
        assertNotNull(f.queue.first(EventKind.DUTY_OFF))
        assertEquals(1, f.queue.count())
        assertEquals(1, f.platform.stops)
        assertEquals("no_open_shift", f.driver.state().getString("blocked_reason"))
        f.transport.shiftOpen = false
        f.transport.response = { batch ->
            // The store reports him off duty from the moment it takes the event.
            f.transport.duty = "off_duty"
            FakeTransport.accepted(batch, duty = "off_duty", shiftOpen = false)
        }
        f.driver.refresh()
        f.driver.refresh()
        assertEquals(0, f.queue.count())
        assertEquals(2, f.uploaded(EventKind.DUTY_OFF).size)
    }

    @Test
    fun stoppingWithoutSignalKeepsRetryingAfterTheServiceHasGone() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.transport.response = { HttpResult(0) }
        assertEquals("off_duty", f.driver.goOffDuty().getString("duty_status"))
        assertFalse(f.driver.serviceState().keepRunning)
        assertNotNull(f.queue.first(EventKind.DUTY_OFF))
        val due = checkNotNull(f.driver.nextWake())
        f.transport.response = { FakeTransport.accepted(it, duty = "off_duty") }
        f.clock.elapsed = due - 1
        f.driver.tick()
        assertEquals(1, f.uploaded(EventKind.DUTY_OFF).size)
        f.clock.elapsed = due
        f.driver.tick()
        assertEquals(0, f.queue.count())
        assertEquals(2, f.uploaded(EventKind.DUTY_OFF).size)
        assertNull(f.driver.nextWake())
    }

    @Test
    fun dutyOffForAClosedShiftIsRetriedAfterTheServiceHasGone() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.transport.response = { batch ->
            if (batch.any { it.getString("kind") == "duty_off" }) {
                FakeTransport.failed(503, "INTERNAL_ERROR")
            } else {
                FakeTransport.accepted(batch, shiftOpen = false)
            }
        }
        f.fixAt(2)
        assertNotNull(f.queue.first(EventKind.DUTY_OFF))
        assertFalse(f.driver.serviceState().keepRunning)
        val due = checkNotNull(f.driver.nextWake())
        f.transport.response = { FakeTransport.accepted(it, duty = "off_duty", shiftOpen = false) }
        f.clock.elapsed = due
        f.driver.tick()
        assertEquals(0, f.queue.count())
        assertEquals(2, f.uploaded(EventKind.DUTY_OFF).size)
    }

    @Test
    fun aPendingStopIsSentWhenSignalReturnsWithTheAppClosed() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = false)
        f.driver.goOffDuty()
        assertEquals(1, f.queue.count())
        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = false)
        assertEquals(0, f.queue.count())
        assertEquals(1, f.uploaded(EventKind.DUTY_OFF).size)
    }

    private fun ageOf(request: JSONObject): Long {
        val sentAt = Instant.parse(request.getString("sent_at"))
        val occurredAt = Instant.parse(request.getJSONArray("events").getJSONObject(0).getString("occurred_at"))
        return sentAt.toEpochMilli() - occurredAt.toEpochMilli()
    }
}
