package com.duova.app

import android.app.Application
import com.duova.app.store.DuovaApi
import com.duova.app.store.DuovaPrefs
import com.duova.app.store.DuovaRepository
import com.duova.app.notifications.DuovaLiveService
import com.duova.app.notifications.DuovaNotifier
import com.duova.app.notifications.DuovaPushRegistrar
import com.duova.app.notifications.DuovaSyncWorker

class DuovaApplication : Application() {
    lateinit var prefs: DuovaPrefs
        private set
    lateinit var api: DuovaApi
        private set
    lateinit var repo: DuovaRepository
        private set

    override fun onCreate() {
        super.onCreate()
        prefs = DuovaPrefs(this)
        api = DuovaApi(prefs)
        repo = DuovaRepository(prefs, api)
        DuovaNotifier.ensureChannel(this)
        DuovaSyncWorker.schedule(this)
        DuovaPushRegistrar.syncToken(this)
        DuovaLiveService.syncState(this)
    }
}
