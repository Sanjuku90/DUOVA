package com.duova.app.store

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSource
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class ApiException(
    override val message: String,
    val status: Int = 0,
    val conflict: Boolean = false,
    val deleted: Boolean = false,
    val expired: Boolean = false
) : Exception(message)

sealed class SseEvent {
    data class State(val state: JSONObject) : SseEvent()
    data class Presence(val pid: String, val status: String, val ts: Long) : SseEvent()
    data class PresenceSnapshot(val map: JSONObject) : SseEvent()
    data class Pulse(val pid: String, val ts: Long) : SseEvent()
    data class Deleted(val expired: Boolean) : SseEvent()
    data object Expiration : SseEvent()
}

class DuovaApi(private val prefs: DuovaPrefs) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    private val sseClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS)
        .build()

    private fun baseUrl(): String = prefs.getServerUrl()

    private fun Request.Builder.addAuthHeaders(joinToken: String = ""): Request.Builder {
        header("X-Duova-Pid", prefs.getPlayerId())
        header("X-Duova-Secret", prefs.getPlayerSecret())
        if (joinToken.isNotBlank()) {
            header("X-Duova-Join", joinToken)
        }
        return this
    }

    private suspend fun executeJson(req: Request): JSONObject = withContext(Dispatchers.IO) {
        client.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            val obj = try {
                if (raw.isNotBlank()) JSONObject(raw) else JSONObject()
            } catch (_: Exception) {
                JSONObject()
            }
            if (!res.isSuccessful) {
                val msg = obj.optString("error").ifBlank { "Erreur réseau (${res.code})" }
                throw ApiException(
                    message = msg,
                    status = res.code,
                    conflict = res.code == 409 || obj.optBoolean("conflict", false),
                    deleted = res.code == 410 || obj.optBoolean("deleted", false),
                    expired = obj.optBoolean("expired", false)
                )
            }
            obj
        }
    }

    suspend fun getRoom(code: String, joinToken: String = ""): JSONObject {
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}")
            .get()
            .addAuthHeaders(joinToken)
            .build()
        return executeJson(req)
    }

    suspend fun createRoom(code: String, state: JSONObject, joinToken: String = ""): JSONObject {
        val body = JSONObject().put("code", code.uppercase()).put("state", state)
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms")
            .post(body.toString().toRequestBody(jsonType))
            .addAuthHeaders(joinToken)
            .build()
        return executeJson(req)
    }

    suspend fun restoreRoom(code: String, state: JSONObject, joinToken: String): JSONObject {
        val body = JSONObject().put("code", code.uppercase()).put("state", state)
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/restore")
            .post(body.toString().toRequestBody(jsonType))
            .addAuthHeaders(joinToken)
            .build()
        return executeJson(req)
    }

    suspend fun putRoom(code: String, rev: Int, state: JSONObject, joinToken: String = ""): JSONObject {
        val body = JSONObject().put("rev", rev).put("state", state)
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}")
            .put(body.toString().toRequestBody(jsonType))
            .addAuthHeaders(joinToken)
            .build()
        return executeJson(req)
    }

    suspend fun deleteRoom(code: String) {
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}")
            .delete()
            .addAuthHeaders()
            .build()
        executeJson(req)
    }

    suspend fun sendPresence(code: String, status: String) {
        val body = JSONObject().put("pid", prefs.getPlayerId()).put("status", status)
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}/presence")
            .post(body.toString().toRequestBody(jsonType))
            .addAuthHeaders()
            .build()
        try {
            executeJson(req)
        } catch (_: Exception) {
        }
    }

    suspend fun getSseTicket(code: String, joinToken: String = ""): String {
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}/sse-token")
            .post("{}".toRequestBody(jsonType))
            .addAuthHeaders(joinToken)
            .build()
        return executeJson(req).optString("ticket")
    }

    fun openSseStream(
        code: String,
        ticket: String,
        onEvent: (SseEvent) -> Unit,
        onError: () -> Unit
    ): () -> Unit {
        val encodedTicket = URLEncoder.encode(ticket, "UTF-8")
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}/events?t=$encodedTicket")
            .header("Accept", "text/event-stream")
            .get()
            .build()
        val call = sseClient.newCall(req)
        call.enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: IOException) {
                if (!call.isCanceled()) onError()
            }

            override fun onResponse(call: okhttp3.Call, response: Response) {
                response.use { res ->
                    if (!res.isSuccessful) {
                        onError()
                        return
                    }
                    val source: BufferedSource = res.body?.source() ?: run {
                        onError()
                        return
                    }
                    try {
                        var eventName = ""
                        val dataLines = StringBuilder()
                        while (!call.isCanceled()) {
                            val line = source.readUtf8Line() ?: break
                            if (line.isEmpty()) {
                                if (dataLines.isNotEmpty()) {
                                    val raw = dataLines.toString().trim()
                                    dataLines.setLength(0)
                                    if (eventName != "ping" && raw.startsWith("{")) {
                                        parseSsePayload(raw)?.let(onEvent)
                                    }
                                }
                                eventName = ""
                            } else if (line.startsWith("event:")) {
                                eventName = line.substring(6).trim()
                            } else if (line.startsWith("data:")) {
                                if (dataLines.isNotEmpty()) dataLines.append('\n')
                                dataLines.append(line.substring(5).trimStart())
                            }
                        }
                        if (!call.isCanceled()) onError()
                    } catch (_: Exception) {
                        if (!call.isCanceled()) onError()
                    }
                }
            }
        })
        return { call.cancel() }
    }

    private fun parseSsePayload(raw: String): SseEvent? {
        return try {
            val obj = JSONObject(raw)
            when (obj.optString("type")) {
                "state" -> obj.optJSONObject("state")?.let { SseEvent.State(it) }
                "presence" -> SseEvent.Presence(
                    pid = obj.optString("pid"),
                    status = obj.optString("status"),
                    ts = obj.optLong("ts")
                )
                "presence_snapshot" -> obj.optJSONObject("map")?.let { SseEvent.PresenceSnapshot(it) }
                "pulse" -> SseEvent.Pulse(pid = obj.optString("pid"), ts = obj.optLong("ts"))
                "deleted" -> SseEvent.Deleted(expired = obj.optString("reason") == "expired")
                "expiration" -> SseEvent.Expiration
                else -> null
            }
        } catch (_: Exception) {
            null
        }
    }

    suspend fun createTransfer(blob: JSONObject, auth: String): String {
        val body = JSONObject().put("blob", blob).put("auth", auth)
        val req = Request.Builder()
            .url("${baseUrl()}/api/transfer")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        return executeJson(req).optString("code")
    }

    suspend fun claimTransfer(code: String, auth: String): JSONObject {
        val body = JSONObject().put("code", code).put("auth", auth)
        val req = Request.Builder()
            .url("${baseUrl()}/api/transfer/claim")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        return executeJson(req)
    }

    suspend fun getPushConfig(): JSONObject {
        val req = Request.Builder()
            .url("${baseUrl()}/api/push/key")
            .get()
            .build()
        return executeJson(req)
    }

    suspend fun registerFcm(code: String, token: String, discreet: Boolean, joinToken: String = "") {
        val body = JSONObject()
            .put("pid", prefs.getPlayerId())
            .put("token", token)
            .put("discreet", discreet)
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}/fcm")
            .post(body.toString().toRequestBody(jsonType))
            .addAuthHeaders(joinToken)
            .build()
        executeJson(req)
    }

    suspend fun unregisterFcm(code: String, token: String, joinToken: String = "") {
        val body = JSONObject()
            .put("pid", prefs.getPlayerId())
            .put("token", token)
        val req = Request.Builder()
            .url("${baseUrl()}/api/rooms/${code.uppercase()}/fcm")
            .delete(body.toString().toRequestBody(jsonType))
            .addAuthHeaders(joinToken)
            .build()
        executeJson(req)
    }
}
