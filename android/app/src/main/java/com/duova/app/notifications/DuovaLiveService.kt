package com.duova.app.notifications

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.duova.app.crypto.DuovaCrypto
import com.duova.app.store.ApiException
import com.duova.app.store.DuovaApi
import com.duova.app.store.DuovaPrefs
import com.duova.app.store.DuovaRepository
import com.duova.app.store.SseEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

class DuovaLiveService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val roomJobs = mutableMapOf<String, Job>()
    private val roomCancels = mutableMapOf<String, () -> Unit>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            DuovaPrefs(applicationContext).setLiveServiceEnabled(false)
            stopSelf()
            return START_NOT_STICKY
        }

        val prefs = DuovaPrefs(applicationContext)
        if (!prefs.isNotificationsEnabled() || !prefs.isLiveServiceEnabled()) {
            stopSelf()
            return START_NOT_STICKY
        }

        val notif = DuovaNotifier.buildLiveServiceNotification(applicationContext)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceCompat.startForeground(
                this,
                SERVICE_NOTIF_ID,
                notif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
            )
        } else {
            startForeground(SERVICE_NOTIF_ID, notif)
        }

        refreshWatchers()
        return START_STICKY
    }

    private fun refreshWatchers() {
        val prefs = DuovaPrefs(applicationContext)
        val rooms = prefs.getRooms().take(5).toSet()
        for (old in roomJobs.keys.toList()) {
            if (old !in rooms) {
                roomCancels.remove(old)?.invoke()
                roomJobs.remove(old)?.cancel()
            }
        }
        for (code in rooms) {
            if (!roomJobs.containsKey(code)) {
                roomJobs[code] = serviceScope.launch { watchRoom(code) }
            }
        }
    }

    private suspend fun watchRoom(code: String) {
        val prefs = DuovaPrefs(applicationContext)
        val api = DuovaApi(prefs)
        var backoff = 1500L
        while (serviceScope.isActive && prefs.isLiveServiceEnabled() && prefs.isNotificationsEnabled()) {
            try {
                val rkey = prefs.getRoomKey(code)
                val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""
                val ticket = api.getSseTicket(code, tok)
                val latch = CompletableDeferred<Unit>()
                val cancel = api.openSseStream(
                    code = code,
                    ticket = ticket,
                    onEvent = { ev ->
                        backoff = 1500L
                        handleEvent(code, ev, prefs)
                    },
                    onError = { latch.complete(Unit) }
                )
                roomCancels[code] = cancel
                latch.await()
                roomCancels.remove(code)?.invoke()
                delay(backoff)
                backoff = (backoff * 2).coerceAtMost(30_000L)
            } catch (e: ApiException) {
                if (e.deleted) break
                delay(backoff)
                backoff = (backoff * 2).coerceAtMost(30_000L)
            } catch (_: Exception) {
                delay(backoff)
                backoff = (backoff * 2).coerceAtMost(30_000L)
            }
        }
    }

    private fun handleEvent(code: String, ev: SseEvent, prefs: DuovaPrefs) {
        if (DuovaLiveState.shouldSuppressRoomNotification(code)) return
        val myId = prefs.getPlayerId()
        val discreet = prefs.isDiscreetPush()

        when (ev) {
            is SseEvent.State -> {
                try {
                    val rkey = prefs.getRoomKey(code)
                    val dec = DuovaCrypto.decryptRoomState(ev.state, rkey)
                    prefs.saveCachedRoom(code, dec)
                    val msgs = dec.optJSONArray("msgs") ?: return
                    var latest: JSONObject? = null
                    for (i in msgs.length() - 1 downTo 0) {
                        val m = msgs.optJSONObject(i) ?: continue
                        if (m.optString("k") in DuovaRepository.NOTIFIABLE_KINDS && m.optString("by") != myId) {
                            latest = m
                            break
                        }
                    }
                    if (latest != null) {
                        val msgId = latest.optString("id")
                        val prevId = prefs.getLastNotifiedMsgId(code)
                        if (msgId.isNotBlank() && msgId != prevId) {
                            prefs.setLastNotifiedMsgId(code, msgId)
                            val sender = DuovaRepository.findPlayerName(dec, latest.optString("by"))
                            val title = if (discreet) "DUOVA" else sender.ifBlank { "DUOVA" }
                            val body = if (discreet) "Nouveau message" else DuovaRepository.msgPreview(latest)
                            DuovaNotifier.showMessageNotification(applicationContext, code, title, body)
                        }
                    }
                } catch (_: Exception) {
                }
            }
            is SseEvent.Pulse -> {
                if (ev.pid != myId) {
                    val cached = prefs.getCachedRoom(code)
                    val sender = cached?.let { DuovaRepository.otherName(it, myId) } ?: "Ton duo"
                    val title = if (discreet) "DUOVA" else sender
                    val body = if (discreet) "Nouveau message" else "Ton duo pense à toi"
                    DuovaNotifier.showMessageNotification(applicationContext, code, title, body)
                }
            }
            else -> Unit
        }
    }

    override fun onDestroy() {
        for (cancel in roomCancels.values) {
            try { cancel() } catch (_: Exception) {}
        }
        roomCancels.clear()
        roomJobs.clear()
        serviceScope.cancel()
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "com.duova.app.STOP_LIVE_SERVICE"
        private const val SERVICE_NOTIF_ID = 4201

        fun syncState(context: Context) {
            val appContext = context.applicationContext
            val prefs = DuovaPrefs(appContext)
            val shouldRun = prefs.isLiveServiceEnabled() &&
                prefs.isNotificationsEnabled() &&
                prefs.getName().isNotBlank() &&
                prefs.getRooms().isNotEmpty() &&
                DuovaNotifier.hasNotificationPermission(appContext)
            val intent = Intent(appContext, DuovaLiveService::class.java)
            if (shouldRun) {
                ContextCompat.startForegroundService(appContext, intent)
            } else {
                appContext.stopService(intent)
            }
        }
    }
}
