package com.duova.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import com.duova.app.MainActivity
import com.duova.app.R
import com.duova.app.store.DuovaPrefs
import org.json.JSONObject

class DuovaWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        val prefs = DuovaPrefs(context)
        val data = runCatching {
            val raw = prefs.getWidgetJson()
            if (raw.isNotBlank()) JSONObject(raw) else JSONObject()
        }.getOrDefault(JSONObject())

        val discreet = prefs.isDiscreetPush() || data.optBoolean("discreet", false)
        val duoName = if (discreet) "DUOVA" else data.optString("duoName", "DUOVA").ifBlank { "DUOVA" }
        val streak = data.optInt("streak", 0).coerceAtLeast(0)
        val cdLabel = data.optString("countdownLabel", "").trim()
        val cdDays = data.optInt("countdownDays", -1)
        val lastNote = if (discreet) {
            "Mode discret activé"
        } else {
            data.optString("lastNote", "Touchez pour ouvrir votre espace duo.")
                .ifBlank { "Touchez pour ouvrir votre espace duo." }
        }

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            context,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        for (id in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_duova)
            views.setTextViewText(R.id.widget_duo_name, duoName)
            views.setTextViewText(R.id.widget_streak, "🔥 $streak j")
            if (!discreet && cdLabel.isNotEmpty() && cdDays >= 0) {
                val badge = if (cdDays == 0) "Aujourd'hui · $cdLabel" else "J-$cdDays · $cdLabel"
                views.setTextViewText(R.id.widget_countdown, badge)
                views.setViewVisibility(R.id.widget_countdown, View.VISIBLE)
            } else {
                views.setViewVisibility(R.id.widget_countdown, View.GONE)
            }
            views.setTextViewText(R.id.widget_last_note, lastNote)
            views.setOnClickPendingIntent(R.id.widget_root, pi)
            appWidgetManager.updateAppWidget(id, views)
        }
    }

    companion object {
        fun updateAll(context: Context) {
            try {
                val appCtx = context.applicationContext
                val mgr = AppWidgetManager.getInstance(appCtx)
                val ids = mgr.getAppWidgetIds(ComponentName(appCtx, DuovaWidgetProvider::class.java))
                if (ids != null && ids.isNotEmpty()) {
                    val intent = Intent(appCtx, DuovaWidgetProvider::class.java).apply {
                        action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                        putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
                    }
                    appCtx.sendBroadcast(intent)
                }
            } catch (_: Exception) {
            }
        }
    }
}
