package com.thesmall.driver

import com.thesmall.driver.service.driverLocale
import com.thesmall.driver.service.isDriverLanguage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class DriverLanguageTest {
    @Test fun acceptsOnlyTheSixPickerTags() {
        listOf("el", "en", "de", "fr", "it", "sq").forEach { assertTrue(isDriverLanguage(it)) }
        listOf("", "ja", "el-GR", "EN", "en,fr").forEach { assertFalse(isDriverLanguage(it)) }
    }

    @Test fun prefersTheAppLocaleOverThePhoneLocale() {
        val canadianFrench = Locale.forLanguageTag("fr-CA")
        assertEquals(canadianFrench, driverLocale(canadianFrench, Locale.UK))
    }

    @Test fun followsASupportedPhoneLocaleAndOtherwiseUsesGreek() {
        assertEquals(Locale.GERMANY, driverLocale(null, Locale.GERMANY))
        assertEquals(Locale.UK, driverLocale(Locale.JAPAN, Locale.UK))
        assertEquals("el", driverLocale(null, Locale.JAPAN).language)
    }
}
