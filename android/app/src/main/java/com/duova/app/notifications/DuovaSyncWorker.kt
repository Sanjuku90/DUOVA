package com.duova.app.notifications

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.duova.app.crypto.DuovaCrypto
import com.duova.app.store.DuovaApi
import com.duova.app.store.DuovaPrefs
import com.duova.app.store.DuovaRepository
import java.util.concurrent.TimeUnit

class DuovaSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        val prefs = DuovaPrefs(applicationContext)
        if (!prefs.isNotificationsEnabled()) return Result.success()
        val rooms = prefs.getRooms()
        if (rooms.isEmpty()) return Result.success()

        val api = DuovaApi(prefs)
        val myId = prefs.getPlayerId()
        val discreet = prefs.isDiscreetPush()

        for (code in rooms) {
            if (DuovaLiveState.shouldSuppressRoomNotification(code)) continue
            try {
                val rkey = prefs.getRoomKey(code)
                val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""
                val res = api.getRoom(code, tok)
                val rawState = res.optJSONObject("state") ?: continue
                val dec = DuovaCrypto.decryptRoomState(rawState, rkey)
                prefs.saveCachedRoom(code, dec)

                val msgs = dec.optJSONArray("msgs") ?: continue
                var latestPartnerMsg: org.json.JSONObject? = null
                for (i in msgs.length() - 1 downTo 0) {
                    val m = msgs.optJSONObject(i) ?: continue
                    val k = m.optString("k")
                    if (k in DuovaRepository.NOTIFIABLE_KINDS && m.optString("by") != myId) {
                        latestPartnerMsg = m
                        break
                    }
                }
                if (latestPartnerMsg != null) {
                    val msgId = latestPartnerMsg.optString("id")
                    val prevNotified = prefs.getLastNotifiedMsgId(code)
                    if (msgId.isNotBlank() && msgId != prevNotified) {
                        prefs.setLastNotifiedMsgId(code, msgId)
                        if (prevNotified.isNotBlank()) {
                            val sender = DuovaRepository.findPlayerName(dec, latestPartnerMsg.optString("by"))
                            val title = if (discreet) "DUOVA" else sender.ifBlank { "DUOVA" }
                            val body = if (discreet) "Nouveau message" else DuovaRepository.msgPreview(latestPartnerMsg)
                            DuovaNotifier.showMessageNotification(applicationContext, code, title, body)
                        }
                    }
                }
                val streakVal = dec.optJSONObject("streak")?.optInt("n", 0) ?: 0
                val duoTitle = dec.optString("duoName", "").ifBlank { "DUOVA" }
                val latestPreview = if (discreet) {
                    "Mode discret activé"
                } else if (latestPartnerMsg != null) {
                    DuovaRepository.msgPreview(latestPartnerMsg).take(54)
                } else {
                    "Touchez pour ouvrir votre espace duo."
                }
                val wObj = org.json.JSONObject()
                    .put("code", code)
                    .put("duoName", duoTitle)
                    .put("streak", streakVal)
                    .put("lastNote", latestPreview)
                    .put("discreet", discreet)
                prefs.setWidgetJson(wObj.toString())
                com.duova.app.widget.DuovaWidgetProvider.updateAll(applicationContext)
            } catch (_: Exception) {
            }
        }
        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "duova_background_sync"

        fun schedule(context: Context) {
            val prefs = DuovaPrefs(context.applicationContext)
            if (!prefs.isNotificationsEnabled()) {
                cancel(context)
                return
            }
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = PeriodicWorkRequestBuilder<DuovaSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
        }
    }
}
