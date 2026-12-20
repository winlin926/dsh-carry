package com.winlin926.dshcarry.util

import android.content.Context
import android.os.Build
import android.provider.Settings
import java.util.Locale

/**
 * Resolves a readable phone name for pairing/device labels without extra permissions.
 *
 * Priority:
 *  1. User-customized [Settings.Global.DEVICE_NAME] (skipped when blank, too short, generic, or equal to the model).
 *  2. Vendor marketing-name system properties, read through guarded reflection.
 *  3. Manufacturer + model, de-duplicated and with normalized manufacturer casing.
 *  4. [FALLBACK_NAME] when nothing usable remains.
 *
 * Every candidate is stripped of control/invisible/unsafe characters and capped at [MAX_NAME_LENGTH] code points.
 */
object DeviceNameResolver {
    const val FALLBACK_NAME = "Android App"
    const val MAX_NAME_LENGTH = 48

    internal val MARKETING_NAME_PROPERTIES = listOf(
        "ro.config.marketing_name",
        "ro.product.marketname",
        "ro.vendor.oplus.market.name",
        "ro.oppo.market.name",
        "ro.vivo.market.name",
    )

    private const val MIN_NAME_LENGTH = 2

    private val GENERIC_NAMES = setOf(
        "android",
        "localhost",
        "unknown",
        "unknown device",
        "device",
        "phone",
        "tablet",
        "mobile",
        "my phone",
        "my device",
        "android device",
        "android phone",
        "emulator",
        "generic",
        "dsh carry",
        "dshcarry",
    )

    /** Canonical brand casing; unknown all-lower/all-upper words fall back to title case. */
    private val BRAND_CASING = mapOf(
        "xiaomi" to "Xiaomi",
        "redmi" to "Redmi",
        "honor" to "HONOR",
        "huawei" to "HUAWEI",
        "oppo" to "OPPO",
        "vivo" to "vivo",
        "oneplus" to "OnePlus",
        "realme" to "realme",
        "iqoo" to "iQOO",
        "samsung" to "Samsung",
        "google" to "Google",
        "sony" to "Sony",
        "motorola" to "motorola",
        "meizu" to "Meizu",
        "lenovo" to "Lenovo",
        "zte" to "ZTE",
        "nubia" to "Nubia",
        "nothing" to "Nothing",
        "tecno" to "TECNO",
        "infinix" to "Infinix",
        "itel" to "itel",
        "asus" to "ASUS",
        "black shark" to "Black Shark",
        "smartisan" to "Smartisan",
        "coolpad" to "Coolpad",
        "gionee" to "Gionee",
        "htc" to "HTC",
        "lg" to "LG",
        "nokia" to "Nokia",
        "tcl" to "TCL",
        "leeco" to "LeEco",
    )

    /** Android entry point; every Android dependency is read defensively so failures degrade silently. */
    fun resolve(context: Context): String {
        val settingsName = try {
            Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
        } catch (_: Throwable) {
            null
        }
        return resolve(
            settingsName = settingsName,
            systemProperty = ::readSystemProperty,
            manufacturer = Build.MANUFACTURER,
            model = Build.MODEL,
        )
    }

    /** Pure resolution pipeline, injectable so the priority and cleaning rules run on the JVM. */
    fun resolve(
        settingsName: String?,
        systemProperty: (String) -> String?,
        manufacturer: String?,
        model: String?,
    ): String {
        val cleanModel = cleanDisplay(model)
        val custom = cleanDisplay(settingsName)
        if (isUsableName(custom, cleanModel)) return truncate(custom)

        for (key in MARKETING_NAME_PROPERTIES) {
            val value = try {
                systemProperty(key)
            } catch (_: Throwable) {
                null
            }
            val cleaned = cleanDisplay(value)
            if (isUsableName(cleaned, null)) return truncate(cleaned)
        }

        val combined = combineManufacturerAndModel(manufacturer, cleanModel)
        val cleaned = cleanDisplay(combined)
        if (cleaned.isEmpty() || cleaned.lowercase(Locale.ROOT) in GENERIC_NAMES) return FALLBACK_NAME
        return truncate(cleaned)
    }

