package com.duova.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.util.Base64
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.duova.app.crypto.DuovaCrypto
import com.duova.app.notifications.DuovaLiveService
import com.duova.app.notifications.DuovaLiveState
import com.duova.app.notifications.DuovaNotifier
import com.duova.app.notifications.DuovaPushRegistrar
import com.duova.app.notifications.DuovaSyncWorker
import com.duova.app.store.DuovaPrefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request

class MainActivity : ComponentActivity() {
    private lateinit var prefs: DuovaPrefs
    private lateinit var rootLayout: FrameLayout
    private lateinit var webView: WebView
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val otaClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()
    private val otaRootDir by lazy { File(filesDir, "ota_cache").apply { mkdirs() } }
    @Volatile
    private var otaSyncInFlight = false
    @Volatile
    private var lastOtaCheckAt = 0L

    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraOutputUri: Uri? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    @Volatile
    private var pendingOpenRoom: String? = null
    @Volatile
    private var pendingSharedMediaJson: String? = null
    private var lastSyncSignature: String = ""

    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            if (!::webView.isInitialized) {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                return
            }
            webView.evaluateJavascript(
                "(function(){try{return window.__duovaAndroidBack?String(window.__duovaAndroidBack()):'none'}catch(e){return 'none'}})()"
            ) { result ->
                val state = result?.trim()?.trim('"')
                if (state == "handled") return@evaluateJavascript
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        }
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            prefs.setNotificationsEnabled(true)
            DuovaNotifier.ensureChannel(applicationContext)
            DuovaPushRegistrar.syncToken(applicationContext)
            DuovaSyncWorker.schedule(applicationContext)
            DuovaLiveService.syncState(applicationContext)
        }
        val status = if (granted || DuovaNotifier.hasNotificationPermission(applicationContext)) {
            "granted"
        } else {
            "denied"
        }
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.__duovaResolveNotifPermission&&window.__duovaResolveNotifPermission('$status')",
                    null
                )
            }
        }
    }

    private val mediaPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val req = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (req != null) {
            val allGranted = results.values.all { it }
            if (allGranted) {
                req.grant(req.resources)
            } else {
                req.deny()
            }
        }
    }

    private val startupPermissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        prefs.setStartupPermissionsRequested(true)
        val notifGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            results[Manifest.permission.POST_NOTIFICATIONS] == true ||
                DuovaNotifier.hasNotificationPermission(applicationContext)
        } else {
            true
        }
        if (notifGranted) {
            prefs.setNotificationsEnabled(true)
            DuovaNotifier.ensureChannel(applicationContext)
            DuovaPushRegistrar.syncToken(applicationContext)
            DuovaSyncWorker.schedule(applicationContext)
            DuovaLiveService.syncState(applicationContext)
        }
        val status = if (notifGranted) "granted" else "denied"
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.__duovaResolveNotifPermission&&window.__duovaResolveNotifPermission('$status')",
                    null
                )
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = pendingFileCallback
        pendingFileCallback = null
        val camUri = pendingCameraOutputUri
        pendingCameraOutputUri = null
        if (callback == null) return@registerForActivityResult

        if (result.resultCode != RESULT_OK) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data
        val uris = mutableListOf<Uri>()
        val clip = data?.clipData
        if (clip != null && clip.itemCount > 0) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else if (data?.data != null) {
            uris.add(data.data!!)
        } else if (camUri != null) {
            uris.add(camUri)
        }
        callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = DuovaPrefs(applicationContext)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        applySystemColors(isDark = true, bgColor = Color.parseColor("#0A0A0B"))

        rootLayout = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0A0A0B"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0A0A0B"))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = true
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(true)
                builtInZoomControls = false
                displayZoomControls = false
                textZoom = 100
            }
            addJavascriptInterface(DuovaJsBridge(), "DuovaNative")
            webViewClient = DuovaWebViewClient()
            webChromeClient = DuovaWebChromeClient()
            setDownloadListener { url, _, _, mimeType, _ ->
                handleWebDownload(url, mimeType)
            }
        }

        rootLayout.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootLayout)
        onBackPressedDispatcher.addCallback(this, backCallback)

        val initialUrl = resolveIntentUrl(intent) ?: "${prefs.getServerUrl()}/"
        extractPendingRoom(intent)?.let { pendingOpenRoom = it }
        handleSharedImageIntent(intent, deliverImmediately = false)
        webView.loadUrl(initialUrl)

        requestAllPermissionsOnLaunchIfNeeded(force = false)
        checkAndSyncOtaBundle(force = true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (handleSharedImageIntent(intent, deliverImmediately = true)) {
            return
        }
        val url = resolveIntentUrl(intent)
        val roomCode = extractPendingRoom(intent)
        if (!url.isNullOrBlank()) {
            val targetHost = Uri.parse(url).host.orEmpty()
            val serverHost = Uri.parse(prefs.getServerUrl()).host.orEmpty()
            if (::webView.isInitialized && targetHost.equals(serverHost, ignoreCase = true)) {
                val quoted = JSONObject.quote(url)
                webView.post {
                    webView.evaluateJavascript(
                        "(function(){if(window.__duovaHandleInviteUrl){window.__duovaHandleInviteUrl($quoted)}else{location.href=$quoted}})()",
                        null
                    )
                }
            } else {
                webView.loadUrl(url)
            }
            return
        }
        if (!roomCode.isNullOrBlank()) {
            pendingOpenRoom = roomCode
            val escaped = JSONObject.quote(roomCode)
            webView.post {
                webView.evaluateJavascript(
                    "window.__duovaOpenRoom&&window.__duovaOpenRoom($escaped)",
                    null
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        backCallback.isEnabled = true
        DuovaLiveState.isAppForeground = true
        if (::webView.isInitialized) {
            webView.onResume()
            webView.evaluateJavascript(
                "window.__duovaResyncFromNative&&window.__duovaResyncFromNative()",
                null
            )
        }
        DuovaPushRegistrar.syncToken(applicationContext)
        checkAndSyncOtaBundle(force = false)
    }

    override fun onPause() {
        DuovaLiveState.isAppForeground = false
        if (::webView.isInitialized) {
            webView.onPause()
        }
        super.onPause()
    }

    override fun onDestroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        pendingWebPermissionRequest?.deny()
        pendingWebPermissionRequest = null
        if (::webView.isInitialized) {
            rootLayout.removeAllViews()
            webView.destroy()
        }
        ioScope.cancel()
        super.onDestroy()
    }

    private fun extractPendingRoom(intent: Intent?): String? {
        val raw = intent?.getStringExtra("room_code")?.trim()?.uppercase().orEmpty()
        return if (Regex("^[A-Z0-9]{5}$").matches(raw)) raw else null
    }

    private fun extractSharedImageUri(intent: Intent?): Uri? {
        if (intent?.action != Intent.ACTION_SEND) return null
        val mime = intent.type.orEmpty()
        if (!mime.startsWith("image/", ignoreCase = true)) return null
        val fromExtra = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        return fromExtra ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
    }

    private fun handleSharedImageIntent(intent: Intent?, deliverImmediately: Boolean): Boolean {
        val uri = extractSharedImageUri(intent) ?: return false
        ioScope.launch {
            val payloadJson = readAndCompressSharedImage(uri) ?: return@launch
            pendingSharedMediaJson = payloadJson
            if (::webView.isInitialized) {
                webView.post {
                    webView.evaluateJavascript(
                        "(function(){try{if(window.__duovaReceiveSharedMedia&&window.__duovaReceiveSharedMedia($payloadJson)){window.DuovaNative&&window.DuovaNative.consumePendingSharedMediaJson&&window.DuovaNative.consumePendingSharedMediaJson()}}catch(e){}})()",
                        null
                    )
                }
            }
        }
        return true
    }

    private fun readAndCompressSharedImage(uri: Uri): String? {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
            val srcW = bounds.outWidth
            val srcH = bounds.outHeight
            if (srcW <= 0 || srcH <= 0) return null

            val maxDim = 1280
            var sample = 1
            while (srcW / sample > maxDim * 2 || srcH / sample > maxDim * 2) {
                sample *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sample }
            val decoded = contentResolver.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, decodeOpts)
            } ?: return null

            val scale = minOf(1f, maxDim.toFloat() / maxOf(decoded.width, decoded.height).toFloat())
            val finalBmp = if (scale < 0.99f) {
                val tw = (decoded.width * scale).toInt().coerceAtLeast(1)
                val th = (decoded.height * scale).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(decoded, tw, th, true).also {
                    if (it !== decoded) decoded.recycle()
                }
            } else {
                decoded
            }

            val out = ByteArrayOutputStream()
            finalBmp.compress(Bitmap.CompressFormat.JPEG, 78, out)
            finalBmp.recycle()
            val bytes = out.toByteArray()
            if (bytes.isEmpty() || bytes.size > 4 * 1024 * 1024) return null
            val dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
            JSONObject()
                .put("dataUrl", dataUrl)
                .put("mime", "image/jpeg")
                .put("name", "photo.jpg")
                .toString()
        } catch (_: Exception) {
            null
        }
    }

    private fun resolveIntentUrl(intent: Intent?): String? {
        val data = intent?.data ?: return null
        val canonicalBase = BuildConfig.DEFAULT_SERVER_URL.trimEnd('/')
        val canonicalHost = Uri.parse(canonicalBase).host.orEmpty()
        val serverBase = prefs.getServerUrl().trimEnd('/')
        val serverHost = Uri.parse(serverBase).host.orEmpty()
        if (data.scheme.equals("duova", ignoreCase = true)) {
            val parsed = DuovaCrypto.parseInviteInput(data.toString())
            return when {
                parsed.code.isNotBlank() && parsed.key.isNotBlank() -> "$serverBase/#${parsed.code}.${parsed.key}"
                parsed.code.isNotBlank() -> "$serverBase/#${parsed.code}"
                else -> "$serverBase/"
            }
        }
        if (data.scheme.equals("https", ignoreCase = true)) {
            if (data.host.equals(serverHost, ignoreCase = true)) {
                return data.toString()
            }
            if (data.host.equals(canonicalHost, ignoreCase = true)) {
                if (serverHost.equals("duova.onrender.com", ignoreCase = true)) {
                    prefs.setServerUrl(canonicalBase)
                }
                return data.toString()
            }
        }
        return null
    }

    private fun collectMissingRuntimePermissions(): List<String> {
        val requested = mutableListOf(
            Manifest.permission.CAMERA,
            Manifest.permission.RECORD_AUDIO
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requested.add(Manifest.permission.POST_NOTIFICATIONS)
            requested.add(Manifest.permission.READ_MEDIA_IMAGES)
            requested.add(Manifest.permission.READ_MEDIA_VIDEO)
        } else {
            requested.add(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        return requested.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
    }

    private fun requestAllPermissionsOnLaunchIfNeeded(force: Boolean) {
        if (!force && prefs.hasRequestedStartupPermissions()) return
        val missing = collectMissingRuntimePermissions()
        if (missing.isEmpty()) {
            prefs.setStartupPermissionsRequested(true)
            if (DuovaNotifier.hasNotificationPermission(applicationContext)) {
                prefs.setNotificationsEnabled(true)
                DuovaNotifier.ensureChannel(applicationContext)
                DuovaPushRegistrar.syncToken(applicationContext)
                DuovaSyncWorker.schedule(applicationContext)
                DuovaLiveService.syncState(applicationContext)
            }
            return
        }
        startupPermissionsLauncher.launch(missing.toTypedArray())
    }

    private fun applySystemColors(isDark: Boolean, bgColor: Int) {
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = bgColor
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
        if (::rootLayout.isInitialized) {
            rootLayout.setBackgroundColor(bgColor)
        }
        if (::webView.isInitialized) {
            webView.setBackgroundColor(bgColor)
        }
    }

    private fun handleWebDownload(url: String, mimeType: String?) {
        if (url.startsWith("data:", ignoreCase = true)) {
            val comma = url.indexOf(',')
            if (comma > 0) {
                val header = url.substring(5, comma)
                val mime = header.substringBefore(';').ifBlank { mimeType ?: "application/octet-stream" }
                val ext = when {
                    mime.contains("pdf") -> "pdf"
                    mime.contains("png") -> "png"
                    mime.contains("jpeg") || mime.contains("jpg") -> "jpg"
                    else -> "bin"
                }
                shareBase64File(url.substring(comma + 1), "duova-export.$ext", mime, "DUOVA")
            }
            return
        }
        openExternalUrl(url)
    }

    private fun shareBase64File(base64Raw: String, fileName: String, mimeType: String, title: String) {
        try {
            val cleanB64 = base64Raw.substringAfter(",", base64Raw).trim()
            val bytes = Base64.decode(cleanB64, Base64.DEFAULT)
            val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "duova-export" }
            val outFile = File(cacheDir, safeName)
            FileOutputStream(outFile).use { it.write(bytes) }
            val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", outFile)
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType.ifBlank { "*/*" }
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(shareIntent, title.ifBlank { "Partager" }))
        } catch (_: Exception) {
        }
    }

    private fun openExternalUrl(url: String) {
        try {
            val uri = Uri.parse(url)
            if (uri.scheme == "https" || uri.scheme == "http") {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
        } catch (_: Exception) {
        }
    }

    private inner class DuovaWebViewClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val uri = request?.url ?: return false
            val serverHost = Uri.parse(prefs.getServerUrl()).host.orEmpty()
            if (uri.scheme.equals("duova", ignoreCase = true)) {
                val target = resolveIntentUrl(Intent(Intent.ACTION_VIEW, uri))
                if (!target.isNullOrBlank()) view?.loadUrl(target)
                return true
            }
            if ((uri.scheme == "https" || uri.scheme == "http") &&
                uri.host.equals(serverHost, ignoreCase = true)
            ) {
                return false
            }
            openExternalUrl(uri.toString())
            return true
        }

        override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
            val req = request ?: return null
            if (!req.method.equals("GET", ignoreCase = true) && !req.method.equals("HEAD", ignoreCase = true)) {
                return null
            }
            val uri = req.url ?: return null
            val serverHost = Uri.parse(prefs.getServerUrl()).host ?: "duova-zeta.vercel.app"
            if (!uri.scheme.equals("https", ignoreCase = true) ||
                !uri.host.equals(serverHost, ignoreCase = true)
            ) {
                return null
            }

            val path = uri.path ?: "/"
            if (path.startsWith("/api/") || path == "/healthz" || path.startsWith("/_duova-studio") ||
                path == "/download" || path == "/download/" || path == "/apk" || path == "/apk/"
            ) {
                return null
            }

            if (path == "/sw.js") {
                val headers = mapOf(
                    "Cache-Control" to "no-store",
                    "Access-Control-Allow-Origin" to "*"
                )
                return WebResourceResponse(
                    "application/javascript",
                    "utf-8",
                    200,
                    "OK",
                    headers,
                    ByteArrayInputStream("/* DUOVA native Android container */".toByteArray(Charsets.UTF_8))
                )
            }

            val assetPath = resolveAssetPath(path) ?: return null
            val mime = mimeTypeFor(assetPath)
            val encoding = if (isTextMime(mime)) "utf-8" else null
            val headers = mapOf(
                "Cache-Control" to "no-store",
                "Access-Control-Allow-Origin" to "*"
            )

            val activeOtaBuild = prefs.getOtaBuild()
            if (activeOtaBuild.isNotBlank()) {
                val otaRel = assetPath.removePrefix("duova/")
                val otaFile = File(File(otaRootDir, activeOtaBuild), otaRel)
                if (otaFile.isFile && otaFile.length() > 0L) {
                    return try {
                        WebResourceResponse(mime, encoding, 200, "OK", headers, FileInputStream(otaFile))
                    } catch (_: IOException) {
                        null
                    }
                }
            }

            return try {
                val stream = assets.open(assetPath)
                WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
            } catch (_: IOException) {
                null
            }
        }

        private fun resolveAssetPath(rawPath: String): String? {
            val path = rawPath.ifBlank { "/" }
            return when {
                path == "/" || path == "/index.html" || path.startsWith("/join/") -> "duova/index.html"
                path == "/ludo" || path == "/ludo/" || path == "/ludo.html" -> "duova/ludo.html"
                path == "/pool" || path == "/pool/" || path == "/pool.html" -> "duova/pool.html"
                else -> {
                    val clean = path.trimStart('/')
                    if (clean.isBlank() || clean.split('/').any { it == ".." || it.isBlank() }) {
                        null
                    } else {
                        "duova/public/$clean"
                    }
                }
            }
        }

        private fun mimeTypeFor(path: String): String {
            val lower = path.lowercase()
            return when {
                lower.endsWith(".html") -> "text/html"
                lower.endsWith(".css") -> "text/css"
                lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
                lower.endsWith(".json") || lower.endsWith(".webmanifest") -> "application/json"
                lower.endsWith(".svg") -> "image/svg+xml"
                lower.endsWith(".png") -> "image/png"
                lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
                lower.endsWith(".webp") -> "image/webp"
                lower.endsWith(".woff2") -> "font/woff2"
                lower.endsWith(".woff") -> "font/woff"
                lower.endsWith(".mp3") -> "audio/mpeg"
                lower.endsWith(".wav") -> "audio/wav"
                else -> "application/octet-stream"
            }
        }

        private fun isTextMime(mime: String): Boolean {
            return mime.startsWith("text/") ||
                mime == "application/javascript" ||
                mime == "application/json" ||
                mime == "image/svg+xml"
        }
    }

    private inner class DuovaWebChromeClient : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest?) {
            val req = request ?: return
            val needed = mutableListOf<String>()
            for (res in req.resources) {
                when (res) {
                    PermissionRequest.RESOURCE_AUDIO_CAPTURE -> needed.add(Manifest.permission.RECORD_AUDIO)
                    PermissionRequest.RESOURCE_VIDEO_CAPTURE -> needed.add(Manifest.permission.CAMERA)
                }
            }
            if (needed.isEmpty()) {
                req.grant(req.resources)
                return
            }
            val missing = needed.filter {
                ContextCompat.checkSelfPermission(this@MainActivity, it) != PackageManager.PERMISSION_GRANTED
            }
            if (missing.isEmpty()) {
                req.grant(req.resources)
            } else {
                pendingWebPermissionRequest?.deny()
                pendingWebPermissionRequest = req
                mediaPermissionLauncher.launch(missing.toTypedArray())
            }
        }

        override fun onShowFileChooser(
            webView: WebView?,
            filePathCallback: ValueCallback<Array<Uri>>?,
            fileChooserParams: FileChooserParams?
        ): Boolean {
            pendingFileCallback?.onReceiveValue(null)
            pendingFileCallback = filePathCallback
            pendingCameraOutputUri = null

            val accepts = fileChooserParams?.acceptTypes
                ?.map { it.trim() }
                ?.filter { it.isNotBlank() }
                .orEmpty()
            val wantsVideo = accepts.any { it.startsWith("video/") }
            val wantsImage = accepts.isEmpty() || accepts.any { it.startsWith("image/") }

            if (fileChooserParams?.isCaptureEnabled == true &&
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED
            ) {
                try {
                    val camFile = File(cacheDir, "cam_${System.currentTimeMillis()}.jpg")
                    val camUri = FileProvider.getUriForFile(
                        this@MainActivity,
                        "${packageName}.fileprovider",
                        camFile
                    )
                    pendingCameraOutputUri = camUri
                    val captureIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                        putExtra(MediaStore.EXTRA_OUTPUT, camUri)
                        addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    fileChooserLauncher.launch(captureIntent)
                    return true
                } catch (_: Exception) {
                    pendingCameraOutputUri = null
                }
            }

            val getContent = Intent(Intent.ACTION_GET_CONTENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = when {
                    wantsImage && wantsVideo -> "*/*"
                    wantsVideo -> "video/*"
                    wantsImage -> "image/*"
                    else -> "*/*"
                }
                if (accepts.isNotEmpty() && accepts.any { it.contains("/") }) {
                    putExtra(Intent.EXTRA_MIME_TYPES, accepts.toTypedArray())
                }
            }

            return try {
                fileChooserLauncher.launch(Intent.createChooser(getContent, "Choisir un média"))
                true
            } catch (_: Exception) {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = null
                false
            }
        }
    }

    private inner class DuovaJsBridge {
        @JavascriptInterface
        fun getBootstrapStateJson(): String {
            val rkeysObj = JSONObject()
            val roomsArr = JSONArray()
            for (code in prefs.getRooms()) {
                roomsArr.put(code)
                val rk = prefs.getRoomKey(code)
                if (rk.isNotBlank()) rkeysObj.put(code, rk)
            }
            return JSONObject()
                .put("isAndroidApp", true)
                .put("pid", prefs.getPlayerId())
                .put("psec", prefs.getPlayerSecret())
                .put("name", prefs.getName())
                .put("rooms", roomsArr)
                .put("rkeys", rkeysObj)
                .put("discreet", prefs.isDiscreetPush())
                .put("fcmAvailable", DuovaPushRegistrar.isFcmAvailable(applicationContext))
                .put("notifPermission", getNotificationPermission())
                .toString()
        }

        @JavascriptInterface
        fun consumePendingRoom(): String {
            val room = pendingOpenRoom.orEmpty()
            pendingOpenRoom = null
            return room
        }

        @JavascriptInterface
        fun getServerUrl(): String = prefs.getServerUrl()

        @JavascriptInterface
        fun setServerUrl(rawUrl: String): Boolean {
            val clean = rawUrl.trim().trimEnd('/')
            val uri = try {
                Uri.parse(clean)
            } catch (_: Exception) {
                return false
            }
            if (!uri.scheme.equals("https", ignoreCase = true) || uri.host.isNullOrBlank()) {
                return false
            }
            prefs.setServerUrl(clean)
            runOnUiThread {
                if (::webView.isInitialized) {
                    webView.loadUrl("${prefs.getServerUrl()}/")
                }
            }
            return true
        }

        @JavascriptInterface
        fun syncState(jsonStr: String) {
            try {
                val obj = JSONObject(jsonStr)
                val pid = obj.optString("pid").trim()
                val psec = obj.optString("psec").trim()
                val name = obj.optString("name").trim()
                val discreet = obj.optBoolean("discreet", prefs.isDiscreetPush())

                if (pid.isNotBlank() && psec.length >= 24) {
                    prefs.setCredentials(pid, psec)
                }
                if (name.isNotBlank()) {
                    prefs.setName(name)
                }
                prefs.setDiscreetPush(discreet)

                val incomingRooms = mutableListOf<String>()
                val roomsArr = obj.optJSONArray("rooms")
                if (roomsArr != null) {
                    for (i in 0 until roomsArr.length()) {
                        val code = roomsArr.optString(i).trim().uppercase()
                        if (Regex("^[A-Z0-9]{5}$").matches(code) && code !in incomingRooms) {
                            incomingRooms.add(code)
                        }
                    }
                    val existing = prefs.getRooms()
                    for (oldCode in existing) {
                        if (oldCode !in incomingRooms) {
                            prefs.forgetRoom(oldCode)
                        }
                    }
                    for (code in incomingRooms.reversed()) {
                        prefs.rememberRoom(code)
                    }
                }

                val rkeys = obj.optJSONObject("rkeys")
                if (rkeys != null) {
                    val keysIter = rkeys.keys()
                    while (keysIter.hasNext()) {
                        val code = keysIter.next().trim().uppercase()
                        val rk = rkeys.optString(code).trim()
                        if (Regex("^[A-Z0-9]{5}$").matches(code) && rk.isNotBlank()) {
                            prefs.setRoomKey(code, rk)
                        }
                    }
                }

                val sig = "$pid|${incomingRooms.joinToString(",")}|$discreet"
                if (sig != lastSyncSignature) {
                    lastSyncSignature = sig
                    ioScope.launch {
                        DuovaPushRegistrar.syncToken(applicationContext)
                        DuovaSyncWorker.schedule(applicationContext)
                        DuovaLiveService.syncState(applicationContext)
                    }
                }
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun setActiveRoom(code: String) {
            val clean = code.trim().uppercase()
            DuovaLiveState.activeRoomCode = clean.ifBlank { null }
        }

        @JavascriptInterface
        fun getNotificationPermission(): String {
            return if (DuovaNotifier.hasNotificationPermission(applicationContext) &&
                prefs.isNotificationsEnabled()
            ) {
                "granted"
            } else {
                "default"
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            prefs.setNotificationsEnabled(true)
            DuovaNotifier.ensureChannel(applicationContext)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !DuovaNotifier.hasNotificationPermission(applicationContext)
            ) {
                runOnUiThread {
                    notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                return
            }
            DuovaPushRegistrar.syncToken(applicationContext)
            DuovaSyncWorker.schedule(applicationContext)
            DuovaLiveService.syncState(applicationContext)
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.__duovaResolveNotifPermission&&window.__duovaResolveNotifPermission('granted')",
                    null
                )
            }
        }

        @JavascriptInterface
        fun requestAllPermissions(): Boolean {
            val missing = collectMissingRuntimePermissions()
            if (missing.isEmpty()) return false
            runOnUiThread {
                requestAllPermissionsOnLaunchIfNeeded(force = true)
            }
            return true
        }

        @JavascriptInterface
        fun syncPushNow(): Boolean {
            prefs.setNotificationsEnabled(true)
            DuovaNotifier.ensureChannel(applicationContext)
            DuovaPushRegistrar.syncToken(applicationContext)
            DuovaSyncWorker.schedule(applicationContext)
            DuovaLiveService.syncState(applicationContext)
            return DuovaNotifier.hasNotificationPermission(applicationContext)
        }

        @JavascriptInterface
        fun showNotification(title: String, body: String, roomCode: String) {
            DuovaNotifier.showMessageNotification(
                context = applicationContext,
                roomCode = roomCode.trim().uppercase().ifBlank { "DUOVA" },
                title = title,
                body = body
            )
        }

        @JavascriptInterface
        fun showTestNotification() {
            DuovaNotifier.showMessageNotification(
                context = applicationContext,
                roomCode = DuovaLiveState.activeRoomCode ?: "DUOVA",
                title = "DUOVA",
                body = "Les notifications fonctionnent bien."
            )
        }

        @JavascriptInterface
        fun setSystemTheme(isDark: Boolean, bgHex: String) {
            val parsed = try {
                Color.parseColor(bgHex.trim())
            } catch (_: Exception) {
                if (isDark) Color.parseColor("#000000") else Color.parseColor("#F1F2F5")
            }
            runOnUiThread {
                applySystemColors(isDark = isDark, bgColor = parsed)
            }
        }

        @JavascriptInterface
        fun shareText(title: String, text: String, url: String) {
            val body = listOf(text.trim(), url.trim()).filter { it.isNotBlank() }.joinToString("\n")
            if (body.isBlank()) return
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, title.ifBlank { "DUOVA" })
                        putExtra(Intent.EXTRA_TEXT, body)
                    }
                    startActivity(Intent.createChooser(intent, title.ifBlank { "Partager" }))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun shareFile(base64Data: String, fileName: String, mimeType: String, title: String) {
            runOnUiThread {
                shareBase64File(base64Data, fileName, mimeType, title)
            }
        }

        @JavascriptInterface
        fun copyText(text: String) {
            runOnUiThread {
                try {
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("DUOVA", text))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun vibrate(ms: Long) {
            try {
                val dur = ms.coerceIn(10L, 120L)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                    vm.defaultVibrator.vibrate(
                        VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                    v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE))
                }
            } catch (_: Exception) {
            }
        }

        @JavascriptInterface
        fun getAppVersionJson(): String {
            return JSONObject()
                .put("versionName", BuildConfig.VERSION_NAME)
                .put("versionCode", BuildConfig.VERSION_CODE)
                .put("otaBuild", prefs.getOtaBuild())
                .toString()
        }

        @JavascriptInterface
        fun checkOtaNow() {
            checkAndSyncOtaBundle(force = true)
        }

        @JavascriptInterface
        fun openUrl(url: String) {
            openExternalUrl(url)
        }

        @JavascriptInterface
        fun consumePendingSharedMediaJson(): String {
            val raw = pendingSharedMediaJson
            pendingSharedMediaJson = null
            return raw.orEmpty()
        }

        @JavascriptInterface
        fun syncWidgetJson(json: String) {
            try {
                if (json.isNotBlank() && json.length <= 2048) {
                    JSONObject(json)
                    prefs.setWidgetJson(json)
                    com.duova.app.widget.DuovaWidgetProvider.updateAll(this@MainActivity)
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun checkAndSyncOtaBundle(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastOtaCheckAt < 90_000L) return
        if (otaSyncInFlight) return
        otaSyncInFlight = true
        lastOtaCheckAt = now

        ioScope.launch {
            try {
                val baseUrl = prefs.getServerUrl().trimEnd('/')
                if (!baseUrl.startsWith("https://") && !baseUrl.startsWith("http://")) return@launch

                val verReq = Request.Builder()
                    .url("$baseUrl/api/version")
                    .header("X-Duova-Pid", prefs.getPlayerId())
                    .header("X-Duova-Apk", "1")
                    .get()
                    .build()

                val serverBuild = otaClient.newCall(verReq).execute().use { res ->
                    if (!res.isSuccessful) "" else {
                        val raw = res.body?.string().orEmpty()
                        JSONObject(raw).optString("build").trim()
                    }
                }
                if (!Regex("^[a-f0-9]{8,32}$").matches(serverBuild)) return@launch

                val currentOta = prefs.getOtaBuild()
                val currentDir = if (currentOta.isNotBlank()) File(otaRootDir, currentOta) else null
                if (serverBuild == currentOta && currentDir != null && File(currentDir, "index.html").isFile) {
                    return@launch
                }

                val manReq = Request.Builder()
                    .url("$baseUrl/api/ota/manifest")
                    .header("X-Duova-Pid", prefs.getPlayerId())
                    .header("X-Duova-Apk", "1")
                    .get()
                    .build()

                val manObj = otaClient.newCall(manReq).execute().use { res ->
                    if (!res.isSuccessful) null else JSONObject(res.body?.string().orEmpty())
                } ?: return@launch

                val manifestBuild = manObj.optString("build").trim().ifBlank { serverBuild }
                val filesArr = manObj.optJSONArray("files") ?: return@launch
                if (filesArr.length() == 0) return@launch

                val stagingDir = File(otaRootDir, "staging_$manifestBuild")
                if (stagingDir.exists()) stagingDir.deleteRecursively()
                stagingDir.mkdirs()

                for (i in 0 until filesArr.length()) {
                    val webPath = filesArr.optString(i).trim()
                    if (!webPath.startsWith("/")) continue
                    val relOut = when (webPath) {
                        "/" -> "index.html"
                        "/ludo" -> "ludo.html"
                        "/pool" -> "pool.html"
                        else -> {
                            val clean = webPath.trimStart('/')
                            if (clean.isBlank() || clean.split('/').any { it == ".." || it.isBlank() }) {
                                null
                            } else {
                                "public/$clean"
                            }
                        }
                    } ?: continue

                    val fileReq = Request.Builder()
                        .url("$baseUrl$webPath")
                        .header("X-Duova-Pid", prefs.getPlayerId())
                        .header("X-Duova-Apk", "1")
                        .get()
                        .build()

                    val ok = otaClient.newCall(fileReq).execute().use { res ->
                        if (!res.isSuccessful) return@use false
                        val bytes = res.body?.bytes() ?: return@use false
                        if (bytes.isEmpty()) return@use false
                        val outFile = File(stagingDir, relOut)
                        outFile.parentFile?.mkdirs()
                        FileOutputStream(outFile).use { it.write(bytes) }
                        true
                    }
                    if (!ok) {
                        stagingDir.deleteRecursively()
                        return@launch
                    }
                }

                if (!File(stagingDir, "index.html").isFile) {
                    stagingDir.deleteRecursively()
                    return@launch
                }

                val targetDir = File(otaRootDir, manifestBuild)
                if (targetDir.exists()) targetDir.deleteRecursively()
                if (!stagingDir.renameTo(targetDir)) {
                    stagingDir.deleteRecursively()
                    return@launch
                }

                prefs.setOtaBuild(manifestBuild)
                otaRootDir.listFiles()?.forEach { child ->
                    if (child.isDirectory && child.name != manifestBuild) {
                        child.deleteRecursively()
                    }
                }

                if (::webView.isInitialized) {
                    val quoted = JSONObject.quote(manifestBuild)
                    webView.post {
                        webView.evaluateJavascript(
                            "window.__duovaOnOtaReady&&window.__duovaOnOtaReady($quoted)",
                            null
                        )
                    }
                }
            } catch (_: Exception) {
            } finally {
                otaSyncInFlight = false
            }
        }
    }
}
