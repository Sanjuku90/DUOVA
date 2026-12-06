package com.duova.app.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream

object MediaHelpers {

    fun compressUriToDataUrl(context: Context, uri: Uri): String? {
        val resolver = context.contentResolver
        val rawBytes = resolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)
        val maxDim = maxOf(bounds.outWidth, bounds.outHeight).coerceAtLeast(1)
        var sampleSize = 1
        while (maxDim / sampleSize > 2560) {
            sampleSize *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        var bmp = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, opts) ?: return null

        val orientation = try {
            resolver.openInputStream(uri)?.use { input ->
                ExifInterface(input).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                )
            } ?: ExifInterface.ORIENTATION_NORMAL
        } catch (_: Exception) {
            ExifInterface.ORIENTATION_NORMAL
        }

        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
        }
        if (!matrix.isIdentity) {
            val rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, matrix, true)
            if (rotated !== bmp) bmp.recycle()
            bmp = rotated
        }

        val longest = maxOf(bmp.width, bmp.height)
        if (longest > 1280) {
            val ratio = 1280f / longest.toFloat()
            val nw = (bmp.width * ratio).toInt().coerceAtLeast(1)
            val nh = (bmp.height * ratio).toInt().coerceAtLeast(1)
            val scaled = Bitmap.createScaledBitmap(bmp, nw, nh, true)
            if (scaled !== bmp) bmp.recycle()
            bmp = scaled
        }

        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.JPEG, 76, out)
        bmp.recycle()
        val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        return "data:image/jpeg;base64,$b64"
    }

    fun decodeDataUrlBitmap(dataUrl: String): Bitmap? {
        val comma = dataUrl.indexOf(',')
        if (comma < 0 || !dataUrl.startsWith("data:image/", ignoreCase = true)) return null
        return try {
            val bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } catch (_: Exception) {
            null
        }
    }

    fun dataUrlToAudioFile(context: Context, id: String, dataUrl: String): File? {
        val comma = dataUrl.indexOf(',')
        if (comma < 0 || !dataUrl.startsWith("data:audio/", ignoreCase = true)) return null
        val header = dataUrl.substring(0, comma).lowercase()
        val ext = when {
            "mp4" in header || "m4a" in header -> "m4a"
            "ogg" in header -> "ogg"
            "wav" in header -> "wav"
            else -> "webm"
        }
        return try {
            val bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT)
            val file = File(context.cacheDir, "aud_${id}.$ext")
            if (!file.exists() || file.length().toInt() != bytes.size) {
                FileOutputStream(file).use { it.write(bytes) }
            }
            file
        } catch (_: Exception) {
            null
        }
    }

    class VoiceRecorder(private val context: Context) {
        private var recorder: MediaRecorder? = null
        private var outFile: File? = null
        private var startedAt: Long = 0L

        fun start(): Boolean {
            return try {
                val file = File(context.cacheDir, "rec_${System.currentTimeMillis()}.m4a")
                val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    MediaRecorder(context)
                } else {
                    @Suppress("DEPRECATION")
                    MediaRecorder()
                }
                mr.setAudioSource(MediaRecorder.AudioSource.MIC)
                mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                mr.setAudioEncodingBitRate(64000)
                mr.setAudioSamplingRate(32000)
                mr.setMaxDuration(30_000)
                mr.setOutputFile(file.absolutePath)
                mr.prepare()
                mr.start()
                recorder = mr
                outFile = file
                startedAt = System.currentTimeMillis()
                true
            } catch (_: Exception) {
                cancel()
                false
            }
        }

        fun stopAndEncode(): Pair<String, Int>? {
            val file = outFile ?: return null
            val durSec = ((System.currentTimeMillis() - startedAt) / 1000L).toInt().coerceAtLeast(1)
            try {
                recorder?.stop()
            } catch (_: Exception) {
                cancel()
                return null
            } finally {
                try { recorder?.release() } catch (_: Exception) {}
                recorder = null
            }
            return try {
                val bytes = file.readBytes()
                file.delete()
                outFile = null
                if (bytes.size < 400) return null
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                "data:audio/mp4;base64,$b64" to durSec
            } catch (_: Exception) {
                null
            }
        }

        fun cancel() {
            try { recorder?.stop() } catch (_: Exception) {}
            try { recorder?.release() } catch (_: Exception) {}
            recorder = null
            try { outFile?.delete() } catch (_: Exception) {}
            outFile = null
        }
    }

    class AudioPlayerManager(private val context: Context) {
        private var player: MediaPlayer? = null
        var playingId: String? = null
            private set

        fun toggle(id: String, dataUrl: String, onDone: () -> Unit): Boolean {
            if (playingId == id && player != null) {
                stop()
                onDone()
                return false
            }
            stop()
            val file = dataUrlToAudioFile(context, id, dataUrl) ?: return false
            return try {
                val mp = MediaPlayer().apply {
                    setDataSource(file.absolutePath)
                    setOnCompletionListener {
                        stop()
                        onDone()
                    }
                    prepare()
                    start()
                }
                player = mp
                playingId = id
                true
            } catch (_: Exception) {
                stop()
                false
            }
        }

        fun stop() {
            try { player?.stop() } catch (_: Exception) {}
            try { player?.release() } catch (_: Exception) {}
            player = null
            playingId = null
        }
    }
}
