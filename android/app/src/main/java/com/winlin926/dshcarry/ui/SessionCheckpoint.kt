package com.winlin926.dshcarry.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.data.ProtectedStorage
import com.winlin926.dshcarry.model.HostRecord
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** The loading UI receives only the computer name until the selected route proves access. */
internal data class WorkspaceResume(
    val host: HostRecord,
    val verifiedOrigin: String? = null,
    val page: PageStateSnapshot? = null,
) {
    fun matches(current: HostRecord?, origin: String) =
        verifiedOrigin == origin && current?.canResume(host, origin) == true
}

/** Reading, displaying and applying a draft all belong to the same saved computer. */
internal class SessionCheckpoint(private val store: HostStore, private val storage: ProtectedStorage) {
    private var preparation: Job? = null
    private var applyingTo: String? = null
    private var unconfirmed: String? = null
    var preview by mutableStateOf<WorkspaceResume?>(null)
        private set
    val pending get() = preparation?.isActive == true || preview != null || applyingTo != null

    fun prepare(
        scope: CoroutineScope,
        host: HostRecord,
        probe: Deferred<HostConnection.Entry>,
        connection: HostConnection,
        cachedOrigin: String? = null,
        onPrepared: () -> Unit,
    ) {
        preparation = scope.launch(Dispatchers.Main.immediate) {
            val saved = withContext(io) { read(host) }
            if (saved != null && !store.isRevoked(host.origin)) {
                if (saved.draftText.isNotEmpty()) unconfirmed = host.id
                val localOrigin = cachedOrigin?.takeIf {
                    canRestoreLocally(host, it, store.isRevoked(host.origin), store.isRevoked(it))
                }
                if (localOrigin != null) {
                    preview = WorkspaceResume(host, localOrigin, saved).takeIf { current(it, localOrigin) }
                } else {
                    preview = WorkspaceResume(host)
                    val active = withContext(Dispatchers.IO) { connection.restoreOrigin(host, probe.await()) }
                    preview = active?.let { origin ->
                        WorkspaceResume(host, origin, saved).takeIf { current(it, origin) }
                    }
                }
            }
            preparation = null
            onPrepared()
        }
    }

    private fun current(resume: WorkspaceResume, origin: String) =
        !store.isRevoked(origin) && !store.isRevoked(resume.host.origin) &&
            resume.matches(store.findByOrigin(resume.host.origin), origin)

    /** The workspace and authorization can finish in either order. */
    fun applyTo(origin: String, restore: (PageStateSnapshot) -> Boolean) {
        val resume = preview ?: return
        val saved = resume.page ?: return
        preview = null
        if (current(resume, origin) && restore(saved)) applyingTo = resume.host.id
    }

    fun complete(ok: Boolean) {
        if (ok) applyingTo?.let(::clear)
        applyingTo = null
    }

    fun cancel(cancelRestore: () -> Unit) {
        preparation?.cancel()
        preparation = null
        preview = null
        if (applyingTo != null) cancelRestore()
        applyingTo = null
    }

    /** A pause/resume or an empty replacement page cannot acknowledge a failed transfer. */
    fun resumed(id: String) {
        if (id != unconfirmed) clear(id)
    }

    fun switchConfirmed() {
        unconfirmed?.let(::clear)
    }

    private fun clear(id: String) {
        if (id == unconfirmed) unconfirmed = null
        writer.launch { storage.remove("page:$id") }
    }

    /** Never persist page URLs, messages, attachment paths or credentials with a draft. */
    fun save(host: HostRecord, active: String, state: PageStateSnapshot, transferring: Boolean = false) {
        if (state.draftText.isEmpty() && (transferring || unconfirmed == host.id)) return
        val owner = owner(host) ?: return
        val id = state.sessionId?.takeIf { it.isNotBlank() && it.length <= 256 } ?: return
        if (!RouteSwitchPolicy.evaluate(state).canAutoSwitch || state.draftText.length > 32_768) return
        if (transferring) unconfirmed = host.id
        val data = JSONObject().put("session", id).put("draft", state.draftText)
            .put("top", state.scrollTop).put("bottom", state.atBottom)
        writer.launch {
            if (store.isRevoked(active) || store.findByOrigin(host.origin)?.canResume(host, active) != true) return@launch
            storage.write("page:${host.id}", owner, data, 86400)
        }
    }

    private fun read(host: HostRecord): PageStateSnapshot? {
        val owner = owner(host) ?: return null
        val data = storage.read("page:${host.id}", owner) ?: return null
        val id = data.optString("session").takeIf { it.isNotBlank() } ?: return null
        return PageStateSnapshot(recognized = true, sessionId = id, draftText = data.optString("draft"),
            draftRestorable = true, scrollTop = data.optInt("top"), atBottom = data.optBoolean("bottom", true))
    }

    // A relay identity alone cannot own a computer's draft.
    private fun owner(host: HostRecord) = host.computerFingerprint ?: host.fingerprint?.takeUnless {
        host.kind == HostRecord.KIND_SERVICE
    }

    companion object {
        // Returning to the list may destroy the Activity before its last save completes.
        private val io = Dispatchers.IO.limitedParallelism(1)
        private val writer = CoroutineScope(SupervisorJob() + io)

        /** Same non-revoked HTTPS canonical origin can apply saved draft/scroll without a live network RTT. */
        internal fun canRestoreLocally(
            host: HostRecord,
            canonicalOrigin: String?,
            hostRevoked: Boolean,
            originRevoked: Boolean,
        ): Boolean {
            if (canonicalOrigin == null || !canonicalOrigin.startsWith("https://")) return false
            if (hostRevoked || originRevoked || !host.allows(canonicalOrigin)) return false
            if (host.kind == HostRecord.KIND_SERVICE && host.computerFingerprint == null) return false
            return true
        }
    }
}
