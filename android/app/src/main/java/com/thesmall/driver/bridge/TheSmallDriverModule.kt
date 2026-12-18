package com.thesmall.driver.bridge

import android.os.Build
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.thesmall.driver.BuildConfig
import com.thesmall.driver.core.DriverController
import com.thesmall.driver.core.DriverFailure
import com.thesmall.driver.core.EventKind
import com.thesmall.driver.core.PairingCode
import com.thesmall.driver.service.AndroidDriverStorage
import com.thesmall.driver.service.DriverRuntime
import com.thesmall.driver.service.driverLocale
import com.thesmall.driver.service.isDriverLanguage
import org.json.JSONArray
import org.json.JSONObject

internal class TheSmallDriverModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val runtime by lazy { DriverRuntime.get(context) }
    private val storage by lazy { AndroidDriverStorage(context) }
    private var listenerCount = 0
    private val stateChanged: (JSONObject) -> Unit = { state ->
        if (context.hasActiveReactInstance()) {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("driverStateChanged", state.toWritableMap())
        }
    }

    override fun getName() = "TheSmallDriver"

    override fun getConstants(): Map<String, Any> =
        mapOf("initialLanguage" to driverLocale(context).language)

    @ReactMethod
    fun getLanguagePreference(promise: Promise) {
        runCatching { driverLocale(context).language }.fold(
            onSuccess = { promise.resolve(it) },
            onFailure = { promise.reject("LANGUAGE_READ_FAILED", it) },
        )
    }

    @ReactMethod
    fun setLanguagePreference(tag: String, promise: Promise) {
        if (!isDriverLanguage(tag)) {
            promise.reject("INVALID_LANGUAGE", "INVALID_LANGUAGE")
            return
        }
        UiThreadUtil.runOnUiThread {
            runCatching {
                if (Build.VERSION.SDK_INT < 33) storage.setLanguagePreference(tag)
                AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(tag))
                runtime.refreshNotificationLanguage()
            }.fold(
                onSuccess = { promise.resolve(null) },
                onFailure = { promise.reject("LANGUAGE_WRITE_FAILED", it) },
            )
        }
    }

    @ReactMethod
    fun getThemePreference(promise: Promise) {
        runCatching { storage.getThemePreference() }.fold(
            onSuccess = { promise.resolve(it) },
            onFailure = { promise.reject("THEME_READ_FAILED", it) },
        )
    }

    @ReactMethod
    fun setThemePreference(value: String, promise: Promise) {
        runCatching { storage.setThemePreference(value) }.fold(
            onSuccess = { promise.resolve(null) },
            onFailure = { promise.reject("THEME_WRITE_FAILED", it) },
        )
    }

    @ReactMethod fun getState(promise: Promise) = call(promise) { state() }
    @ReactMethod fun refresh(promise: Promise) = call(promise) { refresh() }
    @ReactMethod fun getOrders(promise: Promise) = call(promise) { getOrders() }
    @ReactMethod fun refreshOrders(promise: Promise) = call(promise) { refreshOrders() }
    @ReactMethod
    fun markAccepted(orderIds: ReadableArray, promise: Promise) = call(promise) {
        markAccepted((0 until orderIds.size()).mapNotNull(orderIds::getString))
    }

    @ReactMethod fun acceptOffers(ids: ReadableArray, promise: Promise) =
        offerAction(EventKind.OFFER_ACCEPTED, ids, promise)

    @ReactMethod fun declineOffers(ids: ReadableArray, promise: Promise) =
        offerAction(EventKind.OFFER_DECLINED, ids, promise)

    @ReactMethod fun pickUpOffers(ids: ReadableArray, promise: Promise) =
        offerAction(EventKind.ORDER_PICKED_UP, ids, promise)

    @ReactMethod fun dismissDispatchNotice(id: String, promise: Promise) =
        call(promise) { dismissDispatchNotice(id) }

    private fun offerAction(kind: EventKind, ids: ReadableArray, promise: Promise) = call(promise) {
        markOffers(kind, (0 until ids.size()).mapNotNull(ids::getString))
    }

    @ReactMethod
    fun dismissTakenBack(orderId: String, promise: Promise) = call(promise) { dismissTakenBack(orderId) }

    @ReactMethod
    fun claimFullScreenPrompt(promise: Promise) {
        runCatching { runtime.claimFullScreenPrompt() }.fold(
            onSuccess = { promise.resolve(it) },
            onFailure = { promise.reject("FULL_SCREEN_PROMPT_FAILED", it) },
        )
    }

    @ReactMethod
    fun openFullScreenSettings(promise: Promise) {
        runCatching { runtime.openFullScreenSettings() }.fold(
            onSuccess = { promise.resolve(null) },
            onFailure = { promise.reject("FULL_SCREEN_SETTINGS_FAILED", it) },
        )
    }

    @ReactMethod
    fun claimOverAppsPrompt(promise: Promise) {
        runCatching { runtime.claimOverAppsPrompt() }.fold(
            onSuccess = { promise.resolve(it) },
            onFailure = { promise.reject("OVER_APPS_PROMPT_FAILED", it) },
        )
    }

    @ReactMethod
    fun openOverAppsSettings(promise: Promise) {
        runCatching { runtime.openOverAppsSettings() }.fold(
            onSuccess = { promise.resolve(null) },
            onFailure = { promise.reject("OVER_APPS_SETTINGS_FAILED", it) },
        )
    }

    @ReactMethod
    fun dismissOrderAlertWindow() = runtime.dismissOrderAlertWindow()

    @ReactMethod fun markDelivered(orderId: String, promise: Promise) = call(promise) { markDelivered(orderId) }
    @ReactMethod fun markReturned(orderId: String, reason: String, promise: Promise) =
        call(promise) { markReturned(orderId, reason) }

    @ReactMethod
    fun pair(code: String, pin: String, promise: Promise) = call(promise) {
        pair(code, pin, "${Build.MANUFACTURER} ${Build.MODEL}".trim(), BuildConfig.VERSION_NAME)
    }

    @ReactMethod
    fun scanPairingCode(promise: Promise) {
        val activity = context.currentActivity
        if (activity == null) {
            promise.reject("APP_NOT_VISIBLE", "APP_NOT_VISIBLE")
            return
        }
        activity.runOnUiThread {
            try {
                val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
                GmsBarcodeScanning.getClient(activity, options).startScan()
                    .addOnSuccessListener { barcode ->
                        val code = PairingCode.parse(barcode.rawValue)
                        if (code == null) promise.reject("INVALID_PAIRING_CODE", "INVALID_PAIRING_CODE")
                        else promise.resolve(code)
                    }
                    .addOnCanceledListener { promise.reject("SCAN_CANCELLED", "SCAN_CANCELLED") }
                    .addOnFailureListener { promise.reject("SCAN_FAILED", "SCAN_FAILED") }
            } catch (_: RuntimeException) {
                promise.reject("SCAN_FAILED", "SCAN_FAILED")
            }
        }
    }

    @ReactMethod
    fun consumePendingPairingCode(promise: Promise) {
        promise.resolve(runtime.consumePairingCode())
    }

    @ReactMethod fun goOnDuty(promise: Promise) = call(promise) { goOnDuty() }
    @ReactMethod fun goOffDuty(promise: Promise) = call(promise) { goOffDuty() }
    @ReactMethod fun startBreak(promise: Promise) = call(promise) { startBreak() }
    @ReactMethod fun endBreak(promise: Promise) = call(promise) { endBreak() }
    @ReactMethod fun manualReturn(promise: Promise) = call(promise) { manualReturn() }
    @ReactMethod fun unpair(promise: Promise) = call(promise) { unpair() }
    @ReactMethod fun setDebugBaseUrl(url: String, promise: Promise) = call(promise) { runtime.setDebugBaseUrl(url) }
    @ReactMethod fun getDiagnostics(promise: Promise) = call(promise) { diagnostics() }

    @ReactMethod
    fun addListener(eventName: String) {
        if (eventName != "driverStateChanged") return
        if (listenerCount++ == 0) runtime.subscribe(stateChanged)
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        listenerCount = (listenerCount - count.coerceAtLeast(0)).coerceAtLeast(0)
        if (listenerCount == 0) runtime.unsubscribe(stateChanged)
    }

    override fun invalidate() {
        if (listenerCount != 0) runtime.unsubscribe(stateChanged)
        listenerCount = 0
        super.invalidate()
    }

    private fun call(promise: Promise, action: DriverController.() -> JSONObject) {
        runtime.submit(action) { result ->
            result.fold(
                onSuccess = { promise.resolve(it.toWritableMap()) },
                onFailure = {
                    val code = (it as? DriverFailure)?.code ?: "LOCAL_ERROR"
                    promise.reject(code, code)
                },
            )
        }
    }

    companion object {
        fun emitLanguageChanged(context: ReactContext) {
            if (context.hasActiveReactInstance()) {
                context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("driverLanguageChanged", driverLocale(context).language)
            }
        }
    }
}

internal class TheSmallDriverPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(TheSmallDriverModule(context))

    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

private fun JSONObject.toWritableMap(): WritableMap = Arguments.createMap().apply {
    for (key in keys()) {
        when (val value = opt(key)) {
            is JSONObject -> putMap(key, value.toWritableMap())
            is JSONArray -> putArray(key, value.toWritableArray())
            is String -> putString(key, value)
            is Boolean -> putBoolean(key, value)
            is Int -> putInt(key, value)
            is Number -> putDouble(key, value.toDouble())
            else -> putNull(key)
        }
    }
}

private fun JSONArray.toWritableArray(): WritableArray = Arguments.createArray().apply {
    for (index in 0 until length()) {
        when (val value = opt(index)) {
            is JSONObject -> pushMap(value.toWritableMap())
            is JSONArray -> pushArray(value.toWritableArray())
            is String -> pushString(value)
            is Boolean -> pushBoolean(value)
            is Int -> pushInt(value)
            is Number -> pushDouble(value.toDouble())
            else -> pushNull()
        }
    }
}
