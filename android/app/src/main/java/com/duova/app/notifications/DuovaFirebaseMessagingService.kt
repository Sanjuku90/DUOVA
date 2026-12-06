package com.duova.app.notifications

import com.duova.app.crypto.DuovaCrypto
import com.duova.app.store.DuovaApi
import com.duova.app.store.DuovaPrefs
import com.duova.app.store.DuovaRepository
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject

class DuovaFirebaseMessagingService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val clean = token.trim()
        if (clean.isBlank()) return
        val prefs = DuovaPrefs(applicationContext)
        prefs.setFcmToken(clean)
        if (prefs.isNotificationsEnabled()) {
            scope.launch {
                DuovaRepository(prefs, DuovaApi(prefs)).syncFcmForAllRooms(clean)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val prefs = DuovaPrefs(applicationContext)
        if (!prefs.isNotificationsEnabled()) return

        val data = message.data
        val roomCode = data["roomCode"]?.uppercase()?.trim().orEmpty()
        val msgId = data["msgId"]?.trim().orEmpty()
        val senderId = data["senderId"]?.trim().orEmpty()
        val type = data["type"]?.trim().orEmpty()
        val discreet = prefs.isDiscreetPush()

        if (senderId.isNotBlank() && senderId == prefs.getPlayerId()) return
        if (roomCode.isNotBlank() && DuovaLiveState.shouldSuppressRoomNotification(roomCode)) return
        if (roomCode.isNotBlank() && msgId.isNotBlank() && prefs.getLastNotifiedMsgId(roomCode) == msgId) {
            return
        }

        var title = if (discreet) "DUOVA" else (data["title"]?.trim().orEmpty().ifBlank { "DUOVA" })
        var body = if (discreet) "Nouveau message" else (data["body"]?.trim().orEmpty().ifBlank { "Nouveau message" })

        if (roomCode.isNotBlank() && type != "ritual" && !discreet) {
            val rkey = prefs.getRoomKey(roomCode)
            if (rkey.isNotBlank()) {
                try {
                    runBlocking(Dispatchers.IO) {
                        val api = DuovaApi(prefs)
                        val tok = DuovaCrypto.deriveJoinToken(rkey)
                        val res = api.getRoom(roomCode, tok)
                        val raw = res.optJSONObject("state") ?: return@runBlocking
                        val dec = DuovaCrypto.decryptRoomState(raw, rkey)
                        prefs.saveCachedRoom(roomCode, dec)

                        val msgs = dec.optJSONArray("msgs")
                        val myId = prefs.getPlayerId()
                        if (msgs != null) {
                            var latest: JSONObject? = null
                            for (i in msgs.length() - 1 downTo 0) {
                                val m = msgs.optJSONObject(i) ?: continue
                                if (m.optString("k") in DuovaRepository.NOTIFIABLE_KINDS && m.optString("by") != myId) {
                                    latest = m
                                    break
                                }
                            }
                            if (latest != null) {
                                val latestId = latest.optString("id")
                                if (latestId.isNotBlank()) {
                                    prefs.setLastNotifiedMsgId(roomCode, latestId)
                                }
                                val senderName = DuovaRepository.findPlayerName(dec, latest.optString("by"))
                                if (senderName.isNotBlank()) title = senderName
                                val preview = DuovaRepository.msgPreview(latest)
                                if (preview.isNotBlank()) body = preview
                            }
                        }
                    }
                } catch (_: Exception) {
                }
            }
        } else if (roomCode.isNotBlank() && msgId.isNotBlank()) {
            prefs.setLastNotifiedMsgId(roomCode, msgId)
        }

        DuovaNotifier.showMessageNotification(
            context = applicationContext,
            roomCode = roomCode.ifBlank { "DUOVA" },
            title = title,
            body = body
        )
    }
}
