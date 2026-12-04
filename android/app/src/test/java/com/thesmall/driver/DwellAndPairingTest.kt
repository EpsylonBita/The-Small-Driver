package com.thesmall.driver

import com.thesmall.driver.core.*
import org.junit.Assert.*
import org.junit.Test

class DwellAndPairingTest {
    private val store = StoreZone(0.0, 0.0, 70, 30, 45, 60, 40)

    @Test
    fun arrivalNeedsDwellAndAnAccurateFix() {
        val tracker = DwellTracker()
        fun fix(t: Long, meters: Double = 0.0, accuracy: Double = 3.0) =
            tracker.fix(position(t, meters, accuracy), store, serverAtStore = false)

        assertNull(fix(1, accuracy = 41.0))
        assertNull(fix(5))
        assertNull(fix(49))
        assertNull(fix(50, accuracy = 41.0))
        assertEquals(ZoneEvent.Arrived(45.0), fix(50, accuracy = 40.0))
    }

    @Test
    fun quicklyDrivingThroughTheZoneEmitsNothing() {
        val tracker = DwellTracker()
        for ((seconds, meters) in listOf(1L to 150.0, 6L to 65.0, 12L to 30.0, 24L to 140.0, 90L to 150.0)) {
            assertNull(tracker.fix(position(seconds, meters), store, serverAtStore = false))
        }
    }

    @Test
    fun reassertionUsesFreshIdsAndReplacesPendingArrivals() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = true)
        f.fixAt(2)
        f.fixAt(46)
        assertNull(f.queue.first(EventKind.ARRIVED_STORE))
        f.fixAt(47)
        val first = f.queue.first(EventKind.ARRIVED_STORE)!!
        assertEquals(45.0, first.payload.getDouble("dwell_seconds"), 0.0)
        f.fixAt(66)
        assertEquals(first.id, f.queue.first(EventKind.ARRIVED_STORE)!!.id)
        f.fixAt(67)
        val next = f.queue.first(EventKind.ARRIVED_STORE)!!
        assertEquals(1, f.queue.pending(50).count { it.kind == EventKind.ARRIVED_STORE })
        assertNotEquals(first.id, next.id)
        assertTrue(next.seq > first.seq)
        assertEquals(67_000L, next.time.elapsedMs)
        assertEquals(65.0, next.payload.getDouble("dwell_seconds"), 0.0)
        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = true)
        f.fixAt(87)
        assertEquals(listOf(next.id), f.uploaded(EventKind.ARRIVED_STORE).map { it.getString("client_event_id") })
    }

    @Test
    fun oldOfflineArrivalIsNotReplayedOnReconnection() {
        val f = Fixture()
        f.driver.goOnDuty()
        f.platform.connected = false
        f.driver.onConnectivityChanged(appVisible = true)
        f.fixAt(2)
        f.fixAt(47)
        assertNotNull(f.queue.first(EventKind.ARRIVED_STORE))
        f.clock.elapsed += 31_000L
        f.platform.connected = true
        f.driver.onConnectivityChanged(appVisible = true)
        assertNull(f.queue.first(EventKind.ARRIVED_STORE))
        assertTrue(f.uploaded(EventKind.ARRIVED_STORE).isEmpty())
        f.fixAt(79)
        assertEquals(1, f.uploaded(EventKind.ARRIVED_STORE).size)
    }

    @Test
    fun hysteresisPreventsJitterAndWaitsForContinuousExitDwell() {
        val tracker = DwellTracker()
        fun fix(t: Long, meters: Double, atStore: Boolean = true) =
            tracker.fix(position(t, meters), store, serverAtStore = atStore)

        assertNull(fix(1, 69.0))
        assertNull(fix(5, 75.0))
        assertNull(fix(20, 101.0))
        assertNull(fix(33, 90.0))
        assertNull(fix(75, 69.0))
        assertNull(fix(121, 69.0)) // Still at the same visit after the jitter.
        assertNull(fix(122, 110.0))
        assertNull(fix(181, 110.0))
        assertEquals(ZoneEvent.Left, fix(182, 110.0))
        assertNull(fix(183, 110.0))
        assertNull(fix(184, 69.0, atStore = false))
        assertNull(fix(228, 69.0, atStore = false))
        assertEquals(ZoneEvent.Arrived(45.0), fix(229, 69.0, atStore = false))
    }

    @Test
    fun noStoreCoordinatesMeansNoAutomaticArrivalOrDeparture() {
        val tracker = DwellTracker()
        assertNull(tracker.fix(position(1, 0.0), null, serverAtStore = false))
        assertNull(tracker.fix(position(46, 0.0), null, serverAtStore = false))
        assertNull(tracker.fix(position(48, 200.0), null, serverAtStore = true))
        assertNull(tracker.fix(position(110, 200.0), null, serverAtStore = true))
    }

    @Test
    fun scannerAndDeepLinkRequireTheExactPairingPayload() {
        val valid = "thesmall-driver://pair?v=1&code=ABCD-2345"
        assertEquals("ABCD-2345", PairingCode.parse(valid))
        for (invalid in listOf(
            null, "", "ABCD-2345", "https://pair?v=1&code=ABCD-2345",
            valid.replace("v=1", "v=2"), valid.replace("pair?", "pair/?"),
            valid.replace("ABCD-2345", "ABCD2345"), valid.replace("ABCD-2345", "abcd-2345"),
            valid.replace("ABCD-2345", "ABCI-0123"), valid.replace("ABCD-2345", "ABCD%2D2345"),
            valid.replace("?v=1&code=ABCD-2345", "?code=ABCD-2345&v=1"),
            "$valid&code=EFGH-6789", "$valid#end", "$valid ",
        )) {
            assertNull(PairingCode.parse(invalid))
        }
    }

    private fun position(seconds: Long, meters: Double, accuracy: Double = 3.0) =
        Fix(0.0, meters / 111_195, accuracy, seconds * 1_000_000_000L)
}
