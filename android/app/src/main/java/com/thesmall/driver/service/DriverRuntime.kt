package com.thesmall.driver.service

import android.Manifest
import android.app.NotificationManager
import android.net.Uri
import android.os.Build
import com.thesmall.driver.MainActivity
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.thesmall.driver.BuildConfig
import com.thesmall.driver.core.DriverClock
import com.thesmall.driver.core.DriverController
import com.thesmall.driver.core.DriverFailure
import com.thesmall.driver.core.DriverPlatform
import com.thesmall.driver.core.Fix
import com.thesmall.driver.core.LocationStatus
import com.thesmall.driver.core.PairingCode
import com.thesmall.driver.core.validateBaseUrl
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

internal class DriverRuntime private constructor(private val context: Context) : DriverPlatform {
    private val executor = ScheduledThreadPoolExecutor(1).apply { removeOnCancelPolicy = true }
    private val main = Handler(Looper.getMainLooper())
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val locations = context.getSystemService(LocationManager::class.java)
    private val pendingPairingCode = AtomicReference<String?>()
    private val nextTicket = AtomicLong()
    private val wantedTicket = AtomicLong()
    private val listeners = CopyOnWriteArraySet<(JSONObject) -> Unit>()
    private val storage = AndroidDriverStorage(context)
    private val debugPreferences = if (BuildConfig.DEBUG) {
        context.getSharedPreferences("driver_debug", Context.MODE_PRIVATE)
    } else null
    private val clock = object : DriverClock {
        private val boot = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
        override fun elapsedMs() = SystemClock.elapsedRealtime()
        override fun wallMs() = System.currentTimeMillis()
        override fun bootCount() = boot
    }
    private val transport = DispatchHttpTransport {
        if (BuildConfig.DEBUG) {
            debugPreferences?.getString("base_url", null) ?: BuildConfig.DISPATCH_BASE_URL
        } else {
            BuildConfig.DISPATCH_BASE_URL
        }
    }
    private val controller: DriverController by lazy {
        DriverController(clock, storage, SQLiteEventQueue(context), transport, this, ::publish)
    }
    @Volatile private var visibleActivity: Activity? = null
    @Volatile private var service: DriverLocationService? = null
    private var serviceTicket = 0L
    private var scheduled: ScheduledFuture<*>? = null
    private var lastPublished: String? = null
    @Volatile private var lastRingingCount = 0

