package com.thesmall.driver.service

import android.content.Context
import android.content.res.Configuration
import android.os.Build
import androidx.core.app.LocaleManagerCompat
import java.util.Locale

private val supportedLanguages = setOf("el", "en", "de", "fr", "it", "sq")

internal fun isDriverLanguage(tag: String): Boolean = tag in supportedLanguages

internal fun driverLocale(preference: Locale?, phone: Locale): Locale =
    preference?.takeIf { isDriverLanguage(it.language) }
        ?: phone.takeIf { isDriverLanguage(it.language) }
        ?: Locale.forLanguageTag("el")

internal fun driverLocale(context: Context): Locale {
    val preference = if (Build.VERSION.SDK_INT >= 33) {
        LocaleManagerCompat.getApplicationLocales(context)[0]
    } else {
        AndroidDriverStorage(context).getLanguagePreference()?.let(Locale::forLanguageTag)
    }
    val phone = LocaleManagerCompat.getSystemLocales(context)[0] ?: Locale.getDefault()
    return driverLocale(preference, phone)
}

internal fun localizedDriverContext(context: Context, locale: Locale): Context =
    context.createConfigurationContext(Configuration().apply { setLocale(locale) })
