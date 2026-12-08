package com.duova.app.notifications

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import com.duova.app.MainActivity
import com.duova.app.R

object DuovaLiveState {
    @Volatile
    var activeRoomCode: String? = null

    @Volatile
    var isAppForeground: Boolean = false

    fun shouldSuppressRoomNotification(roomCode: String): Boolean {
        return isAppForeground && roomCode.isNotBlank() && activeRoomCode == roomCode
    }
}

object DuovaNotifier {
    const val CHANNEL_ID = "duova_messages"
    const val CHANNEL_SERVICE_ID = "duova_live_service"
    const val ACTION_QUICK_REPLY = "com.duova.app.ACTION_QUICK_REPLY"
    const val KEY_TEXT_REPLY = "duova_quick_reply"
    const val EXTRA_ROOM_CODE = "room_code"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val msgChannel = NotificationChannel(
                CHANNEL_ID,
                context.getString(R.string.notif_channel_messages),
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = context.getString(R.string.notif_channel_messages_desc)
                enableVibration(true)
            }
            val serviceChannel = NotificationChannel(
                CHANNEL_SERVICE_ID,
                context.getString(R.string.notif_channel_live_service),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = context.getString(R.string.notif_channel_live_service_desc)
                setShowBadge(false)
            }
            mgr.createNotificationChannel(msgChannel)
            mgr.createNotificationChannel(serviceChannel)
        }
    }

    fun hasNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    @SuppressLint("MissingPermission")
    fun showMessageNotification(
        context: Context,
        roomCode: String,
        title: String,
        body: String
    ) {
        if (!hasNotificationPermission(context)) return
        ensureChannel(context)

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("room_code", roomCode)
        }
        val pi = PendingIntent.getActivity(
            context,
            roomCode.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val cleanTitle = title.ifBlank { "DUOVA" }
        val cleanBody = body.ifBlank { "Nouveau message" }
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif_duova)
            .setContentTitle(cleanTitle)
            .setContentText(cleanBody)
            .setStyle(NotificationCompat.BigTextStyle().bigText(cleanBody))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pi)

        val cleanRoom = roomCode.trim().uppercase()
        if (Regex("^[A-Z0-9]{5}$").matches(cleanRoom)) {
            val remoteInput = RemoteInput.Builder(KEY_TEXT_REPLY)
                .setLabel(context.getString(R.string.notif_reply_hint))
                .build()
            val replyIntent = Intent(context, DuovaReplyReceiver::class.java).apply {
                action = ACTION_QUICK_REPLY
                putExtra(EXTRA_ROOM_CODE, cleanRoom)
            }
            val replyFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val replyPi = PendingIntent.getBroadcast(
                context,
                cleanRoom.hashCode() xor 0x51A7,
                replyIntent,
                replyFlags
            )
            val replyAction = NotificationCompat.Action.Builder(
                0,
                context.getString(R.string.notif_reply_label),
                replyPi
            )
                .addRemoteInput(remoteInput)
                .setAllowGeneratedReplies(true)
                .build()
            builder.addAction(replyAction)
        }

        NotificationManagerCompat.from(context).notify(roomCode.hashCode(), builder.build())
    }

    @SuppressLint("MissingPermission")
    fun showReplyStatusNotification(context: Context, roomCode: String, statusText: String) {
        if (!hasNotificationPermission(context)) return
        ensureChannel(context)
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ROOM_CODE, roomCode)
        }
        val pi = PendingIntent.getActivity(
            context,
            roomCode.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif_duova)
            .setContentTitle("DUOVA")
            .setContentText(statusText)
            .setSilent(true)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()
        NotificationManagerCompat.from(context).notify(roomCode.hashCode(), notification)
    }

    fun buildLiveServiceNotification(context: Context): Notification {
        ensureChannel(context)
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPi = PendingIntent.getActivity(
            context,
            1001,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = Intent(context, DuovaLiveService::class.java).apply {
            action = DuovaLiveService.ACTION_STOP
        }
        val stopPi = PendingIntent.getService(
            context,
            1002,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(context, CHANNEL_SERVICE_ID)
            .setSmallIcon(R.drawable.ic_notif_duova)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(context.getString(R.string.notif_live_service_text))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPi)
            .addAction(0, context.getString(R.string.notif_live_service_stop), stopPi)
            .build()
    }
}
