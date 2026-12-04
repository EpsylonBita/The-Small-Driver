package com.thesmall.driver.service

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.thesmall.driver.MainActivity
import com.thesmall.driver.R
import com.thesmall.driver.core.DriverServiceState
import com.thesmall.driver.core.Fix
import com.thesmall.driver.core.LocationSource
import java.util.Locale

class DriverLocationService : Service() {
    private val runtime by lazy { DriverRuntime.get(this) }
    private val notifications by lazy { getSystemService(NotificationManager::class.java) }
    private val orderAlerts by lazy { OrderAlertNotification(this, runtime) }
    private val source: LocationSource by lazy { FusedDriverLocationSource(this) }
    private val wakeLock by lazy {
        getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TheSmallDriver:dispatch")
            .apply { setReferenceCounted(false) }
    }
    private var ticket = 0L
    private var currentStartId = 0
    private var nextLocationAttempt = 0L
    private var notificationText = 0
    private var notificationLocale: Locale? = null
    private lateinit var notificationContext: Context
    private var requesting = false
    private val providers = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!runtime.locationStatus().available) stopUpdates()
            runtime.onLocationSettingChanged(ticket)
        }
    }

    override fun onCreate() {
        super.onCreate()
        refreshNotificationLanguage()
        val changes = IntentFilter(LocationManager.MODE_CHANGED_ACTION).apply {
            addAction(LocationManager.PROVIDERS_CHANGED_ACTION)
        }
        ContextCompat.registerReceiver(this, providers, changes, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        refreshNotificationLanguage()
    }

    internal fun refreshNotificationLanguage() {
        val locale = driverLocale(this)
        if (locale == notificationLocale) return
        notificationLocale = locale
        notificationContext = localizedDriverContext(this, locale)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notifications.createNotificationChannel(
                NotificationChannel(CHANNEL, notificationContext.getString(R.string.driver_channel),
                    NotificationManager.IMPORTANCE_LOW),
            )
        }
        if (notificationText != 0 && runtime.isWanted(ticket)) {
            notifications.notify(NOTIFICATION_ID, notification(notificationText))
        }
        orderAlerts.refreshLanguage(notificationContext)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val requested = intent?.getLongExtra(DriverRuntime.EXTRA_TICKET, 0) ?: 0
        try {
            if (notificationText == 0) {
                ServiceCompat.startForeground(
                    this, NOTIFICATION_ID, notification(R.string.driver_working),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
                )
                notificationText = R.string.driver_working
            }
        } catch (_: RuntimeException) {
            runtime.foregroundFailed(requested)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (!runtime.isWanted(requested)) {
            if (!runtime.hasWantedService()) stopSelf(startId)
            return START_NOT_STICKY
        }
        if (ticket != requested) {
            stopUpdates()
            orderAlerts.stop()
        }
        ticket = requested
        currentStartId = startId
        runtime.serviceStarted(this, requested)
        return START_NOT_STICKY
    }

    internal fun render(expectedTicket: Long, state: DriverServiceState) {
        if (ticket != expectedTicket || !runtime.isWanted(ticket) || !state.keepRunning) return
        setAwake(state.stayAwake)
        orderAlerts.render(ticket, state.ringing)
        if (state.trackLocation) startUpdates() else stopUpdates()
        val text = when {
            state.onBreak -> R.string.driver_on_break
            state.locationUnavailable -> R.string.driver_location_unavailable
            state.atStore -> R.string.driver_at_store
            else -> R.string.driver_working
        }
        if (text != notificationText) {
            notifications.notify(NOTIFICATION_ID, notification(text))
            notificationText = text
        }
    }

    internal fun stopIfTicket(expected: Long) {
        if (ticket == expected) {
            stopUpdates()
            orderAlerts.stop()
            setAwake(false)
            if (!runtime.hasWantedService()) stopSelf(currentStartId)
        }
    }

    override fun onDestroy() {
        unregisterReceiver(providers)
        notificationText = 0
        orderAlerts.stop()
        stopUpdates()
        setAwake(false)
        runtime.serviceStopped(this, ticket)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startUpdates() {
        if (requesting || SystemClock.elapsedRealtime() < nextLocationAttempt) return
        val current = ticket
        requesting = true
        source.start(
            onFix = { fix -> runtime.onFix(current, fix) },
            onFailure = {
                requesting = false
                nextLocationAttempt = SystemClock.elapsedRealtime() + 5_000L
                runtime.onLocationFailure(current)
            },
        )
    }

    private fun stopUpdates() {
        if (!requesting) return
        requesting = false
        source.stop()
    }

    @SuppressLint("WakelockTimeout")
    private fun setAwake(awake: Boolean) {
        // Keep location, order polling and pending sends working with the screen off.
        if (awake && !wakeLock.isHeld) wakeLock.acquire()
        if (!awake && wakeLock.isHeld) wakeLock.release()
    }

    private fun notification(text: Int): Notification {
        val open = Intent(this, MainActivity::class.java)
        val pending = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_driver_location)
            .setContentTitle(notificationContext.getString(R.string.app_name))
            .setContentText(notificationContext.getString(text))
            .setContentIntent(pending)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private companion object {
        const val CHANNEL = "driver_work"
        const val NOTIFICATION_ID = 8650
    }
}

private class FusedDriverLocationSource(context: Context) : LocationSource {
    private val client = LocationServices.getFusedLocationProviderClient(context)
    private var callback: LocationCallback? = null

    @SuppressLint("MissingPermission")
    override fun start(onFix: (Fix) -> Unit, onFailure: () -> Unit) {
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5_000)
            .setMinUpdateIntervalMillis(3_000)
            .setMaxUpdateAgeMillis(0)
            .build()
        val registration = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                if (callback !== this) return
                result.locations.forEach { location ->
                    if (location.hasAccuracy()) {
                        onFix(Fix(
                            location.latitude, location.longitude, location.accuracy.toDouble(),
                            location.elapsedRealtimeNanos,
                            location.speed.toDouble().takeIf { location.hasSpeed() },
                        ))
                    }
                }
            }
        }
        callback = registration
        fun failed() {
            if (callback === registration) {
                callback = null
                onFailure()
            }
        }
        try {
            client.requestLocationUpdates(request, registration, Looper.getMainLooper())
                .addOnFailureListener { failed() }
        } catch (_: SecurityException) {
            failed()
        }
    }

    override fun stop() {
        val current = callback ?: return
        callback = null
        client.removeLocationUpdates(current)
    }
}
