package com.thesmall.driver

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.os.LocaleListCompat
import androidx.core.view.WindowCompat
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.thesmall.driver.bridge.TheSmallDriverModule
import com.thesmall.driver.service.AndroidDriverStorage
import com.thesmall.driver.service.DriverRuntime
import com.thesmall.driver.service.OrderAlertNotification

class MainActivity : ReactActivity() {
    private val driver by lazy { DriverRuntime.get(this) }

    override fun getMainComponentName(): String = "TheSmallDriver"

    override fun createReactActivityDelegate(): ReactActivityDelegate =
        DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

    override fun attachBaseContext(newBase: Context) {
        if (Build.VERSION.SDK_INT < 33) {
            AndroidDriverStorage(newBase).getLanguagePreference()?.let { tag ->
                AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(tag))
            }
        }
        super.attachBaseContext(newBase)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyWindowTheme()
        (application as MainApplication).reactHost.currentReactContext?.let {
            TheSmallDriverModule.emitLanguageChanged(it)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        capturePairingLink(intent)
        super.onCreate(savedInstanceState)
        captureOrderAlert(intent)
    }

    override fun onNewIntent(intent: Intent) {
        capturePairingLink(intent)
        super.onNewIntent(intent)
        setIntent(intent)
        captureOrderAlert(intent)
    }

    override fun onStart() {
        super.onStart()
        driver.activityStarted(this)
    }

    override fun onStop() {
        setOrderAlertWindow(false)
        driver.activityStopped(this)
        super.onStop()
    }

    @Suppress("DEPRECATION")
    internal fun setOrderAlertWindow(show: Boolean) {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(show)
            setTurnScreenOn(show)
        } else {
            val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            if (show) window.addFlags(flags) else window.clearFlags(flags)
        }
    }

    /**
     * The theme styles the window only when it opens, but the driver can switch theme while it is
     * open. The status bar is App.tsx's.
     */
    @Suppress("DEPRECATION")
    private fun applyWindowTheme() {
        window.setBackgroundDrawableResource(R.color.driver_window_background)
        window.navigationBarColor = ContextCompat.getColor(this, R.color.driver_navigation_bar)
        WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightNavigationBars =
            resources.getBoolean(R.bool.driver_light_system_bars)
    }

    private fun captureOrderAlert(intent: Intent?) {
        // Only the private alias is used for notification launches over the lock screen.
        if (intent?.component?.className != OrderAlertNotification.activityAlias(this)) return
        val action = intent.action
        if (action == OrderAlertNotification.OPEN || action == OrderAlertNotification.FULL_SCREEN) {
            intent.action = null
            if (action == OrderAlertNotification.FULL_SCREEN && driver.canDisplayOrderAlert()) {
                setOrderAlertWindow(true)
            }
            driver.requestOrderAlert()
        }
    }

    private fun capturePairingLink(intent: Intent?) {
        val link = intent?.dataString ?: return
        driver.capturePairingCode(link)
        // Single native delivery path, including when React is not ready yet.
        intent.data = null
    }
}
