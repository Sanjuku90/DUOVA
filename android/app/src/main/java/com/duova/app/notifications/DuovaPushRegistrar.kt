package com.duova.app.notifications

import android.content.Context
import com.duova.app.store.DuovaApi
import com.duova.app.store.DuovaPrefs
import com.duova.app.store.DuovaRepository
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

object DuovaPushRegistrar {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun isFcmAvailable(context: Context): Boolean {
        return try {
            FirebaseApp.getApps(context.applicationContext).isNotEmpty()
        } catch (_: Throwable) {
            false
        }
    }

    fun syncToken(context: Context) {
        val appContext = context.applicationContext
        val prefs = DuovaPrefs(appContext)
        if (!prefs.isNotificationsEnabled()) return
        if (!isFcmAvailable(appContext)) return
        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (!task.isSuccessful) return@addOnCompleteListener
                val token = task.result?.trim().orEmpty()
                if (token.isBlank()) return@addOnCompleteListener
                prefs.setFcmToken(token)
                scope.launch {
                    val repo = DuovaRepository(prefs, DuovaApi(prefs))
                    repo.syncFcmForAllRooms(token)
                }
            }
        } catch (_: Throwable) {
        }
    }

    fun unregister(context: Context) {
        val appContext = context.applicationContext
        val prefs = DuovaPrefs(appContext)
        val token = prefs.getFcmToken()
        if (token.isBlank()) return
        scope.launch {
            val repo = DuovaRepository(prefs, DuovaApi(prefs))
            repo.unregisterFcmForAllRooms(token)
        }
    }
}
