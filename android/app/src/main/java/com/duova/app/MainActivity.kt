package com.duova.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.duova.app.ui.ChatScreen
import com.duova.app.ui.DuovaTheme
import com.duova.app.ui.DuovaViewModel
import com.duova.app.ui.HomeScreen
import com.duova.app.ui.OnboardingScreen
import com.duova.app.ui.PinLockScreen

class MainActivity : ComponentActivity() {
    private val vm: DuovaViewModel by viewModels()

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        vm.refreshNotificationStatus()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        requestNotificationsIfNeeded()
        handleIntent(intent)

        setContent {
            DuovaTheme {
                val ui by vm.ui.collectAsState()
                val snackbarHostState = remember { SnackbarHostState() }

                LaunchedEffect(ui.toast) {
                    val msg = ui.toast
                    if (!msg.isNullOrBlank()) {
                        snackbarHostState.showSnackbar(msg)
                        vm.consumeToast()
                    }
                }

                Box(modifier = Modifier.fillMaxSize()) {
                    when {
                        ui.isLocked -> PinLockScreen(
                            onVerifyPin = { vm.unlockWithPin(it) }
                        )
                        ui.playerName.isBlank() -> OnboardingScreen(
                            busy = ui.busy,
                            onCreateProfile = { vm.savePlayerName(it) },
                            onImportTransfer = { vm.claimTransferCode(it) }
                        )
                        ui.activeRoomCode != null -> ChatScreen(
                            ui = ui,
                            onBack = { vm.leaveRoom() },
                            onSendText = { vm.sendTextMessage(it) },
                            onSendPhoto = { uri, cap, once -> vm.sendPhotoUri(uri, cap, once) },
                            onSendVoice = { dataUrl, dur -> vm.sendVoiceDataUrl(dataUrl, dur) },
                            onOpenOncePhoto = { vm.openOncePhoto(it) },
                            onCloseEphemeral = { vm.closeEphemeralViewer() },
                            onTypingChanged = { vm.notifyTyping(it) },
                            onRecordingChanged = { vm.notifyRecording(it) },
                            onSendPulse = { vm.sendPulse() },
                            onSetReply = { vm.setReplyTarget(it) },
                            onClearReply = { vm.clearReplyTarget() },
                            onToggleReaction = { id, emoji -> vm.toggleReaction(id, emoji) },
                            onDeleteMessage = { vm.deleteMessage(it) },
                            onDeleteRoom = { vm.deleteActiveRoom() },
                            inviteUrl = vm.getInviteUrl(ui.activeRoomCode!!),
                            onShowToast = { vm.showToast(it) }
                        )
                        else -> HomeScreen(
                            ui = ui,
                            onRefresh = { vm.loadHome() },
                            onOpenRoom = { vm.openRoom(it) },
                            onCreateRoom = { name, rel -> vm.createRoom(name, rel) },
                            onJoinInvite = { vm.joinByInvite(it) },
                            onUpdateName = { vm.savePlayerName(it) },
                            onGenerateTransfer = { vm.generateTransferCode() },
                            onImportTransfer = { vm.claimTransferCode(it) },
                            onSetPin = { vm.setPin(it) },
                            onClearPin = { vm.clearPin() },
                            onLockNow = { vm.lockNow() },
                            onToggleDiscreet = { vm.toggleDiscreetPush(it) },
                            onToggleNotifications = { vm.toggleNotifications(it) },
                            onToggleLiveService = { vm.toggleLiveService(it) },
                            onTestNotification = { vm.sendTestNotification() },
                            onRequestNotifPermission = { requestNotificationsIfNeeded() },
                            onSaveServerUrl = { vm.saveServerUrl(it) },
                            onShowToast = { vm.showToast(it) }
                        )
                    }

                    SnackbarHost(
                        hostState = snackbarHostState,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .navigationBarsPadding()
                            .imePadding()
                            .padding(bottom = 72.dp)
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        vm.refreshNotificationStatus()
    }

    override fun onStop() {
        super.onStop()
        vm.lockNow()
    }

    private fun handleIntent(intent: Intent?) {
        val roomExtra = intent?.getStringExtra("room_code")?.trim()
        if (!roomExtra.isNullOrBlank()) {
            vm.openRoom(roomExtra.uppercase())
            return
        }
        val uriData = intent?.data?.toString()
        if (!uriData.isNullOrBlank() && ("join=" in uriData || "code=" in uriData)) {
            vm.joinByInvite(uriData)
        }
    }

    private fun requestNotificationsIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}