    init {
        connectivity.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = connectivityChanged(newlyAvailable = true)
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = connectivityChanged()
            override fun onLost(network: Network) = connectivityChanged()
        })
    }

    fun capturePairingCode(link: String?) {
        val code = PairingCode.parse(link) ?: return
        pendingPairingCode.set(code)
        // Prompt a mounted screen to consume a new link even when its state is unchanged.
        dispatch { lastPublished = null }
    }

    fun consumePairingCode(): String? = pendingPairingCode.getAndSet(null)

    fun canUseFullScreenAlert(): Boolean =
        Build.VERSION.SDK_INT < 34 ||
            context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

    fun claimFullScreenPrompt() = !canUseFullScreenAlert() && storage.claimFullScreenPrompt()

    fun openFullScreenSettings() {
        if (Build.VERSION.SDK_INT < 34) return
        context.startActivity(
            Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    /** «Display over other apps»: lets a new order open the app over another app (founder, 17/12/2026). */
    fun canShowOverApps(): Boolean = Settings.canDrawOverlays(context)

    fun claimOverAppsPrompt() = !canShowOverApps() && storage.claimOverAppsPrompt()

    fun openOverAppsSettings() {
        context.startActivity(
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }

    fun canDisplayOrderAlert() = hasWantedService() && lastRingingCount > 0 && canUseFullScreenAlert()

    fun requestOrderAlert() = dispatch { openRingScreen() }

    fun dismissOrderAlertWindow() {
        main.post { (visibleActivity as? MainActivity)?.setOrderAlertWindow(false) }
    }

    fun orderAlertSounded(ticket: Long) = dispatch {
        if (isWanted(ticket)) ringSounded()
    }

    fun acceptFromNotification(ticket: Long, ids: List<String>, offer: Boolean, finish: () -> Unit) {
        submit({ if (isWanted(ticket)) acceptRingingOrders(ids, offer) }) { finish() }
    }

    fun activityStarted(activity: Activity) {
        visibleActivity = activity
        dispatch { if (appVisible()) refresh() }
    }

    fun activityStopped(activity: Activity) {
        if (visibleActivity === activity) {
            visibleActivity = null
            dispatch { activityVisibilityChanged() }
        }
    }

    fun setDebugBaseUrl(url: String): JSONObject {
        val preferences = debugPreferences ?: throw DriverFailure("DEBUG_ONLY")
        if (controller.token() != null) throw DriverFailure("ALREADY_PAIRED")
        val validated = validateBaseUrl(url, debug = true)
        check(preferences.edit().putString("base_url", validated).commit())
        return controller.state()
    }

    fun subscribe(listener: (JSONObject) -> Unit) {
        listeners.add(listener)
    }

    fun unsubscribe(listener: (JSONObject) -> Unit) {
        listeners.remove(listener)
    }

    fun <T> submit(block: DriverController.() -> T, complete: (Result<T>) -> Unit) {
        executor.execute {
            val result = runCatching { controller.block() }
            runCatching { publish() }
            runCatching { schedule() }
            complete(result)
        }
    }

    fun isWanted(ticket: Long) = ticket != 0L && wantedTicket.get() == ticket

    fun hasWantedService() = wantedTicket.get() != 0L

    fun refreshNotificationLanguage() {
        main.post { service?.refreshNotificationLanguage() }
    }

    fun serviceStarted(instance: DriverLocationService, ticket: Long) = dispatch {
        if (isWanted(ticket)) {
            service = instance
            serviceTicket = ticket
            serviceAttached()
        } else {
            main.post { instance.stopIfTicket(ticket) }
        }
    }

    fun serviceStopped(instance: DriverLocationService, ticket: Long) = dispatch {
        if (service === instance && serviceTicket == ticket) {
            service = null
            serviceTicket = 0L
        }
        if (ticket != 0L && wantedTicket.compareAndSet(ticket, 0)) serviceDetached()
    }

    fun foregroundFailed(ticket: Long) = dispatch {
        if (ticket != 0L && wantedTicket.compareAndSet(ticket, 0)) serviceStartFailed()
    }

    fun onFix(ticket: Long, fix: Fix) = dispatch {
        if (isWanted(ticket)) onFix(fix)
    }

    fun onLocationFailure(ticket: Long) = dispatch {
        if (isWanted(ticket)) locationFailed()
    }

    fun onLocationSettingChanged(ticket: Long) = dispatch {
        if (isWanted(ticket)) tick()
    }

    override fun appVisible() = visibleActivity != null

    override fun online(): Boolean {
        val capabilities = connectivity.getNetworkCapabilities(connectivity.activeNetwork)
        return capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }

    override fun locationStatus(): LocationStatus {
        val granted = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) ||
            hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
        return LocationStatus(granted, LocationManagerCompat.isLocationEnabled(locations))
    }

    override fun checkServiceStart() {
        if (visibleActivity == null) throw DriverFailure("APP_NOT_VISIBLE")
        val location = locationStatus()
        if (!location.granted) throw DriverFailure("LOCATION_PERMISSION_DENIED")
        if (!location.enabled) throw DriverFailure("LOCATION_DISABLED")
    }

    override fun startService() {
        checkServiceStart()
        val ticket = nextTicket.incrementAndGet()
        wantedTicket.set(ticket)
        val intent = Intent(context, DriverLocationService::class.java).putExtra(EXTRA_TICKET, ticket)
        try {
            ContextCompat.startForegroundService(context, intent)
        } catch (_: RuntimeException) {
            wantedTicket.compareAndSet(ticket, 0)
            throw DriverFailure("SERVICE_START_FAILED")
        }
    }

    override fun stopService() {
        val ticket = wantedTicket.getAndSet(0)
        val current = service
        service = null
        serviceTicket = 0L
        if (current != null) main.post { current.stopIfTicket(ticket) }
    }

    private fun connectivityChanged(newlyAvailable: Boolean = false) = dispatch {
        onConnectivityChanged(visibleActivity != null, newlyAvailable)
    }

    private fun dispatch(block: DriverController.() -> Unit) = submit(block) {}

    private fun publish() {
        val snapshot = controller.state()
        val ringingCount = snapshot.optInt("ringing_count")
        if (lastRingingCount > 0 && ringingCount == 0) dismissOrderAlertWindow()
        lastRingingCount = ringingCount
        val current = service
        val ticket = serviceTicket
        if (current != null) {
            val state = controller.serviceState()
            main.post { current.render(ticket, state) }
        }
        val serialized = snapshot.toString()
        if (serialized == lastPublished) return
        lastPublished = serialized
        listeners.forEach { listener -> runCatching { listener(snapshot) } }
    }

    private fun schedule() {
        scheduled?.cancel(false)
        val due = controller.nextWake() ?: return
        scheduled = executor.schedule({
            runCatching { controller.tick() }
            runCatching { publish() }
            runCatching { schedule() }
        }, (due - clock.elapsedMs()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
    }

    private fun hasPermission(permission: String) =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    companion object {
        const val EXTRA_TICKET = "driver_service_ticket"
        @Volatile private var instance: DriverRuntime? = null

        fun get(context: Context): DriverRuntime = instance ?: synchronized(this) {
            instance ?: DriverRuntime(context.applicationContext).also { instance = it }
        }
    }
}
