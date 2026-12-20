package com.winlin926.dshcarry.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LaunchRouterPolicyTest {
    @Test
    fun autoConnectRoutesOnlyWhenEnabledAndALastHostExists() {
        assertEquals("https://dsh.example", LaunchRouterPolicy.autoConnectOrigin(true, "https://dsh.example"))
        assertEquals("https://dsh.example", LaunchRouterPolicy.autoConnectOrigin(true, "  https://dsh.example  "))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(false, "https://dsh.example"))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(true, null))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(true, "   "))
    }
}
