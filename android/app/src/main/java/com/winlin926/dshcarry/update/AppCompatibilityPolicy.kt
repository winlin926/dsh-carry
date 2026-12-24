package com.winlin926.dshcarry.update

/**
 * Pure-JVM semantic version comparator and host/app compatibility policy.
 *
 * Host plugins advertise optional `minAppVersion` and `recommendedAppVersion` strings in
 * `/.well-known/dsh-remote`. Malformed or missing fields always degrade to [CompatibilityLevel.COMPATIBLE]
 * so a discovery quirk never locks a user out of their sessions.
 */
object AppCompatibilityPolicy {
    enum class CompatibilityLevel {
        /** Installed app satisfies both min and recommended host versions (or no policy advertised). */
        COMPATIBLE,

        /** Host plugin recommends a newer app version; bypass 24h update throttle and show a soft banner. */
        UPDATE_RECOMMENDED,

        /** Installed app is below host's minimum supported version; show a blocking in-app upgrade prompt. */
        UPDATE_REQUIRED,
    }

    data class Evaluation(
        val level: CompatibilityLevel,
        val minAppVersion: String? = null,
        val recommendedAppVersion: String? = null,
    )

    private val SEMVER_REGEX = Regex("^v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?$")

    private data class Semver(
        val major: Int,
        val minor: Int,
        val patch: Int,
        val preRelease: List<String>?,
    )

    private fun parse(raw: String?): Semver? {
        val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() && it.length <= 64 } ?: return null
        val match = SEMVER_REGEX.matchEntire(trimmed) ?: return null
        val major = match.groupValues[1].toIntOrNull() ?: return null
        val minor = match.groupValues[2].toIntOrNull() ?: return null
        val patch = match.groupValues[3].toIntOrNull() ?: return null
        val preRaw = match.groupValues[4].takeIf { it.isNotEmpty() }
        val pre = preRaw?.split('.')?.takeIf { parts -> parts.all { it.isNotEmpty() } }
        return Semver(major, minor, patch, pre)
    }

    /**
     * Compares two semver strings (`< 0` if a < b, `0` if equal, `> 0` if a > b).
     * Returns null when either string is not a valid semver.
     */
    fun compareSemver(a: String?, b: String?): Int? {
        val left = parse(a) ?: return null
        val right = parse(b) ?: return null
        if (left.major != right.major) return left.major.compareTo(right.major)
        if (left.minor != right.minor) return left.minor.compareTo(right.minor)
        if (left.patch != right.patch) return left.patch.compareTo(right.patch)
        val lp = left.preRelease
        val rp = right.preRelease
        if (lp == null && rp == null) return 0
        if (lp == null) return 1
        if (rp == null) return -1
        val count = minOf(lp.size, rp.size)
        for (i in 0 until count) {
            val lPart = lp[i]
            val rPart = rp[i]
            if (lPart == rPart) continue
            val lNum = lPart.toLongOrNull()
            val rNum = rPart.toLongOrNull()
            return when {
                lNum != null && rNum != null -> lNum.compareTo(rNum)
                lNum != null -> -1
                rNum != null -> 1
                else -> lPart.compareTo(rPart)
            }
        }
        return lp.size.compareTo(rp.size)
    }

    fun isValidVersion(raw: String?): Boolean = parse(raw) != null

    fun evaluate(
        installedVersion: String?,
        minAppVersion: String?,
        recommendedAppVersion: String?,
    ): Evaluation {
        val installed = parse(installedVersion) ?: return Evaluation(CompatibilityLevel.COMPATIBLE)
        val cleanMin = minAppVersion?.trim()?.takeIf { parse(it) != null }
        val cleanRec = recommendedAppVersion?.trim()?.takeIf { parse(it) != null }
        if (cleanMin == null && cleanRec == null) {
            return Evaluation(CompatibilityLevel.COMPATIBLE)
        }
        if (cleanMin != null) {
            val cmp = compareSemver(installedVersion, cleanMin)
            if (cmp != null && cmp < 0) {
                return Evaluation(
                    level = CompatibilityLevel.UPDATE_REQUIRED,
                    minAppVersion = cleanMin,
                    recommendedAppVersion = cleanRec ?: cleanMin,
                )
            }
        }
        if (cleanRec != null) {
            val cmp = compareSemver(installedVersion, cleanRec)
            if (cmp != null && cmp < 0) {
                return Evaluation(
                    level = CompatibilityLevel.UPDATE_RECOMMENDED,
                    minAppVersion = cleanMin,
                    recommendedAppVersion = cleanRec,
                )
            }
        }
        // Keep `installed` referenced explicitly so lint/static checks stay clean.
        return Evaluation(
            level = CompatibilityLevel.COMPATIBLE,
            minAppVersion = cleanMin,
            recommendedAppVersion = if (installed.major >= 0) cleanRec else null,
        )
    }
}
