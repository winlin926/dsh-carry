package com.winlin926.dshcarry.update

import android.content.Context
import android.content.SharedPreferences

/**
 * Persists lightweight update preferences & in-progress manifest metadata so that:
 * - "Skip this version" suppresses automatic prompts without blocking manual checks.
 * - If the OEM kills the app process when swiped from recents mid-download or after finishing,
 *   cold start immediately knows which version has a resumable .part file or ready verified APK.
 * - Once the installed version reaches or exceeds the cached version, stale APKs are purged.
 */
class AppUpdateStore(private val preferences: SharedPreferences?) {
    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE),
    )

    fun skippedVersionCode(): Int = try {
        preferences?.getInt(KEY_SKIPPED_VERSION_CODE, 0) ?: 0
    } catch (_: Exception) {
        0
    }

    fun setSkippedVersionCode(versionCode: Int) {
        try {
            preferences?.edit()?.putInt(KEY_SKIPPED_VERSION_CODE, versionCode)?.apply()
        } catch (_: Exception) {
            // Best-effort preference write.
        }
    }

    fun clearSkippedVersionCode() {
        try {
            preferences?.edit()?.remove(KEY_SKIPPED_VERSION_CODE)?.apply()
        } catch (_: Exception) {
            // Best-effort.
        }
    }

    fun isSkippedForAutoCheck(versionCode: Int): Boolean =
        shouldSkipAutoPrompt(versionCode = versionCode, skippedVersionCode = skippedVersionCode())

    fun loadCachedManifest(): UpdateManifest? {
        val raw = try {
            preferences?.getString(KEY_CACHED_MANIFEST_JSON, null)
        } catch (_: Exception) {
            null
        } ?: return null
        return try {
            UpdateManifest.parse(raw)
        } catch (_: UpdateManifestException) {
            clearCachedManifest()
            null
        }
    }

    fun saveCachedManifest(manifest: UpdateManifest) {
        try {
            preferences?.edit()?.putString(KEY_CACHED_MANIFEST_JSON, serializeManifest(manifest))?.apply()
        } catch (_: Exception) {
            // Best-effort metadata cache.
        }
    }

    fun clearCachedManifest() {
        try {
            preferences?.edit()?.remove(KEY_CACHED_MANIFEST_JSON)?.apply()
        } catch (_: Exception) {
            // Best-effort.
        }
    }

    companion object {
        const val PREFERENCES_NAME = "dsh_carry_update_state"
        const val KEY_SKIPPED_VERSION_CODE = "skipped_version_code"
        const val KEY_CACHED_MANIFEST_JSON = "cached_manifest_json"

        /** Pure policy helper: auto checks suppress the exact skipped version (or older). */
        fun shouldSkipAutoPrompt(versionCode: Int, skippedVersionCode: Int): Boolean =
            skippedVersionCode > 0 && versionCode <= skippedVersionCode

        /**
         * Pure JSON serializer matching [UpdateManifest.parse] schema v1 without org.json so
         * JVM unit tests can round-trip manifests cleanly.
         */
        fun serializeManifest(manifest: UpdateManifest): String = buildString {
            append('{')
            append("\"schemaVersion\":").append(manifest.schemaVersion).append(',')
            append("\"packageId\":").append(quoteJson(manifest.packageId)).append(',')
            append("\"versionCode\":").append(manifest.versionCode).append(',')
            append("\"versionName\":").append(quoteJson(manifest.versionName)).append(',')
            append("\"minSdk\":").append(manifest.minSdk).append(',')
            append("\"apkUrl\":").append(quoteJson(manifest.apkUrl)).append(',')
            append("\"size\":").append(manifest.size).append(',')
            append("\"sha256\":").append(quoteJson(manifest.sha256)).append(',')
            append("\"signerSha256\":").append(quoteJson(manifest.signerSha256)).append(',')
            append("\"publishedAt\":").append(quoteJson(manifest.publishedAt)).append(',')
            append("\"notes\":{")
            append("\"zh\":").append(quoteJson(manifest.notes.zh)).append(',')
            append("\"en\":").append(quoteJson(manifest.notes.en))
            append("}}")
        }

        private fun quoteJson(value: String): String = buildString(value.length + 2) {
            append('"')
            for (ch in value) {
                when (ch) {
                    '"' -> append("\\\"")
                    '\\' -> append("\\\\")
                    '\b' -> append("\\b")
                    '\u000C' -> append("\\f")
                    '\n' -> append("\\n")
                    '\r' -> append("\\r")
                    '\t' -> append("\\t")
                    else -> if (ch < ' ') {
                        append("\\u")
                        append(ch.code.toString(16).padStart(4, '0'))
                    } else {
                        append(ch)
                    }
                }
            }
            append('"')
        }
    }
}
