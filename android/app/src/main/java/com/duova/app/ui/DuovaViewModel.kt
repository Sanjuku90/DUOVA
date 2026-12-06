package com.duova.app.ui

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.duova.app.DuovaApplication
import com.duova.app.crypto.DuovaCrypto
import com.duova.app.store.ApiException
import com.duova.app.store.DuovaRepository
import com.duova.app.store.SseEvent
import com.duova.app.notifications.DuovaLiveService
import com.duova.app.notifications.DuovaLiveState
import com.duova.app.notifications.DuovaNotifier
import com.duova.app.notifications.DuovaPushRegistrar
import com.duova.app.notifications.DuovaSyncWorker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

data class RoomSummary(
    val code: String,
    val title: String,
    val relation: String,
    val streak: Int,
    val lastPreview: String,
    val lastTs: Long,
    val partnerJoined: Boolean
)

data class ReplyTarget(
    val id: String,
    val who: String,
    val preview: String
)

data class EphemeralViewerData(
    val id: String,
    val byName: String,
    val imgDataUrl: String,
    val caption: String
)

data class DuovaUiState(
    val playerName: String = "",
    val playerId: String = "",
    val isLocked: Boolean = false,
    val hasPin: Boolean = false,
    val discreetPush: Boolean = false,
    val notificationsEnabled: Boolean = true,
    val liveServiceEnabled: Boolean = false,
    val fcmAvailable: Boolean = false,
    val serverFcmConfigured: Boolean = false,
    val notifPermGranted: Boolean = true,
    val serverUrl: String = "",
    val rooms: List<RoomSummary> = emptyList(),
    val activeRoomCode: String? = null,
    val activeRoomState: JSONObject? = null,
    val presenceMap: Map<String, String> = emptyMap(),
    val pendingOutbox: List<JSONObject> = emptyList(),
    val replyTo: ReplyTarget? = null,
    val pulseBanner: String? = null,
    val ephemeralViewer: EphemeralViewerData? = null,
    val transferCode: String = "",
    val busy: Boolean = false,
    val toast: String? = null
)

class DuovaViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as DuovaApplication
    private val prefs = app.prefs
    private val api = app.api
    private val repo = app.repo

    private val _ui = MutableStateFlow(
        DuovaUiState(
            playerName = prefs.getName(),
            playerId = prefs.getPlayerId(),
            isLocked = prefs.getPinHash().isNotBlank(),
            hasPin = prefs.getPinHash().isNotBlank(),
            discreetPush = prefs.isDiscreetPush(),
            notificationsEnabled = prefs.isNotificationsEnabled(),
            liveServiceEnabled = prefs.isLiveServiceEnabled(),
            fcmAvailable = DuovaPushRegistrar.isFcmAvailable(application),
            notifPermGranted = DuovaNotifier.hasNotificationPermission(application),
            serverUrl = prefs.getServerUrl()
        )
    )
    val ui: StateFlow<DuovaUiState> = _ui.asStateFlow()

    private var sseJob: Job? = null
    private var sseCancel: (() -> Unit)? = null
    private var lastTypingSentAt = 0L
    private var typingLive = false
    private var typingResetJob: Job? = null

    init {
        refreshNotificationStatus()
        if (prefs.getName().isNotBlank()) {
            loadHome()
        }
    }

    fun consumeToast() {
        _ui.update { it.copy(toast = null) }
    }

    fun showToast(msg: String) {
        _ui.update { it.copy(toast = msg) }
    }

    fun savePlayerName(rawName: String) {
        val clean = rawName.trim().take(20)
        if (clean.length < 2) {
            showToast("2 caractères minimum.")
            return
        }
        prefs.setName(clean)
        _ui.update { it.copy(playerName = clean) }
        loadHome()
    }

    fun unlockWithPin(pin: String): Boolean {
        val stored = prefs.getPinHash()
        if (stored.isBlank() || DuovaCrypto.checkPinHash(pin, stored)) {
            _ui.update { it.copy(isLocked = false) }
            return true
        }
        return false
    }

    fun lockNow() {
        if (prefs.getPinHash().isNotBlank()) {
            _ui.update { it.copy(isLocked = true) }
        }
    }

    fun setPin(pin: String) {
        if (!Regex("^\\d{4}$").matches(pin)) {
            showToast("Entre exactement 4 chiffres.")
            return
        }
        val hash = DuovaCrypto.makePinHash(pin)
        prefs.setPinHash(hash)
        _ui.update { it.copy(hasPin = true, toast = "Code PIN activé") }
    }

    fun clearPin() {
        prefs.setPinHash("")
        _ui.update { it.copy(hasPin = false, isLocked = false, toast = "Code PIN désactivé") }
    }

    fun refreshNotificationStatus() {
        val perm = DuovaNotifier.hasNotificationPermission(app)
        val fcmOk = DuovaPushRegistrar.isFcmAvailable(app)
        _ui.update {
            it.copy(
                notifPermGranted = perm,
                fcmAvailable = fcmOk,
                liveServiceEnabled = prefs.isLiveServiceEnabled()
            )
        }
        DuovaSyncWorker.schedule(app)
        DuovaPushRegistrar.syncToken(app)
        DuovaLiveService.syncState(app)
        viewModelScope.launch {
            try {
                val cfg = api.getPushConfig()
                _ui.update { it.copy(serverFcmConfigured = cfg.optBoolean("fcmConfigured", false)) }
            } catch (_: Exception) {
            }
        }
    }

    fun toggleDiscreetPush(enabled: Boolean) {
        prefs.setDiscreetPush(enabled)
        _ui.update { it.copy(discreetPush = enabled) }
        DuovaPushRegistrar.syncToken(app)
    }

    fun toggleNotifications(enabled: Boolean) {
        prefs.setNotificationsEnabled(enabled)
        _ui.update { it.copy(notificationsEnabled = enabled) }
        if (enabled) {
            DuovaSyncWorker.schedule(app)
            DuovaPushRegistrar.syncToken(app)
        } else {
            DuovaSyncWorker.cancel(app)
            DuovaPushRegistrar.unregister(app)
        }
        DuovaLiveService.syncState(app)
    }

    fun toggleLiveService(enabled: Boolean) {
        if (enabled && !DuovaNotifier.hasNotificationPermission(app)) {
            showToast("Autorise d'abord les notifications.")
            return
        }
        prefs.setLiveServiceEnabled(enabled)
        _ui.update { it.copy(liveServiceEnabled = enabled) }
        DuovaLiveService.syncState(app)
        showToast(if (enabled) "Veille temps réel activée" else "Veille temps réel arrêtée")
    }

    fun sendTestNotification() {
        if (!DuovaNotifier.hasNotificationPermission(app)) {
            showToast("Autorise les notifications pour effectuer le test.")
            return
        }
        val targetCode = prefs.getRooms().firstOrNull() ?: "DUOVA"
        DuovaNotifier.showMessageNotification(
            context = app,
            roomCode = targetCode,
            title = "DUOVA",
            body = "Les notifications natives sont prêtes !"
        )
        showToast("Notification de test envoyée")
    }

    fun saveServerUrl(url: String) {
        val clean = url.trim().trimEnd('/')
        if (clean.isNotEmpty() && !clean.startsWith("https://") && !clean.startsWith("http://")) {
            showToast("URL invalide (doit commencer par https://)")
            return
        }
        prefs.setServerUrl(clean)
        _ui.update { it.copy(serverUrl = prefs.getServerUrl(), toast = "Serveur mis à jour") }
        refreshNotificationStatus()
        loadHome()
    }

    fun loadHome() {
        viewModelScope.launch {
            val codes = prefs.getRooms()
            val cachedSummaries = codes.mapNotNull { code ->
                prefs.getCachedRoom(code)?.let { stateToSummary(code, it) }
            }
            if (cachedSummaries.isNotEmpty()) {
                _ui.update { it.copy(rooms = cachedSummaries.sortedByDescending { r -> r.lastTs }) }
            }

            val updated = mutableListOf<RoomSummary>()
            for (code in codes) {
                try {
                    val (dec, _) = repo.getRoomDecrypted(code)
                    if (dec != null && DuovaRepository.hasPlayer(dec, prefs.getPlayerId())) {
                        updated.add(stateToSummary(code, dec))
                        markLatestMsgSeen(code, dec)
                    } else if (dec == null) {
                        val local = prefs.getCachedRoom(code)
                        if (local != null && prefs.getRoomKey(code).isNotBlank()) {
                            val restored = repo.restoreRoom(code, local)
                            if (restored != null) updated.add(stateToSummary(code, restored))
                        }
                    }
                } catch (e: ApiException) {
                    if (e.deleted) {
                        prefs.forgetRoom(code)
                    } else {
                        prefs.getCachedRoom(code)?.let { updated.add(stateToSummary(code, it)) }
                    }
                } catch (_: Exception) {
                    prefs.getCachedRoom(code)?.let { updated.add(stateToSummary(code, it)) }
                }
            }
            _ui.update { it.copy(rooms = updated.sortedByDescending { r -> r.lastTs }) }
            DuovaLiveService.syncState(app)
        }
    }

    private fun stateToSummary(code: String, g: JSONObject): RoomSummary {
        val pid = prefs.getPlayerId()
        val duoName = g.optString("duoName").trim()
        val other = DuovaRepository.otherName(g, pid)
        val players = g.optJSONArray("players")
        val partnerJoined = (players?.length() ?: 0) >= 2
        val title = duoName.ifBlank { if (partnerJoined) other else "Duo · $code" }
        val streak = g.optJSONObject("streak")?.optInt("n", 0) ?: 0
        val msgs = g.optJSONArray("msgs")
        val lastMsg = if (msgs != null && msgs.length() > 0) msgs.optJSONObject(msgs.length() - 1) else null
        val preview = if (lastMsg != null) DuovaRepository.msgPreview(lastMsg).ifBlank { lastMsg.optString("t") } else "Nouveau duo"
        val ts = lastMsg?.optLong("ts", 0L) ?: 0L
        return RoomSummary(
            code = code,
            title = title,
            relation = g.optString("relation", "couple"),
            streak = streak,
            lastPreview = preview,
            lastTs = ts,
            partnerJoined = partnerJoined
        )
    }

    private fun markLatestMsgSeen(code: String, g: JSONObject) {
        val msgs = g.optJSONArray("msgs") ?: return
        val myId = prefs.getPlayerId()
        for (i in msgs.length() - 1 downTo 0) {
            val m = msgs.optJSONObject(i) ?: continue
            if (m.optString("k") in DuovaRepository.NOTIFIABLE_KINDS && m.optString("by") != myId) {
                val id = m.optString("id")
                if (id.isNotBlank()) prefs.setLastNotifiedMsgId(code, id)
                break
            }
        }
    }

    fun createRoom(duoName: String, relation: String) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            try {
                val code = repo.createRoom(duoName, relation)
                openRoom(code)
            } catch (e: Exception) {
                showToast(e.message ?: "Création impossible")
            } finally {
                _ui.update { it.copy(busy = false) }
            }
        }
    }

    fun joinByInvite(rawInput: String) {
        if (prefs.getName().isBlank()) {
            showToast("Choisis d'abord ton prénom.")
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            try {
                val (code, state) = repo.joinByInvite(rawInput)
                enterRoom(code, state, emptyMap())
            } catch (e: Exception) {
                showToast(e.message ?: "Impossible de rejoindre ce salon")
            } finally {
                _ui.update { it.copy(busy = false) }
            }
        }
    }

    fun openRoom(code: String) {
        viewModelScope.launch {
            val cached = prefs.getCachedRoom(code)
            if (cached != null) {
                enterRoom(code, cached, emptyMap())
            } else {
                _ui.update { it.copy(busy = true) }
            }
            try {
                val (dec, pres) = repo.getRoomDecrypted(code)
                if (dec != null) {
                    val pMap = parsePresenceObj(pres)
                    enterRoom(code, dec, pMap)
                } else if (cached != null && prefs.getRoomKey(code).isNotBlank()) {
                    val restored = repo.restoreRoom(code, cached)
                    if (restored != null) enterRoom(code, restored, emptyMap())
                } else {
                    showToast("Salon introuvable.")
                }
            } catch (e: ApiException) {
                if (e.deleted) {
                    prefs.forgetRoom(code)
                    leaveRoom()
                    showToast(if (e.expired) "Ce duo a expiré par inactivité." else "Le duo a été supprimé.")
                } else {
                    showToast(e.message)
                }
            } catch (e: Exception) {
                if (cached == null) showToast(e.message ?: "Connexion impossible")
            } finally {
                _ui.update { it.copy(busy = false) }
            }
        }
    }

    private fun enterRoom(code: String, state: JSONObject, initialPresence: Map<String, String>) {
        DuovaLiveState.activeRoomCode = code
        markLatestMsgSeen(code, state)
        _ui.update {
            it.copy(
                activeRoomCode = code,
                activeRoomState = state,
                presenceMap = initialPresence,
                pendingOutbox = it.pendingOutbox.filter { m -> m.optString("_room") == code },
                replyTo = null
            )
        }
        startSse(code)
        viewModelScope.launch { api.sendPresence(code, "online") }
    }

    fun leaveRoom() {
        val prev = _ui.value.activeRoomCode
        DuovaLiveState.activeRoomCode = null
        stopSse()
        typingResetJob?.cancel()
        typingLive = false
        lastTypingSentAt = 0L
        if (prev != null) {
            viewModelScope.launch { api.sendPresence(prev, "offline") }
        }
        _ui.update {
            it.copy(
                activeRoomCode = null,
                activeRoomState = null,
                presenceMap = emptyMap(),
                replyTo = null,
                ephemeralViewer = null,
                pulseBanner = null
            )
        }
        loadHome()
    }

    fun deleteActiveRoom() {
        val code = _ui.value.activeRoomCode ?: return
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            try {
                api.deleteRoom(code)
                prefs.forgetRoom(code)
                leaveRoom()
                showToast("Duo supprimé")
            } catch (e: Exception) {
                showToast(e.message ?: "Suppression impossible")
            } finally {
                _ui.update { it.copy(busy = false) }
            }
        }
    }

    private fun startSse(code: String) {
        stopSse()
        sseJob = viewModelScope.launch(Dispatchers.IO) {
            var backoff = 1000L
            while (isActive && _ui.value.activeRoomCode == code) {
                try {
                    val rkey = prefs.getRoomKey(code)
                    val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""
                    val ticket = api.getSseTicket(code, tok)
                    var failed = false
                    val latch = kotlinx.coroutines.CompletableDeferred<Unit>()
                    sseCancel = api.openSseStream(
                        code = code,
                        ticket = ticket,
                        onEvent = { ev ->
                            backoff = 1000L
                            handleSseEvent(code, ev)
                        },
                        onError = {
                            failed = true
                            latch.complete(Unit)
                        }
                    )
                    // Also sync once when SSE connects
                    syncRoomOnce(code)
                    latch.await()
                    sseCancel?.invoke()
                    sseCancel = null
                    if (failed) {
                        delay(backoff)
                        backoff = (backoff * 2).coerceAtMost(12_000L)
                    }
                } catch (e: ApiException) {
                    if (e.deleted) {
                        prefs.forgetRoom(code)
                        viewModelScope.launch(Dispatchers.Main) {
                            leaveRoom()
                            showToast(if (e.expired) "Ce duo a expiré par inactivité." else "Le duo a été supprimé.")
                        }
                        break
                    }
                    delay(backoff)
                    backoff = (backoff * 2).coerceAtMost(12_000L)
                } catch (_: Exception) {
                    delay(backoff)
                    backoff = (backoff * 2).coerceAtMost(12_000L)
                }
            }
        }
    }

    private fun stopSse() {
        sseCancel?.invoke()
        sseCancel = null
        sseJob?.cancel()
        sseJob = null
    }

    private suspend fun syncRoomOnce(code: String) {
        try {
            val (dec, pres) = repo.getRoomDecrypted(code)
            if (dec != null && _ui.value.activeRoomCode == code) {
                applyIncomingState(code, dec, parsePresenceObj(pres))
            }
        } catch (_: Exception) {
        }
    }

    private fun handleSseEvent(code: String, ev: SseEvent) {
        if (_ui.value.activeRoomCode != code) return
        when (ev) {
            is SseEvent.State -> {
                try {
                    val rkey = prefs.getRoomKey(code)
                    val dec = repo.ensureShape(DuovaCrypto.decryptRoomState(ev.state, rkey))
                    prefs.saveCachedRoom(code, dec)
                    applyIncomingState(code, dec, null)
                } catch (_: Exception) {
                }
            }
            is SseEvent.Presence -> {
                if (ev.pid.isNotBlank() && ev.pid != prefs.getPlayerId()) {
                    _ui.update { st ->
                        val next = st.presenceMap.toMutableMap()
                        if (ev.status == "offline") next.remove(ev.pid) else next[ev.pid] = ev.status
                        st.copy(presenceMap = next)
                    }
                }
            }
            is SseEvent.PresenceSnapshot -> {
                _ui.update { it.copy(presenceMap = parsePresenceObj(ev.map)) }
            }
            is SseEvent.Pulse -> {
                if (ev.pid != prefs.getPlayerId()) {
                    val cur = _ui.value.activeRoomState
                    val who = cur?.let { DuovaRepository.otherName(it, prefs.getPlayerId()) } ?: "Ton duo"
                    _ui.update { it.copy(pulseBanner = "$who pense à toi") }
                    viewModelScope.launch {
                        delay(3000)
                        _ui.update { st -> if (st.pulseBanner != null) st.copy(pulseBanner = null) else st }
                    }
                }
            }
            is SseEvent.Deleted -> {
                prefs.forgetRoom(code)
                viewModelScope.launch(Dispatchers.Main) {
                    leaveRoom()
                    showToast(if (ev.expired) "Ce duo a expiré par inactivité." else "Le duo a été supprimé.")
                }
            }
            is SseEvent.Expiration -> Unit
        }
    }

    private fun applyIncomingState(code: String, dec: JSONObject, newPres: Map<String, String>?) {
        val curRev = _ui.value.activeRoomState?.optInt("rev", -1) ?: -1
        if (dec.optInt("rev", 0) <= curRev) return
        markLatestMsgSeen(code, dec)
        _ui.update { st ->
            val nextPres = (newPres ?: st.presenceMap).toMutableMap()
            val msgs = dec.optJSONArray("msgs")
            val last = if (msgs != null && msgs.length() > 0) msgs.optJSONObject(msgs.length() - 1) else null
            val lastBy = last?.optString("by").orEmpty()
            if (lastBy.isNotBlank() && lastBy != prefs.getPlayerId()) {
                if (nextPres[lastBy] == "typing" || nextPres[lastBy] == "recording") {
                    nextPres[lastBy] = "online"
                }
            }
            st.copy(activeRoomState = dec, presenceMap = nextPres)
        }
    }

    private fun parsePresenceObj(obj: JSONObject?): Map<String, String> {
        if (obj == null) return emptyMap()
        val myId = prefs.getPlayerId()
        val map = mutableMapOf<String, String>()
        val it = obj.keys()
        while (it.hasNext()) {
            val pid = it.next()
            if (pid == myId) continue
            val status = obj.optJSONObject(pid)?.optString("status").orEmpty()
            if (status.isNotBlank()) map[pid] = status
        }
        return map
    }

    fun setReplyTarget(msg: JSONObject) {
        val state = _ui.value.activeRoomState ?: return
        val by = msg.optString("by")
        val who = if (by == prefs.getPlayerId()) prefs.getName() else DuovaRepository.findPlayerName(state, by).ifBlank { "Duo" }
        val preview = DuovaRepository.msgPreview(msg).take(80)
        _ui.update { it.copy(replyTo = ReplyTarget(msg.optString("id"), who, preview)) }
    }

    fun clearReplyTarget() {
        _ui.update { it.copy(replyTo = null) }
    }

    fun notifyTyping(hasText: Boolean) {
        val code = _ui.value.activeRoomCode ?: return
        if (!hasText) {
            typingResetJob?.cancel()
            if (typingLive) {
                typingLive = false
                lastTypingSentAt = 0L
                viewModelScope.launch { api.sendPresence(code, "online") }
            }
            return
        }
        val now = System.currentTimeMillis()
        if (!typingLive || now - lastTypingSentAt >= 2000L) {
            typingLive = true
            lastTypingSentAt = now
            viewModelScope.launch { api.sendPresence(code, "typing") }
        }
        typingResetJob?.cancel()
        typingResetJob = viewModelScope.launch {
            delay(2600L)
            if (typingLive && _ui.value.activeRoomCode == code) {
                typingLive = false
                lastTypingSentAt = 0L
                api.sendPresence(code, "online")
            }
        }
    }

    fun notifyRecording(recording: Boolean) {
        val code = _ui.value.activeRoomCode ?: return
        viewModelScope.launch { api.sendPresence(code, if (recording) "recording" else "online") }
    }

    fun sendPulse() {
        val code = _ui.value.activeRoomCode ?: return
        _ui.update { it.copy(pulseBanner = "Signe envoyé") }
        viewModelScope.launch {
            api.sendPresence(code, "pulse")
            delay(2200)
            _ui.update { st -> if (st.pulseBanner == "Signe envoyé") st.copy(pulseBanner = null) else st }
        }
    }

    fun sendTextMessage(rawText: String) {
        val txt = rawText.trim().take(500)
        val code = _ui.value.activeRoomCode ?: return
        if (txt.isEmpty()) return

        val mid = DuovaCrypto.generateMsgId()
        val now = System.currentTimeMillis()
        val rep = _ui.value.replyTo
        typingResetJob?.cancel()
        val wasTyping = typingLive
        typingLive = false
        lastTypingSentAt = 0L

        val draft = JSONObject()
            .put("id", mid)
            .put("ts", now)
            .put("k", "m")
            .put("by", prefs.getPlayerId())
            .put("t", txt)
            .put("_room", code)
        if (rep != null) {
            draft.put("replyTo", JSONObject().put("id", rep.id).put("who", rep.who).put("preview", rep.preview))
        }

        _ui.update { st ->
            st.copy(
                pendingOutbox = st.pendingOutbox + draft,
                replyTo = null
            )
        }

        viewModelScope.launch {
            try {
                val updated = repo.mutateRoom(code, _ui.value.activeRoomState) { g ->
                    val commitMsg = JSONObject(draft.toString()).apply { remove("_room") }
                    repo.postMessage(g, commitMsg)
                    repo.credit(g, prefs.getPlayerId())
                    true
                }
                if (updated != null && _ui.value.activeRoomCode == code) {
                    _ui.update { it.copy(activeRoomState = updated) }
                    if (wasTyping) api.sendPresence(code, "online")
                }
            } catch (e: ApiException) {
                if (e.deleted) {
                    prefs.forgetRoom(code)
                    leaveRoom()
                }
                showToast(e.message)
            } catch (e: Exception) {
                showToast(e.message ?: "Envoi impossible")
            } finally {
                _ui.update { st ->
                    st.copy(pendingOutbox = st.pendingOutbox.filterNot { it.optString("id") == mid })
                }
            }
        }
    }

    fun sendPhotoUri(uri: Uri, caption: String, once: Boolean) {
        val code = _ui.value.activeRoomCode ?: return
        viewModelScope.launch(Dispatchers.IO) {
            val dataUrl = MediaHelpers.compressUriToDataUrl(app, uri)
            if (dataUrl == null) {
                showToast("Impossible de lire cette photo.")
                return@launch
            }
            val mid = DuovaCrypto.generateMsgId()
            val rep = _ui.value.replyTo
            val draft = JSONObject()
                .put("id", mid)
                .put("ts", System.currentTimeMillis())
                .put("k", "m")
                .put("by", prefs.getPlayerId())
                .put("img", dataUrl)
                .put("t", caption.trim().take(500))
                .put("_room", code)
            if (once) {
                draft.put("once", true).put("kind", "img")
            }
            if (rep != null) {
                draft.put("replyTo", JSONObject().put("id", rep.id).put("who", rep.who).put("preview", rep.preview))
            }

            _ui.update { st ->
                st.copy(pendingOutbox = st.pendingOutbox + draft, replyTo = null)
            }

            try {
                val updated = repo.mutateRoom(code, _ui.value.activeRoomState) { g ->
                    val commitMsg = JSONObject(draft.toString()).apply { remove("_room") }
                    repo.postMessage(g, commitMsg)
                    repo.credit(g, prefs.getPlayerId())
                    true
                }
                if (updated != null && _ui.value.activeRoomCode == code) {
                    _ui.update { it.copy(activeRoomState = updated) }
                }
            } catch (e: Exception) {
                showToast(e.message ?: "Envoi photo impossible")
            } finally {
                _ui.update { st ->
                    st.copy(pendingOutbox = st.pendingOutbox.filterNot { it.optString("id") == mid })
                }
            }
        }
    }

    fun sendVoiceDataUrl(dataUrl: String, durationSec: Int) {
        val code = _ui.value.activeRoomCode ?: return
        val mid = DuovaCrypto.generateMsgId()
        val rep = _ui.value.replyTo
        val draft = JSONObject()
            .put("id", mid)
            .put("ts", System.currentTimeMillis())
            .put("k", "m")
            .put("by", prefs.getPlayerId())
            .put("audio", dataUrl)
            .put("dur", durationSec)
            .put("t", "")
            .put("_room", code)
        if (rep != null) {
            draft.put("replyTo", JSONObject().put("id", rep.id).put("who", rep.who).put("preview", rep.preview))
        }

        _ui.update { st ->
            st.copy(pendingOutbox = st.pendingOutbox + draft, replyTo = null)
        }

        viewModelScope.launch {
            try {
                val updated = repo.mutateRoom(code, _ui.value.activeRoomState) { g ->
                    val commitMsg = JSONObject(draft.toString()).apply { remove("_room") }
                    repo.postMessage(g, commitMsg)
                    repo.credit(g, prefs.getPlayerId())
                    true
                }
                if (updated != null && _ui.value.activeRoomCode == code) {
                    _ui.update { it.copy(activeRoomState = updated) }
                }
            } catch (e: Exception) {
                showToast(e.message ?: "Envoi vocal impossible")
            } finally {
                _ui.update { st ->
                    st.copy(pendingOutbox = st.pendingOutbox.filterNot { it.optString("id") == mid })
                }
            }
        }
    }

    fun openOncePhoto(msg: JSONObject) {
        val code = _ui.value.activeRoomCode ?: return
        val state = _ui.value.activeRoomState ?: return
        val id = msg.optString("id")
        val img = msg.optString("img")
        if (id.isBlank() || img.isBlank() || msg.optBoolean("viewed", false)) return
        val sender = DuovaRepository.findPlayerName(state, msg.optString("by")).ifBlank { "Duo" }
        _ui.update {
            it.copy(
                ephemeralViewer = EphemeralViewerData(
                    id = id,
                    byName = sender,
                    imgDataUrl = img,
                    caption = msg.optString("t")
                )
            )
        }
        viewModelScope.launch {
            try {
                val updated = repo.mutateRoom(code, _ui.value.activeRoomState) { g ->
                    val msgs = g.optJSONArray("msgs") ?: return@mutateRoom false
                    for (i in 0 until msgs.length()) {
                        val m = msgs.optJSONObject(i) ?: continue
                        if (m.optString("id") == id) {
                            if (m.optBoolean("viewed", false)) return@mutateRoom false
                            m.put("viewed", true)
                            m.put("kind", "img")
                            m.remove("img")
                            m.remove("video")
                            m.remove("t")
                            return@mutateRoom true
                        }
                    }
                    false
                }
                if (updated != null && _ui.value.activeRoomCode == code) {
                    _ui.update { it.copy(activeRoomState = updated) }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun closeEphemeralViewer() {
        _ui.update { it.copy(ephemeralViewer = null) }
    }

    fun toggleReaction(msgId: String, emoji: String) {
        val code = _ui.value.activeRoomCode ?: return
        val pid = prefs.getPlayerId()
        viewModelScope.launch {
            try {
                val updated = repo.mutateRoom(code, _ui.value.activeRoomState) { g ->
                    val msgs = g.optJSONArray("msgs") ?: return@mutateRoom false
                    for (i in 0 until msgs.length()) {
                        val m = msgs.optJSONObject(i) ?: continue
                        if (m.optString("id") == msgId) {
                            val react = m.optJSONObject("react") ?: JSONObject().also { m.put("react", it) }
                            if (react.optString(pid) == emoji) {
                                react.remove(pid)
                            } else {
                                react.put(pid, emoji)
                            }
                            return@mutateRoom true
                        }
                    }
                    false
                }
                if (updated != null && _ui.value.activeRoomCode == code) {
                    _ui.update { it.copy(activeRoomState = updated) }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun deleteMessage(msgId: String) {
        val code = _ui.value.activeRoomCode ?: return
        val pid = prefs.getPlayerId()
        viewModelScope.launch {
            try {
                val updated = repo.mutateRoom(code, _ui.value.activeRoomState) { g ->
                    val msgs = g.optJSONArray("msgs") ?: return@mutateRoom false
                    var removed = false
                    for (i in msgs.length() - 1 downTo 0) {
                        val m = msgs.optJSONObject(i) ?: continue
                        if (m.optString("id") == msgId && m.optString("by") == pid && m.optString("k") == "m") {
                            msgs.remove(i)
                            removed = true
                            break
                        }
                    }
                    removed
                }
                if (updated != null && _ui.value.activeRoomCode == code) {
                    _ui.update { it.copy(activeRoomState = updated) }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun generateTransferCode() {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            try {
                val code = repo.generateTransferCode()
                _ui.update { it.copy(transferCode = code) }
            } catch (e: Exception) {
                showToast(e.message ?: "Impossible de générer le code")
            } finally {
                _ui.update { it.copy(busy = false) }
            }
        }
    }

    fun claimTransferCode(rawCode: String) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            try {
                val count = repo.claimTransferCode(rawCode)
                _ui.update {
                    it.copy(
                        playerName = prefs.getName(),
                        playerId = prefs.getPlayerId(),
                        toast = "Compte et $count duo(s) importés"
                    )
                }
                loadHome()
            } catch (e: Exception) {
                showToast(e.message ?: "Code invalide ou expiré")
            } finally {
                _ui.update { it.copy(busy = false) }
            }
        }
    }

    fun getInviteUrl(code: String): String = repo.inviteUrl(code)

    override fun onCleared() {
        DuovaLiveState.activeRoomCode = null
        stopSse()
        super.onCleared()
    }
}
