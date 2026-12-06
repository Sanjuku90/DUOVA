package com.duova.app.crypto

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

object DuovaCrypto {
    private val rng = SecureRandom()
    private val LAST_MSG_KINDS = setOf(
        "m", "card", "quiz", "decide", "ludo", "pool", "mirror", "blackcard", "capsule", "quest"
    )

    fun b64uEnc(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    fun b64uDec(str: String): ByteArray =
        Base64.decode(str, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    fun b64Enc(bytes: ByteArray): String =
        Base64.encodeToString(bytes, Base64.NO_WRAP)

    fun b64Dec(str: String): ByteArray =
        Base64.decode(str, Base64.DEFAULT)

    fun randBytes(count: Int): ByteArray = ByteArray(count).also { rng.nextBytes(it) }

    fun generateSecret(): String = b64uEnc(randBytes(32))

    fun generateRoomKey(): String = b64uEnc(randBytes(16))

    fun generateMsgId(): String {
        val chars = "abcdefghijklmnopqrstuvwxyz0123456789"
        val b = randBytes(7)
        return buildString {
            for (byte in b) {
                append(chars[(byte.toInt() and 0xFF) % chars.length])
            }
        }
    }

    fun generateTransferPassword(): String {
        val chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val b = randBytes(6)
        return buildString {
            for (byte in b) {
                append(chars[(byte.toInt() and 0xFF) % chars.length])
            }
        }
    }

    fun deriveJoinToken(rkey: String): String {
        if (rkey.isBlank()) return ""
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(("duova-join:$rkey").toByteArray(Charsets.UTF_8))
        return b64uEnc(digest)
    }

    private fun deriveE2eeKey(rkey: String): SecretKeySpec {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(("duova-e2ee:$rkey").toByteArray(Charsets.UTF_8))
        return SecretKeySpec(digest, "AES")
    }

    fun encryptRoomState(g: JSONObject, rkey: String?): JSONObject {
        if (rkey.isNullOrBlank()) return g
        val key = deriveE2eeKey(rkey)
        val iv = randBytes(12)

        val playersArr = g.optJSONArray("players") ?: JSONArray()
        val maxPlayers = g.optInt("maxPlayers", 2)
            .coerceAtLeast(playersArr.length().coerceAtLeast(2))
            .coerceAtMost(10)

        val payload = JSONObject()
        payload.put("maxPlayers", maxPlayers)
        val keys = g.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k != "rev" && k != "players" && k != "host" && k != "maxPlayers" && k != "cipher" && !k.startsWith("_")) {
                payload.put(k, g.get(k))
            }
        }

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        val ct = cipher.doFinal(payload.toString().toByteArray(Charsets.UTF_8))

        val msgs = g.optJSONArray("msgs") ?: JSONArray()
        var lastMsg: JSONObject? = null
        for (i in msgs.length() - 1 downTo 0) {
            val item = msgs.optJSONObject(i) ?: continue
            if (item.optString("k") in LAST_MSG_KINDS) {
                lastMsg = item
                break
            }
        }

        val cipherObj = JSONObject()
            .put("v", 1)
            .put("iv", b64Enc(iv))
            .put("ct", b64Enc(ct))

        if (lastMsg != null) {
            val k = lastMsg.optString("k")
            val lastKind = when (k) {
                "m" -> "m"
                "card" -> if (lastMsg.optBoolean("duel", false)) "duel" else "card"
                "decide" -> "card"
                else -> k
            }
            val lastId = lastMsg.optString("id").take(32)
            val lastBy = lastMsg.optString("by").take(64)
            if (lastId.isNotEmpty()) cipherObj.put("lastId", lastId)
            if (lastBy.isNotEmpty()) cipherObj.put("lastBy", lastBy)
            cipherObj.put("lastKind", lastKind)
        }

        return JSONObject()
            .put("rev", g.optInt("rev", 0))
            .put("players", playersArr)
            .put("maxPlayers", maxPlayers)
            .put("host", g.optString("host"))
            .put("cipher", cipherObj)
    }

    fun decryptRoomState(s: JSONObject, rkey: String?): JSONObject {
        val cipherObj = s.optJSONObject("cipher") ?: return s
        if (rkey.isNullOrBlank()) {
            throw IllegalStateException("Clé secrète requise pour déchiffrer ce duo.")
        }
        val key = deriveE2eeKey(rkey)
        val iv = b64Dec(cipherObj.getString("iv"))
        val ct = b64Dec(cipherObj.getString("ct"))
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        val pt = cipher.doFinal(ct)
        val dec = JSONObject(String(pt, Charsets.UTF_8))

        val merged = JSONObject()
        merged.put("rev", s.optInt("rev", 0))
        merged.put("players", s.optJSONArray("players") ?: JSONArray())
        val topMax = s.optInt("maxPlayers", 0)
        val decMax = dec.optInt("maxPlayers", 0)
        merged.put("maxPlayers", (if (topMax > 0) topMax else if (decMax > 0) decMax else 2).coerceIn(2, 10))
        if (s.has("host")) merged.put("host", s.optString("host"))
        val decKeys = dec.keys()
        while (decKeys.hasNext()) {
            val k = decKeys.next()
            merged.put(k, dec.get(k))
        }
        return merged
    }

    fun deriveTransferAuth(pass: String): String {
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(
            ("duova-tr-auth:$pass").toCharArray(),
            "duova-tr-auth-v1".toByteArray(Charsets.UTF_8),
            100_000,
            256
        )
        val bits = factory.generateSecret(spec).encoded
        return b64Enc(bits)
    }

