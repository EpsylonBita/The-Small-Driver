package com.thesmall.driver

import com.thesmall.driver.core.*
import org.junit.Assert.*
import org.junit.Test

class DutyAndLocationTest {
    @Test
    fun goOnDutyStartsOnlyAfterApplied() {
        val f = Fixture()
        f.transport.response = { batch ->
            assertEquals(0, f.platform.starts)
            assertEquals("duty_on", batch.single().getString("kind"))
            FakeTransport.accepted(batch)
        }
        assertEquals("on_duty", f.driver.goOnDuty().getString("duty_status"))
        assertEquals(1, f.platform.starts)
        f.driver.serviceAttached()
        assertTrue(f.driver.state().getBoolean("service_running"))
    }

    @Test
    fun dutyRefusalsReachScreenAndNeverStartTracking() {
        for (refusal in listOf("NO_OPEN_SHIFT", "ON_BREAK")) {
            val f = Fixture()
            f.transport.response = { batch ->
                val isDutyOn = batch.single().getString("kind") == "duty_on"
                FakeTransport.accepted(
                    batch,
                    duty = if (refusal == "ON_BREAK") "on_break" else "off_duty",
                    shiftOpen = refusal != "NO_OPEN_SHIFT",
                    status = if (isDutyOn) "recorded" else "applied",
                    refusal = refusal.takeIf { isDutyOn },
                )
            }
            val error = assertThrows(DriverFailure::class.java) { f.driver.goOnDuty() }
            assertEquals(refusal, error.code)
            assertEquals(refusal, f.driver.state().getString("last_refusal"))
            assertEquals(0, f.platform.starts)
            assertFalse(f.driver.serviceState().trackLocation)
        }
        val f = Fixture()
        f.transport.response = { FakeTransport.accepted(it, status = "duplicate") }
        val error = assertThrows(DriverFailure::class.java) { f.driver.goOnDuty() }
        assertEquals("DUTY_NOT_APPLIED", error.code)
        assertEquals(0, f.platform.starts)
    }

    @Test
    fun dutyOnIsNeverReplayedAfterOfflineOrAmbiguousResponse() {
        val f = Fixture()
        f.platform.connected = false
        assertEquals("OFFLINE", assertThrows(DriverFailure::class.java) { f.driver.goOnDuty() }.code)
        assertTrue(f.transport.posts.isEmpty())
        assertEquals(0, f.queue.count())
        f.platform.connected = true
        // Online, but no answer came back (phone trial 26/11: the first request timed out).
        // It is not "no signal", and the press is still never replayed.
        f.transport.response = { HttpResult(HttpResult.NO_RESPONSE) }
        assertEquals("NO_RESPONSE", assertThrows(DriverFailure::class.java) { f.driver.goOnDuty() }.code)
        assertEquals(0, f.queue.count())
        assertEquals(0, f.platform.starts)

        // Simulate death after the counter and row commit, before the response.
        f.writer.append(EventKind.DUTY_ON)
        val restarted = DriverController(f.clock, f.store, f.queue, f.transport, f.platform)
        assertEquals(0, restarted.state().getInt("pending_events"))
        assertFalse(restarted.serviceState().keepRunning)
    }

    @Test
    fun movingCadenceBreakAndOffDutySuppressFixes() {
        val f = Fixture()
        f.fixAt(2, meters = 200.0)
        assertTrue(f.uploaded(EventKind.LOCATION).isEmpty())
        f.driver.goOnDuty()
        f.fixAt(3, meters = 200.0)
        f.fixAt(62, meters = 200.0)
        assertEquals(1, f.uploaded(EventKind.LOCATION).size)
        f.fixAt(63, meters = 200.0)
        assertEquals(2, f.uploaded(EventKind.LOCATION).size)

        f.driver.startBreak()
        assertTrue(f.driver.serviceState().onBreak)
        assertTrue(f.driver.serviceState().keepRunning)
        assertFalse(f.driver.serviceState().trackLocation)
        f.fixAt(240, meters = 200.0)
        f.driver.tick()
        assertEquals(2, f.uploaded(EventKind.LOCATION).size)
        assertTrue(f.uploaded(EventKind.LOCATION_UNAVAILABLE).isEmpty())

        f.driver.endBreak()
        f.fixAt(241, meters = 200.0)
        assertTrue(f.driver.serviceState().trackLocation)
        assertEquals(3, f.uploaded(EventKind.LOCATION).size)
        f.driver.goOffDuty()
        assertFalse(f.driver.serviceState().keepRunning)
        f.fixAt(500, meters = 200.0)
        assertEquals(3, f.uploaded(EventKind.LOCATION).size)
        assertEquals(1, f.platform.stops)
    }

    @Test
    fun atStoreCadenceIsFiveMinutes() {
        val f = Fixture()
        f.transport.availability = "at_store"
        f.driver.goOnDuty()
        f.fixAt(2)
        f.fixAt(62)
        f.fixAt(180)
        f.fixAt(301)
        assertEquals(1, f.uploaded(EventKind.LOCATION).size)
        f.fixAt(302)
        assertEquals(2, f.uploaded(EventKind.LOCATION).size)
    }

    @Test
    fun missingFixMarksUnavailableOnceAndTheNextFixRestoresIt() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.clock.elapsed += 179_999L
        f.driver.tick()
        assertTrue(f.uploaded(EventKind.LOCATION_UNAVAILABLE).isEmpty())
        f.clock.elapsed++
        f.driver.tick()
        f.clock.elapsed += 10_000
        f.driver.tick()
        assertEquals(1, f.uploaded(EventKind.LOCATION_UNAVAILABLE).size)
        assertTrue(f.driver.serviceState().locationUnavailable)
        f.fixAt(192, meters = 200.0)
        f.fixAt(194, meters = 200.0)
        assertEquals(1, f.uploaded(EventKind.LOCATION_RESTORED).size)
        assertFalse(f.driver.serviceState().locationUnavailable)
    }

    @Test
    fun disabledProviderOrRevokedPermissionMarksLossWithoutWaitingForTimeout() {
        for (permissionLost in listOf(true, false)) {
            val f = Fixture()
            f.driver.goOnDuty()
            if (permissionLost) f.platform.permission = false else f.platform.locationEnabled = false
            f.driver.tick()
            f.driver.tick()
            assertEquals(1, f.uploaded(EventKind.LOCATION_UNAVAILABLE).size)
            assertFalse(f.driver.serviceState().trackLocation)
            f.platform.permission = true
            f.platform.locationEnabled = true
            f.driver.tick()
            assertTrue(f.uploaded(EventKind.LOCATION_RESTORED).isEmpty())
            f.fixAt(2, meters = 200.0)
            assertEquals(1, f.uploaded(EventKind.LOCATION_RESTORED).size)
        }
    }

    @Test
    fun offlineManualReturnExpiresAndNeverReachesTheApi() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = true)
        assertEquals(1, f.driver.manualReturn().getInt("pending_events"))
        f.clock.elapsed += 30_000L
        f.driver.tick()
        assertNotNull(f.queue.first(EventKind.RETURNED_MANUAL))
        f.clock.elapsed++
        f.driver.tick()
        assertNull(f.queue.first(EventKind.RETURNED_MANUAL))
        assertEquals("STALE_FIX", f.driver.state().getString("last_refusal"))
        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = true)
        assertTrue(f.uploaded(EventKind.RETURNED_MANUAL).isEmpty())
    }
}
