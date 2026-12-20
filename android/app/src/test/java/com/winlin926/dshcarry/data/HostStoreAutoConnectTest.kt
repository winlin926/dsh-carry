package com.winlin926.dshcarry.data

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostStoreAutoConnectTest {
    @Test
    fun unsetPreferenceDefaultsOnOnlyForSingleSavedHost() {
        assertFalse(HostStore.resolveAutoConnect(null, 0))
        assertTrue(HostStore.resolveAutoConnect(null, 1))
        assertFalse(HostStore.resolveAutoConnect(null, 2))
        assertFalse(HostStore.resolveAutoConnect(null, 5))
    }

    @Test
    fun explicitOffIsPermanentlyHonoredEvenWithSingleHost() {
        assertFalse(HostStore.resolveAutoConnect(false, 0))
        assertFalse(HostStore.resolveAutoConnect(false, 1))
        assertFalse(HostStore.resolveAutoConnect(false, 3))
    }

    @Test
    fun explicitOnIsPermanentlyHonoredRegardlessOfHostCount() {
        assertTrue(HostStore.resolveAutoConnect(true, 0))
        assertTrue(HostStore.resolveAutoConnect(true, 1))
        assertTrue(HostStore.resolveAutoConnect(true, 4))
    }
}
