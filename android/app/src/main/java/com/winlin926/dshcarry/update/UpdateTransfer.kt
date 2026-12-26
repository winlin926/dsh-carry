package com.winlin926.dshcarry.update

import java.net.HttpURLConnection
import java.util.concurrent.atomic.AtomicLong

/** One attempt owns its HTTP connection, callbacks and access to the resumable file. */
internal class UpdateTransfer {
    val id = sequence.incrementAndGet()
    @Volatile var cancelled = false
        private set
    private var connection: HttpURLConnection? = null

    @Synchronized fun attach(opened: HttpURLConnection): Boolean {
        if (cancelled) return false
        connection = opened
        return true
    }

    @Synchronized fun detach(opened: HttpURLConnection) {
        if (connection === opened) connection = null
    }

    @Synchronized fun cancel() {
        cancelled = true
        val opened = connection ?: return
        connection = null
        // Android's disconnect can wait for a socket lock. Never do that on the UI thread.
        Thread({ runCatching { opened.disconnect() } }, "dsh-update-cancel").start()
    }

    companion object {
        private val sequence = AtomicLong(System.currentTimeMillis())
    }
}