    private fun readSystemProperty(key: String): String? = try {
        val clazz = Class.forName("android.os.SystemProperties")
        val get = clazz.getMethod("get", String::class.java, String::class.java)
        get.invoke(null, key, "") as? String
    } catch (_: Throwable) {
        null
    }

    private fun isUsableName(cleaned: String, modelToDedupe: String?): Boolean {
        if (cleaned.isEmpty()) return false
        if (cleaned.codePointCount(0, cleaned.length) < MIN_NAME_LENGTH) return false
        if (cleaned.lowercase(Locale.ROOT) in GENERIC_NAMES) return false
        if (!modelToDedupe.isNullOrEmpty() && cleaned.equals(modelToDedupe, ignoreCase = true)) return false
        return true
    }

    private fun combineManufacturerAndModel(manufacturer: String?, model: String?): String {
        val brand = formatManufacturer(manufacturer)
        val cleanModel = cleanDisplay(model)
        if (brand.isEmpty()) return cleanModel
        if (cleanModel.isEmpty()) return brand
        if (cleanModel.startsWith(brand, ignoreCase = true)) {
            // Keep the model's own casing after replacing the duplicated brand prefix.
            return brand + cleanModel.substring(brand.length)
        }
        return "$brand $cleanModel"
    }

    private fun formatManufacturer(raw: String?): String {
        val cleaned = cleanDisplay(raw)
        if (cleaned.isEmpty()) return ""
        BRAND_CASING[cleaned.lowercase(Locale.ROOT)]?.let { return it }
        return cleaned.split(' ').filter { it.isNotEmpty() }.joinToString(" ") { word ->
            val lettersOnly = word.all { it.isLetter() }
            if (lettersOnly && word.length > 1 && (word.all { it.isUpperCase() } || word.all { it.isLowerCase() })) {
                word.lowercase(Locale.ROOT).replaceFirstChar { it.titlecase(Locale.ROOT) }
            } else {
                word
            }
        }
    }

    private fun cleanDisplay(raw: String?): String {
        if (raw.isNullOrEmpty()) return ""
        val out = StringBuilder(raw.length)
        var pendingSpace = false
        var index = 0
        while (index < raw.length) {
            val cp = raw.codePointAt(index)
            index += Character.charCount(cp)
            val type = Character.getType(cp)
            when {
                Character.isWhitespace(cp) || Character.isSpaceChar(cp) -> {
                    if (out.isNotEmpty()) pendingSpace = true
                }
                Character.isISOControl(cp) || type == Character.CONTROL.toInt() ||
                    type == Character.FORMAT.toInt() || type == Character.SURROGATE.toInt() ||
                    type == Character.UNASSIGNED.toInt() -> {
                    // Drop control/invisible characters without leaving a gap.
                }
                !isAllowedCodePoint(cp) -> {
                    if (out.isNotEmpty()) pendingSpace = true
                }
                else -> {
                    if (pendingSpace && out.isNotEmpty()) out.append(' ')
                    pendingSpace = false
                    out.appendCodePoint(cp)
                }
            }
        }
        return out.toString().trim()
    }

    private fun isAllowedCodePoint(cp: Int): Boolean =
        Character.isLetterOrDigit(cp) ||
            cp == '-'.code || cp == '_'.code || cp == '.'.code || cp == '+'.code ||
            cp == '#'.code || cp == '('.code || cp == ')'.code || cp == '&'.code

    private fun truncate(value: String): String {
        if (value.codePointCount(0, value.length) <= MAX_NAME_LENGTH) return value
        val end = value.offsetByCodePoints(0, MAX_NAME_LENGTH)
        return value.substring(0, end).trimEnd()
    }
}
