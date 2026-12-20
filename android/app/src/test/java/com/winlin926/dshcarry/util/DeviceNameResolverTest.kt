package com.winlin926.dshcarry.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceNameResolverTest {
    private fun noProps(): (String) -> String? = { null }

    @Test
    fun customNameWinsAndSkipsPropertyLookup() {
        var lookups = 0
        val resolved = DeviceNameResolver.resolve(
            settingsName = "yuansheng",
            systemProperty = { lookups++; "HONOR 70 Pro" },
            manufacturer = "Xiaomi",
            model = "2211133C",
        )
        assertEquals("yuansheng", resolved)
        assertEquals(0, lookups)
    }

    @Test
    fun blankShortGenericAndModelDuplicateCustomNamesAreSkipped() {
        val rejected = listOf(null, "", "   ", "A", " android ", "Android", "localhost", "UNKNOWN", "unknown device", "pixel 7")
        for (candidate in rejected) {
            val resolved = DeviceNameResolver.resolve(
                settingsName = candidate,
                systemProperty = { key -> if (key == "ro.config.marketing_name") "HONOR 70 Pro" else null },
                manufacturer = "Google",
                model = "Pixel 7",
            )
            assertEquals("candidate=$candidate", "HONOR 70 Pro", resolved)
        }
    }

    @Test
    fun marketingPropertiesUseVendorPriorityOrder() {
        val requested = ArrayList<String>()
        val resolved = DeviceNameResolver.resolve(
            settingsName = null,
            systemProperty = { key -> requested += key; null },
            manufacturer = "Xiaomi",
            model = "2211133C",
        )
        assertEquals(
            listOf(
                "ro.config.marketing_name",
                "ro.product.marketname",
                "ro.vendor.oplus.market.name",
                "ro.oppo.market.name",
                "ro.vivo.market.name",
            ),
            requested,
        )
        assertEquals("Xiaomi 2211133C", resolved)

        val allValid = mapOf(
            "ro.config.marketing_name" to "HONOR 70 Pro",
            "ro.product.marketname" to "Xiaomi 13",
            "ro.vendor.oplus.market.name" to "OPPO Find X6",
            "ro.oppo.market.name" to "OnePlus 11",
            "ro.vivo.market.name" to "vivo X90",
        )
        assertEquals("HONOR 70 Pro", DeviceNameResolver.resolve(null, { allValid[it] }, "Xiaomi", "2211133C"))

        val xiaomiValues = mapOf(
            "ro.config.marketing_name" to "",
            "ro.product.marketname" to "Xiaomi 13",
            "ro.vendor.oplus.market.name" to "OPPO Find X6",
        )
        assertEquals(
            "Xiaomi 13",
            DeviceNameResolver.resolve(null, { xiaomiValues[it] }, "Xiaomi", "2211133C"),
        )
        val oppoValues = mapOf(
            "ro.vendor.oplus.market.name" to "OPPO Find X6",
            "ro.oppo.market.name" to "OnePlus 11",
        )
        assertEquals(
            "OPPO Find X6",
            DeviceNameResolver.resolve(null, { oppoValues[it] }, "Xiaomi", "2211133C"),
        )
        val vivoValues = mapOf(
            "ro.vivo.market.name" to "vivo X90",
        )
        assertEquals(
            "vivo X90",
            DeviceNameResolver.resolve(null, { vivoValues[it] }, "vivo", "V2241A"),
        )
    }

    @Test
    fun propertyLookupFailuresAreSilentAndFallThrough() {
        val resolved = DeviceNameResolver.resolve(
            settingsName = null,
            systemProperty = { key ->
                when (key) {
                    "ro.config.marketing_name", "ro.product.marketname" -> throw IllegalStateException("hidden api")
                    "ro.vendor.oplus.market.name" -> "OnePlus 11"
                    else -> null
                }
            },
            manufacturer = "OnePlus",
            model = "PHB110",
        )
        assertEquals("OnePlus 11", resolved)

        val fallback = DeviceNameResolver.resolve(
            settingsName = null,
            systemProperty = { throw SecurityException("denied") },
            manufacturer = "Xiaomi",
            model = "2211133C",
        )
        assertEquals("Xiaomi 2211133C", fallback)
    }

    @Test
    fun invalidMarketingNamesAreSkipped() {
        val values = mapOf(
            "ro.config.marketing_name" to "  \n ",
            "ro.product.marketname" to "Android",
            "ro.vendor.oplus.market.name" to "unknown",
            "ro.oppo.market.name" to "X",
            "ro.vivo.market.name" to "vivo X90 Pro",
        )
        val resolved = DeviceNameResolver.resolve(null, { values[it] }, "vivo", "V2241A")
        assertEquals("vivo X90 Pro", resolved)
    }

    @Test
    fun manufacturerAndModelAreCombinedDeduplicatedAndCased() {
        fun build(manufacturer: String?, model: String?) =
            DeviceNameResolver.resolve(null, noProps(), manufacturer, model)

        assertEquals("Xiaomi 2211133C", build("Xiaomi", "2211133C"))
        assertEquals("Xiaomi 13", build("XIAOMI", "XIAOMI 13"))
        assertEquals("HONOR 70 Pro", build("HONOR", "HONOR 70 Pro"))
        assertEquals("HONOR 70 Pro", build("honor", "honor 70 Pro"))
        assertEquals("vivo V2241A", build("vivo", "V2241A"))
        assertEquals("OnePlus 11", build("ONEPLUS", "OnePlus 11"))
        assertEquals("OPPO Find X6", build("oppo", "Find X6"))
        assertEquals("Samsung SM-G9910", build("SAMSUNG", "SM-G9910"))
        assertEquals("Acme X100", build("ACME", "X100"))
        assertEquals("Xiaomi", build("Xiaomi", ""))
        assertEquals("Pixel 7", build("", "Pixel 7"))
        assertEquals("Xiaomi 13", build("Xiaomi", "xiaomi 13"))
    }

    @Test
    fun unsafeAndControlCharactersAreCleaned() {
        val resolved = DeviceNameResolver.resolve(
            settingsName = "My\nPhone\u0000<script>\"x\"/y\\z",
            systemProperty = noProps(),
            manufacturer = null,
            model = null,
        )
        assertEquals("My Phone script x y z", resolved)
        for (bad in listOf('<', '>', '"', '/', '\\', '\n', '\u0000')) {
            assertFalse("unexpected $bad in $resolved", resolved.contains(bad))
        }
    }

    @Test
    fun marketingNameIsAlsoCleanedAndLimited() {
        val longName = "  Xiaomi\t13   Pro " + "x".repeat(80)
        val resolved = DeviceNameResolver.resolve(
            settingsName = null,
            systemProperty = { if (it == "ro.product.marketname") longName else null },
            manufacturer = null,
            model = null,
        )
        assertTrue(resolved.startsWith("Xiaomi 13 Pro xxx"))
        assertEquals(DeviceNameResolver.MAX_NAME_LENGTH, resolved.length)
    }

    @Test
    fun longCustomNamesAreTruncatedTo48Characters() {
        val resolved = DeviceNameResolver.resolve("a".repeat(60), noProps(), null, null)
        assertEquals(48, resolved.length)
        assertEquals("a".repeat(48), resolved)
    }

    @Test
    fun unicodeCustomNamesArePreserved() {
        assertEquals("小明的手机", DeviceNameResolver.resolve("小明的手机", noProps(), "Xiaomi", "2211133C"))
        assertEquals("小明的手机", DeviceNameResolver.resolve("  小明的手机  ", noProps(), null, null))
    }

    @Test
    fun fallbackWhenNothingUsable() {
        assertEquals("Android App", DeviceNameResolver.resolve(null, noProps(), null, null))
        assertEquals("Android App", DeviceNameResolver.resolve(null, noProps(), "", ""))
        assertEquals("Android App", DeviceNameResolver.resolve("!!!???", { "Android" }, "", ""))
        assertEquals("Android App", DeviceNameResolver.resolve("<>&\"", noProps(), null, null))
        assertEquals("Android App", DeviceNameResolver.resolve(null, noProps(), "Android", ""))
        assertEquals("Android App", DeviceNameResolver.resolve(null, noProps(), "unknown", "unknown"))
    }
}
