package com.thesmall.driver.service

import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import com.thesmall.driver.R
import com.thesmall.driver.core.OrderAlert
import java.text.NumberFormat
import java.util.Currency

internal class OrderAlertNotification(
    private val context: Context,
    private val runtime: DriverRuntime,
) {
    private val notifications = context.getSystemService(NotificationManager::class.java)
    private val power = context.getSystemService(PowerManager::class.java)
    private val keyguard = context.getSystemService(KeyguardManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private val alarmAudio = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
    private val vibrator = if (Build.VERSION.SDK_INT >= 31) {
        context.getSystemService(VibratorManager::class.java).defaultVibrator
    } else {
        context.getSystemService(Vibrator::class.java)
    }
    private var player: MediaPlayer? = null
    private var ringing = emptyList<OrderAlert>()
    private var ticket = 0L
    private var generation = 0
    private var acceptAction: PendingIntent? = null
    private lateinit var strings: Context
    private val pulse = object : Runnable {
        override fun run() {
            if (!runtime.isWanted(ticket) || !alertsAllowed()) {
                stop()
                return
            }
            playHorn()
            handler.postDelayed(this, REPEAT_MS)
        }
    }

    fun refreshLanguage(localized: Context) {
        strings = localized
        if (Build.VERSION.SDK_INT >= 26) {
            notifications.createNotificationChannel(
                NotificationChannel(CHANNEL, strings.getString(R.string.driver_alert_channel),
                    NotificationManager.IMPORTANCE_HIGH).apply {
                    // The service plays the alarm stream alongside the notification and owns each pulse.
                    setSound(null, null)
                    enableVibration(false)
                },
            )
        }
        // Keep the live accept action and horn schedule when refreshing notification text.
        if (runtime.isWanted(ticket)) {
            acceptAction?.let { post(ringing, it, fullScreen = false) }
        }
    }

    fun render(serviceTicket: Long, orders: List<OrderAlert>) {
        if (orders.isEmpty() || !alertsAllowed()) {
            stop()
            return
        }
        if (ringing == orders) return
        val starting = ringing.isEmpty()
        val previousIds = ringing.mapTo(hashSetOf()) { it.id to it.offer }
        val newOrder = orders.any { (it.id to it.offer) !in previousIds }
        ticket = serviceTicket
        ringing = orders
        val accept = createAcceptAction(orders)
        post(orders, accept, fullScreen = newOrder && runtime.canUseFullScreenAlert())
        if (newOrder) bringAppToFront()
        if (starting) pulse.run()
    }

    /**
     * On a phone in use Android shows a full-screen alert only as a notification at the top. With
     * «Display over other apps» granted, a new order opens the app itself over whatever the driver
     * has open (founder, 17/12/2026). A locked or dark phone stays with the full-screen alert.
     */
    private fun bringAppToFront() {
        if (runtime.appVisible() || !runtime.canShowOverApps()) return
        if (!power.isInteractive || keyguard.isKeyguardLocked) return
        runCatching {
            context.startActivity(
                Intent(OPEN).setClassName(context, activityAlias(context)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        }
    }

    fun stop() {
        if (ringing.isEmpty()) return
        ringing = emptyList()
        handler.removeCallbacks(pulse)
        player?.release()
        player = null
        vibrator.cancel()
        notifications.cancel(NOTIFICATION_ID)
        acceptAction?.cancel()
        acceptAction = null
    }

    private fun alertsAllowed() = notifications.areNotificationsEnabled() &&
        (Build.VERSION.SDK_INT < 26 ||
            notifications.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)

    @Suppress("DEPRECATION")
    private fun playHorn() {
        player?.release()
        player = null
        runCatching {
            player = MediaPlayer.create(context, R.raw.horn, alarmAudio, AudioManager.AUDIO_SESSION_ID_GENERATE)
            player?.let {
                it.start()
                runtime.orderAlertSounded(ticket)
            }
        }
        runCatching {
            when {
                Build.VERSION.SDK_INT >= 33 ->
                    vibrator.vibrate(VibrationEffect.createOneShot(BUZZ_MS, VibrationEffect.DEFAULT_AMPLITUDE),
                        VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
                Build.VERSION.SDK_INT >= 26 ->
                    vibrator.vibrate(VibrationEffect.createOneShot(BUZZ_MS, VibrationEffect.DEFAULT_AMPLITUDE), alarmAudio)
                else -> vibrator.vibrate(BUZZ_MS, alarmAudio)
            }
        }
    }

    private fun post(orders: List<OrderAlert>, accept: PendingIntent, fullScreen: Boolean) {
        val first = orders.first()
        val title = if (first.offer) {
            strings.resources.getQuantityString(R.plurals.driver_offer_title, orders.size, orders.size)
        } else if (orders.size == 1) {
            strings.getString(R.string.driver_alert_one, first.number ?: "—")
        } else {
            strings.resources.getQuantityString(R.plurals.driver_alert_many, orders.size, orders.size)
        }
        val lines = orders.map { order ->
            val address = order.address.ifBlank { strings.getString(R.string.driver_alert_no_address) }
            if (order.offer) {
                listOfNotNull(order.number?.let { "#$it" }, address,
                    order.floor?.let { strings.getString(R.string.driver_offer_floor, it) }).joinToString(" · ")
            } else {
                val details = strings.getString(R.string.driver_alert_details, address, payment(order))
                if (orders.size > 1 && order.number != null) "#${order.number} · $details" else details
            }
        }
        val open = activityIntent(OPEN, 1)
        // Not a subtext: beside the title it cuts the title short on a phone.
        val ready = if (first.offer) {
            strings.resources.getQuantityString(R.plurals.driver_offer_ready, orders.size)
        } else null
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_order_alert)
            .setContentTitle(title)
            .setContentText(lines.first())
            .setStyle(NotificationCompat.BigTextStyle().bigText((lines + listOfNotNull(ready)).joinToString("\n")))
            .setContentIntent(open)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, strings.getString(R.string.driver_alert_accept), accept)
            .addAction(0, strings.getString(R.string.driver_alert_open), open)
        if (fullScreen) notification.setFullScreenIntent(activityIntent(FULL_SCREEN, 2), true)
        try {
            notifications.notify(NOTIFICATION_ID, notification.build())
        } catch (_: SecurityException) {
            // The notification permission can change between the check and the post.
        }
    }

    private fun createAcceptAction(orders: List<OrderAlert>): PendingIntent {
        acceptAction?.cancel()
        return PendingIntent.getBroadcast(context, ++generation,
            Intent(context, OrderAcceptReceiver::class.java)
                .putExtra(DriverRuntime.EXTRA_TICKET, ticket)
                .putExtra(EXTRA_OFFER, orders.first().offer)
                .putStringArrayListExtra(EXTRA_ORDERS, ArrayList(orders.map { it.id })),
            PendingIntent.FLAG_IMMUTABLE,
        ).also { acceptAction = it }
    }

    private fun activityIntent(action: String, request: Int): PendingIntent =
        PendingIntent.getActivity(context, request,
            Intent(action).setClassName(context, activityAlias(context))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE,
        )

    private fun payment(order: OrderAlert): String {
        val locale = strings.resources.configuration.locales[0]
        val currency = order.currency?.let { runCatching { Currency.getInstance(it) }.getOrNull() }
        val amounts = if (currency == null) {
            NumberFormat.getNumberInstance(locale).apply {
                minimumFractionDigits = 2
                maximumFractionDigits = 2
            }
        } else {
            NumberFormat.getCurrencyInstance(locale).apply { this.currency = currency }
        }
        return when (order.paymentState) {
            "cash" -> strings.getString(R.string.driver_alert_cash, amounts.format(order.cashAmount))
            "card" -> strings.getString(R.string.driver_alert_card, amounts.format(order.cardAmount))
            "cash_and_card" -> listOf(
                strings.getString(R.string.driver_alert_cash, amounts.format(order.cashAmount)),
                strings.getString(R.string.driver_alert_card, amounts.format(order.cardAmount)),
            ).joinToString(" · ")
            "paid_online" -> strings.getString(R.string.driver_alert_paid)
            else -> strings.getString(R.string.driver_alert_unknown_payment)
        }
    }

    companion object {
        const val CHANNEL = "driver_order_alerts"
        const val OPEN = "com.thesmall.driver.OPEN_ORDER_ALERT"
        const val FULL_SCREEN = "com.thesmall.driver.FULL_SCREEN_ORDER_ALERT"
        const val EXTRA_ORDERS = "driver_alert_order_ids"
        const val EXTRA_OFFER = "driver_alert_offer"
        private const val NOTIFICATION_ID = 8651
        private const val REPEAT_MS = 5_000L
        private const val BUZZ_MS = 220L

        fun activityAlias(context: Context) = "${context.packageName}.OrderAlert"
    }
}

class OrderAcceptReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val ids = intent.getStringArrayListExtra(OrderAlertNotification.EXTRA_ORDERS) ?: return
        val ticket = intent.getLongExtra(DriverRuntime.EXTRA_TICKET, 0L)
        val offer = intent.getBooleanExtra(OrderAlertNotification.EXTRA_OFFER, false)
        val pending = goAsync()
        DriverRuntime.get(context).acceptFromNotification(ticket, ids, offer, pending::finish)
    }
}
