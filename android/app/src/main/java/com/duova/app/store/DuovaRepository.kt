package com.duova.app.store

import com.duova.app.crypto.DuovaCrypto
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class DuovaRepository(
    private val prefs: DuovaPrefs,
    private val api: DuovaApi
) {
    private val roomMutex = Mutex()

    companion object {
        val NOTIFIABLE_KINDS = setOf(
            "m", "card", "quiz", "decide", "ludo", "pool", "mirror", "blackcard", "capsule", "quest"
        )

        fun hasPlayer(g: JSONObject, pid: String): Boolean {
            val players = g.optJSONArray("players") ?: return false
            for (i in 0 until players.length()) {
                if (players.optJSONObject(i)?.optString("id") == pid) return true
            }
            return false
        }

        fun findPlayerName(g: JSONObject, pid: String): String {
            val players = g.optJSONArray("players") ?: return ""
            for (i in 0 until players.length()) {
                val p = players.optJSONObject(i) ?: continue
                if (p.optString("id") == pid) return p.optString("name")
            }
            return ""
        }

        fun otherName(g: JSONObject, myId: String): String {
            val players = g.optJSONArray("players") ?: return "Ton duo"
            for (i in 0 until players.length()) {
                val p = players.optJSONObject(i) ?: continue
                if (p.optString("id") != myId) return p.optString("name").ifBlank { "Ton duo" }
            }
            return "En attente…"
        }

        fun msgPreview(m: JSONObject): String {
            return when (m.optString("k")) {
                "m" -> when {
                    m.optString("video").isNotBlank() ->
                        if (m.optBoolean("once")) "Capsule vidéo éphémère" else "Capsule vidéo"
                    m.optString("img").isNotBlank() || (m.optBoolean("once") && m.optString("kind") == "img") ->
                        if (m.optBoolean("once")) "Photo vue unique" else (m.optString("t").ifBlank { "Photo" })
                    m.optString("audio").isNotBlank() -> "Message vocal"
                    else -> m.optString("t")
                }
                "card" -> {
                    val lbl = when (m.optString("type")) {
                        "action" -> "Défi"
                        "prefer" -> "Tu préfères"
                        else -> "Question"
                    }
                    "$lbl : ${m.optString("t")}"
                }
                "quiz" -> "Quiz « Qui me connaît ? »"
                "mirror" -> "Le Miroir"
                "blackcard" -> "Carte Noire"
                "capsule" -> "Capsule temporelle"
                "quest" -> "Quête IRL"
                "ludo" -> "Tour de Ludo"
                "pool" -> "Tour de 8-Ball Pool"
                else -> m.optString("t")
            }
        }
    }

    fun ensureShape(g: JSONObject): JSONObject {
        if (!g.has("players") || g.optJSONArray("players") == null) g.put("players", JSONArray())
        if (!g.has("msgs") || g.optJSONArray("msgs") == null) g.put("msgs", JSONArray())
        if (!g.has("streak") || g.optJSONObject("streak") == null) {
            g.put("streak", JSONObject().put("n", 0).put("best", 0).put("last", "").put("day", "").put("done", JSONObject()))
        }
        if (!g.has("custom") || g.optJSONObject("custom") == null) {
            g.put("custom", JSONObject().put("action", JSONArray()).put("verite", JSONArray()))
        }
        if (!g.has("seen") || g.optJSONArray("seen") == null) g.put("seen", JSONArray())
        if (!g.has("stats") || g.optJSONObject("stats") == null) {
            g.put("stats", JSONObject().put("done", 0).put("passed", 0).put("refused", 0).put("actions", 0).put("verites", 0).put("prefers", 0).put("byPlayer", JSONObject()))
        }
        if (!g.has("moments") || g.optJSONArray("moments") == null) g.put("moments", JSONArray())
        if (!g.has("history") || g.optJSONArray("history") == null) g.put("history", JSONArray())
        if (!g.has("wishlist") || g.optJSONArray("wishlist") == null) g.put("wishlist", JSONArray())
        if (!g.has("dates") || g.optJSONArray("dates") == null) g.put("dates", JSONArray())
        if (!g.has("goals") || g.optJSONArray("goals") == null) g.put("goals", JSONArray())
        return g
    }

    private fun baseGame(hostName: String, duoName: String, relation: String): JSONObject {
        val pid = prefs.getPlayerId()
        return JSONObject()
            .put("rev", 1)
            .put("players", JSONArray().put(JSONObject().put("id", pid).put("name", hostName)))
            .put("host", pid)
            .put("relation", relation.ifBlank { "couple" })
            .put("duoName", duoName.trim().take(40))
            .put("msgs", JSONArray())
            .put("game", JSONObject.NULL)
            .put("streak", JSONObject().put("n", 0).put("best", 0).put("last", "").put("day", "").put("done", JSONObject()))
            .put("custom", JSONObject().put("action", JSONArray()).put("verite", JSONArray()))
            .put("seen", JSONArray())
            .put("stats", JSONObject().put("done", 0).put("passed", 0).put("refused", 0).put("actions", 0).put("verites", 0).put("prefers", 0).put("byPlayer", JSONObject()))
            .put("moments", JSONArray())
            .put("history", JSONArray())
            .put("wishlist", JSONArray())
            .put("dates", JSONArray())
            .put("goals", JSONArray())
    }

    fun postMessage(g: JSONObject, msg: JSONObject) {
        val msgs = g.optJSONArray("msgs") ?: JSONArray().also { g.put("msgs", it) }
        msgs.put(msg)
        while (msgs.length() > 130) {
            msgs.remove(0)
        }
    }

    fun credit(g: JSONObject, pid: String) {
        val streak = g.optJSONObject("streak") ?: JSONObject().also { g.put("streak", it) }
        val sdf = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        val today = sdf.format(Date())
        val yest = sdf.format(Date(System.currentTimeMillis() - 86_400_000L))
        if (streak.optString("day") != today) {
            streak.put("day", today)
            streak.put("done", JSONObject())
        }
        val done = streak.optJSONObject("done") ?: JSONObject().also { streak.put("done", it) }
        done.put(pid, true)
        if (streak.optString("last") != today && done.length() >= 2) {
            val n = if (streak.optString("last") == yest) streak.optInt("n", 0) + 1 else 1
            streak.put("n", n)
            if (n > streak.optInt("best", 0)) streak.put("best", n)
            streak.put("last", today)
        }
    }

    suspend fun getRoomDecrypted(code: String): Pair<JSONObject?, JSONObject?> {
        val clean = code.uppercase().trim()
        val rkey = prefs.getRoomKey(clean)
        val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""
        return try {
            val res = api.getRoom(clean, tok)
            val rawState = res.optJSONObject("state") ?: return null to null
            val dec = ensureShape(DuovaCrypto.decryptRoomState(rawState, rkey))
            prefs.saveCachedRoom(clean, dec)
            dec to res.optJSONObject("presence")
        } catch (e: ApiException) {
            if (e.status == 404) null to null else throw e
        }
    }

    suspend fun restoreRoom(code: String, localState: JSONObject): JSONObject? {
        val clean = code.uppercase().trim()
        val rkey = prefs.getRoomKey(clean)
        if (rkey.isBlank()) return null
        val tok = DuovaCrypto.deriveJoinToken(rkey)
        val enc = DuovaCrypto.encryptRoomState(localState, rkey)
        val res = api.restoreRoom(clean, enc, tok)
        val raw = res.optJSONObject("state") ?: return null
        val dec = ensureShape(DuovaCrypto.decryptRoomState(raw, rkey))
        prefs.saveCachedRoom(clean, dec)
        return dec
    }

    suspend fun mutateRoom(
        code: String,
        cachedState: JSONObject?,
        mutator: (JSONObject) -> Boolean
    ): JSONObject? = roomMutex.withLock {
        val clean = code.uppercase().trim()
        val rkey = prefs.getRoomKey(clean)
        val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""

        var baseState = cachedState?.let { ensureShape(JSONObject(it.toString())) }
            ?: getRoomDecrypted(clean).first

        for (attempt in 0 until 4) {
            val candidate = baseState?.let { JSONObject(it.toString()) } ?: getRoomDecrypted(clean).first
                ?: return@withLock null
            val prevRev = candidate.optInt("rev", 0)
            val shouldCommit = mutator(candidate)
            if (!shouldCommit) return@withLock candidate
            candidate.put("rev", prevRev + 1)
            val payload = DuovaCrypto.encryptRoomState(candidate, rkey)
            try {
                api.putRoom(clean, prevRev, payload, tok)
                prefs.saveCachedRoom(clean, candidate)
                return@withLock candidate
            } catch (e: ApiException) {
                if (e.conflict && attempt < 3) {
                    baseState = getRoomDecrypted(clean).first
                    continue
                }
                throw e
            }
        }
        return@withLock null
    }

    suspend fun createRoom(duoName: String, relation: String): String {
        val name = prefs.getName().ifBlank { throw IllegalStateException("Prénom requis.") }
        val chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val rkey = DuovaCrypto.generateRoomKey()
        val tok = DuovaCrypto.deriveJoinToken(rkey)

        for (attempt in 0 until 5) {
            val bytes = DuovaCrypto.randBytes(5)
            val code = buildString {
                for (b in bytes) append(chars[(b.toInt() and 0xFF) % chars.length])
            }
            val g = baseGame(name, duoName, relation)
            val enc = DuovaCrypto.encryptRoomState(g, rkey)
            try {
                api.createRoom(code, enc, tok)
                prefs.setRoomKey(code, rkey)
                prefs.rememberRoom(code)
                prefs.saveCachedRoom(code, g)
                syncSingleRoomFcm(code, tok)
                return code
            } catch (e: ApiException) {
                if (e.status == 409 && attempt < 4) continue
                throw e
            }
        }
        throw IllegalStateException("Impossible de créer le salon.")
    }

    suspend fun joinByInvite(rawInput: String): Pair<String, JSONObject> {
        val parsed = DuovaCrypto.parseInviteInput(rawInput)
        val code = parsed.code
        if (code.length != 5) throw IllegalArgumentException("Code ou lien d'invitation invalide.")
        val rkey = parsed.key.ifBlank { prefs.getRoomKey(code) }
        val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""

        val res = api.getRoom(code, tok)
        val rawState = res.optJSONObject("state") ?: throw IllegalStateException("Salon introuvable.")
        val dec = ensureShape(DuovaCrypto.decryptRoomState(rawState, rkey))
        val myId = prefs.getPlayerId()
        val myName = prefs.getName().ifBlank { "Moi" }

        val finalState = if (!hasPlayer(dec, myId)) {
            val players = dec.optJSONArray("players") ?: JSONArray().also { dec.put("players", it) }
            val maxPlayers = dec.optInt("maxPlayers", 2).coerceIn(2, 10)
            if (players.length() >= maxPlayers) {
                throw IllegalStateException(
                    if (maxPlayers > 2) "Ce groupe est déjà complet ($maxPlayers/$maxPlayers)."
                    else "Ce duo est déjà complet."
                )
            }
            if (rkey.isNotBlank()) prefs.setRoomKey(code, rkey)
            val prevRev = dec.optInt("rev", 0)
            players.put(JSONObject().put("id", myId).put("name", myName))
            postMessage(
                dec,
                JSONObject()
                    .put("id", DuovaCrypto.generateMsgId())
                    .put("ts", System.currentTimeMillis())
                    .put("k", "sys")
                    .put("t", if (maxPlayers > 2) "$myName a rejoint le salon." else "$myName a rejoint le duo")
            )
            dec.put("rev", prevRev + 1)
            val enc = DuovaCrypto.encryptRoomState(dec, rkey)
            api.putRoom(code, prevRev, enc, tok)
            dec
        } else {
            if (rkey.isNotBlank()) prefs.setRoomKey(code, rkey)
            dec
        }

        prefs.rememberRoom(code)
        prefs.saveCachedRoom(code, finalState)
        syncSingleRoomFcm(code, tok)
        return code to finalState
    }

    suspend fun generateTransferCode(): String {
        val pass = DuovaCrypto.generateTransferPassword()
        val rooms = prefs.getRooms()
        val rkeys = JSONObject()
        rooms.forEach { c ->
            val k = prefs.getRoomKey(c)
            if (k.isNotBlank()) rkeys.put(c, k)
        }
        val dataObj = JSONObject()
            .put("id", prefs.getPlayerId())
            .put("secret", prefs.getPlayerSecret())
            .put("name", prefs.getName())
            .put("rooms", JSONArray(rooms))
            .put("rkeys", rkeys)
        val (blob, auth) = DuovaCrypto.encryptTransferBundle(pass, dataObj)
        val serverCode = api.createTransfer(blob, auth)
        return "$serverCode-$pass"
    }

    suspend fun claimTransferCode(rawCode: String): Int {
        val clean = rawCode.uppercase().replace(Regex("[^A-Z0-9]"), "")
        if (clean.length != 12) throw IllegalArgumentException("Code à 12 caractères requis.")
        val serverCode = clean.substring(0, 6)
        val pass = clean.substring(6, 12)
        val auth = DuovaCrypto.deriveTransferAuth(pass)
        val res = api.claimTransfer(serverCode, auth)
        val blob = res.optJSONObject("blob") ?: throw IllegalStateException("Profil introuvable.")
        val data = DuovaCrypto.decryptTransferBundle(pass, blob)

        val pid = data.optString("id")
        val sec = data.optString("secret")
        if (pid.isBlank() || sec.length < 24) throw IllegalStateException("Profil transféré invalide.")
        prefs.setCredentials(pid, sec)
        val name = data.optString("name")
        if (name.isNotBlank()) prefs.setName(name)

        val rkeys = data.optJSONObject("rkeys")
        val roomsArr = data.optJSONArray("rooms") ?: JSONArray()
        var count = 0
        for (i in 0 until roomsArr.length()) {
            val code = roomsArr.optString(i).uppercase().trim()
            if (Regex("^[A-Z0-9]{5}$").matches(code)) {
                prefs.rememberRoom(code)
                val rk = rkeys?.optString(code).orEmpty()
                if (rk.isNotBlank()) prefs.setRoomKey(code, rk)
                count++
            }
        }
        val fcmToken = prefs.getFcmToken()
        if (fcmToken.isNotBlank() && prefs.isNotificationsEnabled()) {
            syncFcmForAllRooms(fcmToken)
        }
        return count
    }

    fun inviteUrl(code: String): String {
        val clean = code.uppercase().trim()
        val rkey = prefs.getRoomKey(clean)
        val base = prefs.getServerUrl().trimEnd('/')
        return if (rkey.isNotBlank()) "$base/#$clean.$rkey" else "$base/#$clean"
    }

    private suspend fun syncSingleRoomFcm(code: String, joinToken: String = "") {
        val token = prefs.getFcmToken()
        if (token.isBlank() || !prefs.isNotificationsEnabled()) return
        try {
            api.registerFcm(code, token, prefs.isDiscreetPush(), joinToken)
        } catch (_: Exception) {
        }
    }

    suspend fun syncFcmForAllRooms(token: String) {
        if (token.isBlank()) return
        prefs.setFcmToken(token)
        if (!prefs.isNotificationsEnabled()) return
        val discreet = prefs.isDiscreetPush()
        for (code in prefs.getRooms()) {
            try {
                val rkey = prefs.getRoomKey(code)
                val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""
                api.registerFcm(code, token, discreet, tok)
            } catch (_: Exception) {
            }
        }
    }

    suspend fun unregisterFcmForAllRooms(token: String) {
        if (token.isBlank()) return
        for (code in prefs.getRooms()) {
            try {
                val rkey = prefs.getRoomKey(code)
                val tok = if (rkey.isNotBlank()) DuovaCrypto.deriveJoinToken(rkey) else ""
                api.unregisterFcm(code, token, tok)
            } catch (_: Exception) {
            }
        }
    }
}
