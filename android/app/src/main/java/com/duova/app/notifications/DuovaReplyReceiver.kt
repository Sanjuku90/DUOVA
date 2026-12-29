package com.duova.app.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import com.duova.app.crypto.DuovaCrypto
import com.duova.app.store.ApiException
import com.duova.app.store.DuovaApi
import com.duova.app.store.DuovaPrefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

class DuovaReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val roomCode = intent.getStringExtra(DuovaNotifier.EXTRA_ROOM_CODE)
            ?.trim()?.uppercase().orEmpty()
        if (!Regex("^[A-Z0-9]{5}$").matches(roomCode)) return

        if (action == DuovaNotifier.ACTION_MARK_READ) {
            val appCtx = context.applicationContext
            DuovaPrefs(appCtx).clearNotifLines(roomCode)
            NotificationManagerCompat.from(appCtx).cancel(roomCode.hashCode())
            DuovaNotifier.updateGroupSummary(appCtx)
            return
        }

        if (action != DuovaNotifier.ACTION_QUICK_REPLY) return

        val results = RemoteInput.getResultsFromIntent(intent) ?: return
        val replyText = results.getCharSequence(DuovaNotifier.KEY_TEXT_REPLY)
            ?.toString()?.trim()?.take(500).orEmpty()
        if (replyText.isBlank()) return

        val appCtx = context.applicationContext
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val ok = sendEncryptedReply(appCtx, roomCode, replyText)
                val nm = NotificationManagerCompat.from(appCtx)
                if (ok) {
                    DuovaPrefs(appCtx).clearNotifLines(roomCode)
                    nm.cancel(roomCode.hashCode())
                    DuovaNotifier.updateGroupSummary(appCtx)
                } else {
                    DuovaNotifier.showReplyStatusNotification(
                        appCtx,
                        roomCode,
                        "Réponse non envoyée · Ouvre DUOVA pour réessayer."
                    )
                }
            } catch (_: Exception) {
                DuovaNotifier.showReplyStatusNotification(
                    appCtx,
                    roomCode,
                    "Réponse non envoyée · Vérifie ta connexion."
                )
            } finally {
                pending.finish()
            }
        }
    }

    private suspend fun sendEncryptedReply(
        context: Context,
        roomCode: String,
        text: String
    ): Boolean {
        val prefs = DuovaPrefs(context)
        val pid = prefs.getPlayerId()
        val rkey = prefs.getRoomKey(roomCode)
        if (pid.isBlank() || rkey.isBlank()) return false

        val api = DuovaApi(prefs)
        val joinToken = DuovaCrypto.deriveJoinToken(rkey)
        val msgId = DuovaCrypto.generateMsgId()
        val now = System.currentTimeMillis()

        repeat(3) {
            val remote = api.getRoom(roomCode, joinToken)
            val stateObj = remote.optJSONObject("state") ?: remote
            val currentRev = stateObj.optInt("rev", remote.optInt("rev", 0))
            val decrypted = DuovaCrypto.decryptRoomState(stateObj, rkey)

            val msgs = decrypted.optJSONArray("msgs") ?: JSONArray()
            val draft = JSONObject()
                .put("id", msgId)
                .put("k", "m")
                .put("by", pid)
                .put("ts", now)
                .put("t", text)
            msgs.put(draft)
            decrypted.put("msgs", msgs)

            val seen = decrypted.optJSONObject("seen") ?: JSONObject()
            seen.put(pid, now)
            decrypted.put("seen", seen)
            decrypted.put("rev", currentRev + 1)

            val encrypted = DuovaCrypto.encryptRoomState(decrypted, rkey)
            try {
                api.putRoom(roomCode, currentRev, encrypted, joinToken)
                prefs.setLastNotifiedMsgId(roomCode, msgId)
                prefs.saveCachedRoom(roomCode, decrypted)
                return true
            } catch (e: ApiException) {
                if (!e.conflict) return false
            }
        }
        return false
    }
}
