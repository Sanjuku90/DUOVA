package com.duova.app.store

import android.content.Context
import android.content.SharedPreferences
import com.duova.app.BuildConfig
import com.duova.app.crypto.DuovaCrypto
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class DuovaPrefs(context: Context) {
    private val appContext = context.applicationContext
    private val sp: SharedPreferences =
        appContext.getSharedPreferences("duova_prefs", Context.MODE_PRIVATE)
    private val cacheDir = File(appContext.filesDir, "room_cache").apply { mkdirs() }

    @Synchronized
    fun getPlayerId(): String {
        var pid = sp.getString("player_id", "").orEmpty()
        if (pid.isBlank()) {
            val chars = "abcdefghijklmnopqrstuvwxyz0123456789"
            val bytes = DuovaCrypto.randBytes(10)
            pid = "p_" + buildString {
                for (b in bytes) append(chars[(b.toInt() and 0xFF) % chars.length])
            }
            sp.edit().putString("player_id", pid).apply()
        }
        return pid
    }

    @Synchronized
    fun getPlayerSecret(): String {
        var sec = sp.getString("player_secret", "").orEmpty()
        if (sec.length < 24) {
            sec = DuovaCrypto.generateSecret()
            sp.edit().putString("player_secret", sec).apply()
        }
        return sec
    }

    fun setCredentials(pid: String, secret: String) {
        sp.edit()
            .putString("player_id", pid)
            .putString("player_secret", secret)
            .apply()
    }

    fun getName(): String = sp.getString("player_name", "").orEmpty()
    fun setName(name: String) {
        sp.edit().putString("player_name", name.trim().take(20)).apply()
    }

    fun getPinHash(): String = sp.getString("pin_hash", "").orEmpty()
    fun setPinHash(hash: String) {
        sp.edit().putString("pin_hash", hash).apply()
    }

    fun isDiscreetPush(): Boolean = sp.getBoolean("discreet_push", false)
    fun setDiscreetPush(enabled: Boolean) {
        sp.edit().putBoolean("discreet_push", enabled).apply()
    }

    fun isNotificationsEnabled(): Boolean = sp.getBoolean("notifications_enabled", true)
    fun setNotificationsEnabled(enabled: Boolean) {
        sp.edit().putBoolean("notifications_enabled", enabled).apply()
    }

    fun hasRequestedStartupPermissions(): Boolean = sp.getBoolean("startup_permissions_requested", false)
    fun setStartupPermissionsRequested(requested: Boolean) {
        sp.edit().putBoolean("startup_permissions_requested", requested).apply()
    }

    fun isLiveServiceEnabled(): Boolean = sp.getBoolean("live_service_enabled", false)
    fun setLiveServiceEnabled(enabled: Boolean) {
        sp.edit().putBoolean("live_service_enabled", enabled).apply()
    }

    fun getFcmToken(): String = sp.getString("fcm_token", "").orEmpty()
    fun setFcmToken(token: String) {
        sp.edit().putString("fcm_token", token.trim()).apply()
    }

    fun getServerUrl(): String {
        val raw = sp.getString("server_url", "").orEmpty().trim().trimEnd('/')
        if (raw.isBlank() || raw.equals("https://duova.onrender.com", ignoreCase = true)) {
            val def = BuildConfig.DEFAULT_SERVER_URL.trimEnd('/')
            if (raw.isNotBlank() && !def.equals(raw, ignoreCase = true)) {
                sp.edit().putString("server_url", def).apply()
            }
            return def
        }
        return raw
    }

    fun setServerUrl(url: String) {
        sp.edit().putString("server_url", url.trim().trimEnd('/')).apply()
    }

    fun getOtaBuild(): String = sp.getString("ota_build", "").orEmpty().trim()
    fun setOtaBuild(build: String) {
        sp.edit().putString("ota_build", build.trim()).apply()
    }

    fun getWidgetJson(): String = sp.getString("widget_json", "").orEmpty()
    fun setWidgetJson(json: String) {
        sp.edit().putString("widget_json", json.take(2048)).apply()
    }

    @Synchronized
    fun appendNotifLine(roomCode: String, sender: String, text: String): JSONArray {
        val clean = roomCode.trim().uppercase()
        val key = "notif_grp_$clean"
        val arr = getNotifLines(clean)
        arr.put(
            JSONObject()
                .put("s", sender.take(40))
                .put("t", text.take(180))
                .put("ts", System.currentTimeMillis())
        )
        val trimmed = JSONArray()
        val start = (arr.length() - 5).coerceAtLeast(0)
        for (i in start until arr.length()) {
            trimmed.put(arr.get(i))
        }
        sp.edit().putString(key, trimmed.toString()).apply()
        return trimmed
    }

    @Synchronized
    fun getNotifLines(roomCode: String): JSONArray {
        val clean = roomCode.trim().uppercase()
        val raw = sp.getString("notif_grp_$clean", "[]").orEmpty()
        return runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
    }

    @Synchronized
    fun clearNotifLines(roomCode: String) {
        val clean = roomCode.trim().uppercase()
        sp.edit().remove("notif_grp_$clean").apply()
    }

    @Synchronized
    fun getActiveNotifRooms(): List<String> {
        return sp.all.keys
            .filter { it.startsWith("notif_grp_") }
            .map { it.removePrefix("notif_grp_") }
            .filter { Regex("^[A-Z0-9]{5}$").matches(it) }
    }

    @Synchronized
    fun getRooms(): List<String> {
        val raw = sp.getString("rooms_json", "[]").orEmpty()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val code = arr.optString(i).uppercase().trim()
                    if (Regex("^[A-Z0-9]{5}$").matches(code) && code !in this) add(code)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun rememberRoom(code: String) {
        val clean = code.uppercase().trim()
        if (!Regex("^[A-Z0-9]{5}$").matches(clean)) return
        val next = listOf(clean) + getRooms().filterNot { it == clean }
        val arr = JSONArray()
        next.take(20).forEach { arr.put(it) }
        sp.edit().putString("rooms_json", arr.toString()).apply()
    }

    @Synchronized
    fun forgetRoom(code: String) {
        val clean = code.uppercase().trim()
        val next = getRooms().filterNot { it == clean }
        val arr = JSONArray()
        next.forEach { arr.put(it) }
        sp.edit()
            .putString("rooms_json", arr.toString())
            .remove("rkey_$clean")
            .remove("last_notif_$clean")
            .apply()
        try {
            File(cacheDir, "$clean.json").delete()
        } catch (_: Exception) {
        }
    }

    fun getRoomKey(code: String): String =
        sp.getString("rkey_${code.uppercase().trim()}", "").orEmpty()

    fun setRoomKey(code: String, key: String) {
        val clean = code.uppercase().trim()
        if (clean.isNotBlank() && key.isNotBlank()) {
            sp.edit().putString("rkey_$clean", key.trim()).apply()
        }
    }

    fun getLastNotifiedMsgId(code: String): String =
        sp.getString("last_notif_${code.uppercase().trim()}", "").orEmpty()

    fun setLastNotifiedMsgId(code: String, msgId: String) {
        val clean = code.uppercase().trim()
        if (clean.isNotBlank() && msgId.isNotBlank()) {
            sp.edit().putString("last_notif_$clean", msgId).apply()
        }
    }

    fun getCachedRoom(code: String): JSONObject? {
        val clean = code.uppercase().trim()
        if (!Regex("^[A-Z0-9]{5}$").matches(clean)) return null
        val f = File(cacheDir, "$clean.json")
        if (!f.exists()) return null
        return try {
            JSONObject(f.readText(Charsets.UTF_8))
        } catch (_: Exception) {
            null
        }
    }

    fun saveCachedRoom(code: String, state: JSONObject) {
        val clean = code.uppercase().trim()
        if (!Regex("^[A-Z0-9]{5}$").matches(clean)) return
        try {
            val tmp = File(cacheDir, "$clean.tmp")
            val target = File(cacheDir, "$clean.json")
            tmp.writeText(state.toString(), Charsets.UTF_8)
            if (!tmp.renameTo(target)) {
                target.writeText(state.toString(), Charsets.UTF_8)
                tmp.delete()
            }
        } catch (_: Exception) {
        }
    }
}