    fun encryptTransferBundle(pass: String, dataObj: JSONObject): Pair<JSONObject, String> {
        val salt = randBytes(16)
        val iv = randBytes(12)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(("duova-tr:$pass").toCharArray(), salt, 100_000, 256)
        val aesKey = SecretKeySpec(factory.generateSecret(spec).encoded, "AES")

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, aesKey, GCMParameterSpec(128, iv))
        val ct = cipher.doFinal(dataObj.toString().toByteArray(Charsets.UTF_8))

        val blob = JSONObject()
            .put("v", 1)
            .put("salt", b64Enc(salt))
            .put("iv", b64Enc(iv))
            .put("ct", b64Enc(ct))
        val auth = deriveTransferAuth(pass)
        return blob to auth
    }

    fun decryptTransferBundle(pass: String, blob: JSONObject): JSONObject {
        val salt = b64Dec(blob.getString("salt"))
        val iv = b64Dec(blob.getString("iv"))
        val ct = b64Dec(blob.getString("ct"))
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(("duova-tr:$pass").toCharArray(), salt, 100_000, 256)
        val aesKey = SecretKeySpec(factory.generateSecret(spec).encoded, "AES")

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, aesKey, GCMParameterSpec(128, iv))
        val pt = cipher.doFinal(ct)
        return JSONObject(String(pt, Charsets.UTF_8))
    }

    fun makePinHash(pin: String): String {
        val salt = randBytes(16)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(("duova:$pin").toCharArray(), salt, 100_000, 256)
        val bits = factory.generateSecret(spec).encoded
        return "pbkdf2\$${salt.toHex()}\$${bits.toHex()}"
    }

    fun checkPinHash(pin: String, stored: String): Boolean {
        if (stored.isBlank()) return false
        if (stored.startsWith("pbkdf2$")) {
            val parts = stored.split("$")
            if (parts.size != 3) return false
            val salt = parts[1].hexToBytes()
            val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            val spec = PBEKeySpec(("duova:$pin").toCharArray(), salt, 100_000, 256)
            val bits = factory.generateSecret(spec).encoded
            return bits.toHex() == parts[2]
        }
        // Legacy FNV-1a fallback if imported
        var h = 2166136261u
        for (ch in "duova:$pin") {
            h = (h xor ch.code.toUInt()) * 16777619u
        }
        return h.toString(16) == stored
    }

    data class InviteParsed(val code: String, val key: String)

    fun parseInviteInput(raw: String): InviteParsed {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return InviteParsed("", "")
        val embeddedUrl = Regex("(?:https?://|duova://)[^\\s<>\"']+", RegexOption.IGNORE_CASE)
            .find(trimmed)?.value
        val candidate = (embeddedUrl ?: trimmed).replace(Regex("[),.;!?]+$"), "").trim()
        val keyRegex = Regex("^[A-Za-z0-9_-]{8,128}$")
        fun cleanKey(k: String?): String =
            if (!k.isNullOrBlank() && keyRegex.matches(k.trim())) k.trim() else ""

        val hashIdx = candidate.indexOf('#')
        val mainPart = if (hashIdx >= 0) candidate.substring(0, hashIdx) else candidate
        val rawHash = if (hashIdx >= 0) candidate.substring(hashIdx + 1).trim() else ""
        val keyParam = Regex("[?&]key=([A-Za-z0-9_-]{8,128})", RegexOption.IGNORE_CASE)
            .find(mainPart)?.groupValues?.get(1)

        val hashPair = Regex("^([A-Za-z0-9]{5})(?:\\.([A-Za-z0-9_-]{8,128}))?$").find(rawHash)
        if (hashPair != null) {
            return InviteParsed(
                hashPair.groupValues[1].uppercase(),
                hashPair.groupValues[2].ifEmpty { cleanKey(keyParam) }
            )
        }

        val joinMatch = Regex("[?&](?:join|code)=([A-Za-z0-9]{5})", RegexOption.IGNORE_CASE).find(mainPart)
        if (joinMatch != null) {
            return InviteParsed(
                joinMatch.groupValues[1].uppercase(),
                cleanKey(rawHash).ifEmpty { cleanKey(keyParam) }
            )
        }

        val pathMatch = Regex("/join/([A-Za-z0-9]{5})(?:[/?#]|$)", RegexOption.IGNORE_CASE).find(mainPart)
        if (pathMatch != null) {
            return InviteParsed(
                pathMatch.groupValues[1].uppercase(),
                cleanKey(rawHash).ifEmpty { cleanKey(keyParam) }
            )
        }

        val directPair = Regex("^#?([A-Za-z0-9]{5})(?:[.:]([A-Za-z0-9_-]{8,128}))?$").find(candidate)
        if (directPair != null) {
            return InviteParsed(directPair.groupValues[1].uppercase(), directPair.groupValues[2])
        }

        val bare = trimmed.uppercase().replace(Regex("[^A-Z0-9]"), "")
        return if (bare.length == 5) InviteParsed(bare, cleanKey(rawHash)) else InviteParsed("", cleanKey(rawHash))
    }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }

    private fun String.hexToBytes(): ByteArray {
        val clean = this
        val out = ByteArray(clean.length / 2)
        for (i in out.indices) {
            out[i] = clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }
}
