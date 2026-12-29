package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.net.HostUrlPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ManualDeviceEntryTest {
    @Test
    fun pairingLinksGoThroughTheSameParserAsTheScanner() {
        val links = mutableListOf<HostUrlPolicy.PairingUrl>()
        for (fragment in listOf("pair=example", "v=1&ticket=example&key=example")) {
            val input = "https://example.test/pair#$fragment"
            assertNull(submitManualInput(" $input ", { links += it }, { error("Unexpected direct connection") }))
            assertEquals(HostUrlPolicy.parsePairingUrl(input), links.single())
            links.clear()
        }
    }

    @Test
    fun malformedPairingLinksNeverFallThroughToOpeningTheHost() {
        for (input in listOf("/pair", "https://example.test/pair#pair=", "https://example.test/pair#v=1&ticket=incomplete")) {
            val error = submitManualInput(input, { error("Unexpected pairing") }, { error("Unexpected connection") })
            assertEquals(R.string.hostlist_error_invalid_pairing, error)
        }
    }

    @Test
    fun manualAddressesKeepTheExistingSchemeRules() {
        val origins = mutableListOf<String>()
        for (input in listOf(" 192.168.1.2:8080 ", "192.168.1.2:443", "example.test")) {
            assertNull(submitManualInput(input, { error("Unexpected pairing") }, { origins += it }))
        }
        assertEquals(listOf("http://192.168.1.2:8080", "https://192.168.1.2", "https://example.test"), origins)
    }
}
