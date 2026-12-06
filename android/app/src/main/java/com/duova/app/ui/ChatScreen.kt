package com.duova.app.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AddPhotoAlternate
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import com.duova.app.store.DuovaRepository
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    ui: DuovaUiState,
    onBack: () -> Unit,
    onSendText: (String) -> Unit,
    onSendPhoto: (Uri, String, Boolean) -> Unit,
    onSendVoice: (String, Int) -> Unit,
    onOpenOncePhoto: (JSONObject) -> Unit,
    onCloseEphemeral: () -> Unit,
    onTypingChanged: (Boolean) -> Unit,
    onRecordingChanged: (Boolean) -> Unit,
    onSendPulse: () -> Unit,
    onSetReply: (JSONObject) -> Unit,
    onClearReply: () -> Unit,
    onToggleReaction: (String, String) -> Unit,
    onDeleteMessage: (String) -> Unit,
    onDeleteRoom: () -> Unit,
    inviteUrl: String,
    onShowToast: (String) -> Unit
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val code = ui.activeRoomCode ?: return
    val state = ui.activeRoomState

    val partnerName = remember(state, ui.playerId) {
        if (state == null) code
        else state.optString("duoName").ifBlank { DuovaRepository.otherName(state, ui.playerId) }
    }
    val partnerStatus = remember(ui.presenceMap) {
        val status = ui.presenceMap.values.firstOrNull()
        when (status) {
            "typing" -> "écrit…"
            "recording" -> "enregistre un vocal…"
            "online" -> "en ligne"
            else -> "hors ligne"
        }
    }
    val streak = state?.optJSONObject("streak")?.optInt("n", 0) ?: 0
    val partnerJoined = (state?.optJSONArray("players")?.length() ?: 0) >= 2

    val allMessages = remember(state, ui.pendingOutbox, code) {
        val list = mutableListOf<JSONObject>()
        val committedIds = HashSet<String>()
        val arr = state?.optJSONArray("msgs")
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val m = arr.optJSONObject(i) ?: continue
                list.add(m)
                val id = m.optString("id")
                if (id.isNotBlank()) committedIds.add(id)
            }
        }
        ui.pendingOutbox.forEach { p ->
            if (p.optString("_room") == code && p.optString("id") !in committedIds) {
                list.add(p)
            }
        }
        list
    }

    var textInput by remember { mutableStateOf("") }
    var menuOpen by remember { mutableStateOf(false) }
    var confirmDeleteRoom by remember { mutableStateOf(false) }
    var selectedMsg by remember { mutableStateOf<JSONObject?>(null) }
    var zoomedBitmapUrl by remember { mutableStateOf<String?>(null) }
    var pendingPhotoUri by remember { mutableStateOf<Uri?>(null) }
    var photoCaption by remember { mutableStateOf("") }
    var photoOnce by remember { mutableStateOf(false) }

    var isRecording by remember { mutableStateOf(false) }
    var recSeconds by remember { mutableIntStateOf(0) }
    val voiceRecorder = remember { MediaHelpers.VoiceRecorder(context) }
    val audioPlayer = remember { MediaHelpers.AudioPlayerManager(context) }
    var playingAudioId by remember { mutableStateOf<String?>(null) }

    DisposableEffect(Unit) {
        onDispose {
            voiceRecorder.cancel()
            audioPlayer.stop()
        }
    }

    LaunchedEffect(isRecording) {
        if (isRecording) {
            recSeconds = 0
            while (isRecording && recSeconds < 30) {
                delay(1000)
                recSeconds += 1
            }
            if (isRecording && recSeconds >= 30) {
                isRecording = false
                onRecordingChanged(false)
                val encoded = voiceRecorder.stopAndEncode()
                if (encoded != null) onSendVoice(encoded.first, encoded.second)
            }
        }
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            pendingPhotoUri = uri
            photoCaption = ""
            photoOnce = false
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            if (voiceRecorder.start()) {
                isRecording = true
                onRecordingChanged(true)
            } else {
                onShowToast("Micro indisponible.")
            }
        } else {
            onShowToast("Autorise le micro pour envoyer un vocal.")
        }
    }

    val listState = rememberLazyListState()
    LaunchedEffect(allMessages.size) {
        if (allMessages.isNotEmpty()) {
            listState.animateScrollToItem(allMessages.lastIndex)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Retour")
                    }
                },
                title = {
                    Column {
                        Text(partnerName, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = if (partnerJoined) partnerStatus else "En attente de ton duo · $code",
                            style = MaterialTheme.typography.bodySmall,
                            color = if (partnerStatus == "en ligne" || partnerStatus == "écrit…")
                                MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
                actions = {
                    if (streak > 0) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.16f))
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            Icon(
                                Icons.Default.LocalFireDepartment,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(Modifier.width(2.dp))
                            Text(
                                "$streak",
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.labelMedium
                            )
                        }
                    }
                    IconButton(onClick = onSendPulse) {
                        Icon(Icons.Default.Favorite, contentDescription = "Faire signe", tint = MaterialTheme.colorScheme.primary)
                    }
                    Box {
                        IconButton(onClick = { menuOpen = true }) {
                            Icon(Icons.Default.MoreVert, contentDescription = "Menu")
                        }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(
                                text = { Text("Copier le lien d'invitation") },
                                leadingIcon = { Icon(Icons.Default.ContentCopy, null) },
                                onClick = {
                                    menuOpen = false
                                    clipboard.setText(AnnotatedString(inviteUrl))
                                    onShowToast("Lien secret copié")
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Partager l'invitation") },
                                leadingIcon = { Icon(Icons.Default.Share, null) },
                                onClick = {
                                    menuOpen = false
                                    val sendIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "text/plain"
                                        putExtra(Intent.EXTRA_TEXT, "Rejoins mon duo sur DUOVA (code $code) : $inviteUrl")
                                    }
                                    context.startActivity(Intent.createChooser(sendIntent, "Inviter sur DUOVA"))
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Supprimer ce duo", color = MaterialTheme.colorScheme.error) },
                                leadingIcon = { Icon(Icons.Default.Delete, null, tint = MaterialTheme.colorScheme.error) },
                                onClick = {
                                    menuOpen = false
                                    confirmDeleteRoom = true
                                }
                            )
                        }
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .consumeWindowInsets(padding)
                .imePadding()
        ) {
            if (!partnerJoined) {
                Card(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Code du duo : $code", fontWeight = FontWeight.SemiBold)
                            Text(
                                "Partage le lien secret à ton duo (compatible PWA & APK)",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        TextButton(onClick = {
                            clipboard.setText(AnnotatedString(inviteUrl))
                            onShowToast("Lien secret copié")
                        }) { Text("Copier") }
                    }
                }
            }

            if (ui.pulseBanner != null) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.2f))
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        ui.pulseBanner,
                        color = MaterialTheme.colorScheme.primary,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f).fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                itemsIndexed(allMessages, key = { idx, m -> m.optString("id").ifBlank { "idx_$idx" } }) { _, m ->
                    val kind = m.optString("k", "m")
                    if (kind == "m") {
                        MessageBubbleRow(
                            msg = m,
                            isMine = m.optString("by") == ui.playerId,
                            isSending = m.has("_room"),
                            playingAudioId = playingAudioId,
                            onToggleAudio = { id, url ->
                                val nowPlaying = audioPlayer.toggle(id, url) { playingAudioId = null }
                                playingAudioId = if (nowPlaying) id else null
                            },
                            onZoomImage = { zoomedBitmapUrl = it },
                            onOpenOnce = { onOpenOncePhoto(m) },
                            onLongClick = { if (!m.has("_room")) selectedMsg = m }
                        )
                    } else if (kind in setOf("sys", "res", "gage")) {
                        Box(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = m.optString("t"),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f))
                                    .padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                        }
                    } else {
                        val preview = DuovaRepository.msgPreview(m)
                        Card(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            shape = RoundedCornerShape(16.dp)
                        ) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text(
                                    text = preview,
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.Medium
                                )
                            }
                        }
                    }
                }
            }

            if (ui.replyTo != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Réponse à ${ui.replyTo.who}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            ui.replyTo.preview,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconButton(onClick = onClearReply, modifier = Modifier.size(28.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Annuler")
                    }
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.background)
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (isRecording) {
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(24.dp))
                            .background(MaterialTheme.colorScheme.error.copy(alpha = 0.16f))
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(10.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.error)
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            "Enregistrement · 0:${recSeconds.toString().padStart(2, '0')} / 0:30",
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                    IconButton(onClick = {
                        isRecording = false
                        onRecordingChanged(false)
                        voiceRecorder.cancel()
                    }) {
                        Icon(Icons.Default.Close, contentDescription = "Annuler vocal")
                    }
                    IconButton(
                        onClick = {
                            isRecording = false
                            onRecordingChanged(false)
                            val encoded = voiceRecorder.stopAndEncode()
                            if (encoded != null) onSendVoice(encoded.first, encoded.second)
                        },
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primary)
                    ) {
                        Icon(
                            Icons.AutoMirrored.Filled.Send,
                            contentDescription = "Envoyer vocal",
                            tint = MaterialTheme.colorScheme.onPrimary
                        )
                    }
                } else {
                    IconButton(onClick = { photoPicker.launch("image/*") }) {
                        Icon(Icons.Default.AddPhotoAlternate, contentDescription = "Photo")
                    }
                    OutlinedTextField(
                        value = textInput,
                        onValueChange = {
                            if (it.length <= 500) {
                                textInput = it
                                onTypingChanged(it.trim().isNotEmpty())
                            }
                        },
                        placeholder = { Text("Message") },
                        maxLines = 4,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(24.dp),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = {
                            val msg = textInput
                            if (msg.trim().isNotEmpty()) {
                                textInput = ""
                                onSendText(msg)
                            }
                        })
                    )
                    if (textInput.trim().isNotEmpty()) {
                        IconButton(
                            onClick = {
                                val msg = textInput
                                textInput = ""
                                onSendText(msg)
                            },
                            modifier = Modifier
                                .size(44.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.primary)
                        ) {
                            Icon(
                                Icons.AutoMirrored.Filled.Send,
                                contentDescription = "Envoyer",
                                tint = MaterialTheme.colorScheme.onPrimary
                            )
                        }
                    } else {
                        IconButton(onClick = {
                            val granted = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.RECORD_AUDIO
                            ) == PackageManager.PERMISSION_GRANTED
                            if (granted) {
                                if (voiceRecorder.start()) {
                                    isRecording = true
                                    onRecordingChanged(true)
                                } else {
                                    onShowToast("Micro indisponible.")
                                }
                            } else {
                                micPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                            }
                        }) {
                            Icon(Icons.Default.Mic, contentDescription = "Vocal")
                        }
                    }
                }
            }
        }
    }

    if (pendingPhotoUri != null) {
        AlertDialog(
            onDismissRequest = { pendingPhotoUri = null },
            title = { Text("Envoyer une photo") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = photoCaption,
                        onValueChange = { if (it.length <= 500) photoCaption = it },
                        label = { Text("Légende (optionnel)") },
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.clickable { photoOnce = !photoOnce }
                    ) {
                        Checkbox(checked = photoOnce, onCheckedChange = { photoOnce = it })
                        Icon(Icons.Default.VisibilityOff, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Vue unique (éphémère)")
                    }
                }
            },
            confirmButton = {
                Button(onClick = {
                    val uri = pendingPhotoUri ?: return@Button
                    pendingPhotoUri = null
                    onSendPhoto(uri, photoCaption, photoOnce)
                }) { Text("Envoyer") }
            },
            dismissButton = {
                TextButton(onClick = { pendingPhotoUri = null }) { Text("Annuler") }
            }
        )
    }

    if (selectedMsg != null) {
        val m = selectedMsg!!
        val msgId = m.optString("id")
        val isMine = m.optString("by") == ui.playerId
        ModalBottomSheet(onDismissRequest = { selectedMsg = null }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly
                ) {
                    listOf("❤️", "😂", "🔥", "😮", "😢").forEach { emoji ->
                        Text(
                            text = emoji,
                            fontSize = 28.sp,
                            modifier = Modifier
                                .clip(CircleShape)
                                .clickable {
                                    onToggleReaction(msgId, emoji)
                                    selectedMsg = null
                                }
                                .padding(8.dp)
                        )
                    }
                }
                OutlinedButton(
                    onClick = {
                        onSetReply(m)
                        selectedMsg = null
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Répondre")
                }
                if (isMine) {
                    OutlinedButton(
                        onClick = {
                            onDeleteMessage(msgId)
                            selectedMsg = null
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Supprimer le message", color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
    }

    if (zoomedBitmapUrl != null) {
        val bmp = remember(zoomedBitmapUrl) { MediaHelpers.decodeDataUrlBitmap(zoomedBitmapUrl!!) }
        Dialog(
            onDismissRequest = { zoomedBitmapUrl = null },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background.copy(alpha = 0.96f))
                    .clickable { zoomedBitmapUrl = null },
                contentAlignment = Alignment.Center
            ) {
                if (bmp != null) {
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = "Photo",
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                        contentScale = ContentScale.Fit
                    )
                }
                IconButton(
                    onClick = { zoomedBitmapUrl = null },
                    modifier = Modifier.align(Alignment.TopEnd).padding(16.dp)
                ) {
                    Icon(Icons.Default.Close, contentDescription = "Fermer")
                }
            }
        }
    }

    if (ui.ephemeralViewer != null) {
        val ep = ui.ephemeralViewer
        val bmp = remember(ep.imgDataUrl) { MediaHelpers.decodeDataUrlBitmap(ep.imgDataUrl) }
        Dialog(
            onDismissRequest = onCloseEphemeral,
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.background)
                    .clickable(onClick = onCloseEphemeral),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(16.dp)) {
                    Text("Photo éphémère · ${ep.byName}", fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(12.dp))
                    if (bmp != null) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = "Photo éphémère",
                            modifier = Modifier.fillMaxWidth().heightIn(max = 520.dp),
                            contentScale = ContentScale.Fit
                        )
                    }
                    if (ep.caption.isNotBlank()) {
                        Spacer(Modifier.height(10.dp))
                        Text(ep.caption)
                    }
                    Spacer(Modifier.height(16.dp))
                    TextButton(onClick = onCloseEphemeral) { Text("Fermer") }
                }
            }
        }
    }

    if (confirmDeleteRoom) {
        AlertDialog(
            onDismissRequest = { confirmDeleteRoom = false },
            title = { Text("Supprimer ce duo ?") },
            text = { Text("Tous les messages et médias de ce salon seront définitivement supprimés.") },
            confirmButton = {
                Button(onClick = {
                    confirmDeleteRoom = false
                    onDeleteRoom()
                }) { Text("Supprimer") }
            },
            dismissButton = {
                TextButton(onClick = { confirmDeleteRoom = false }) { Text("Annuler") }
            }
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MessageBubbleRow(
    msg: JSONObject,
    isMine: Boolean,
    isSending: Boolean,
    playingAudioId: String?,
    onToggleAudio: (String, String) -> Unit,
    onZoomImage: (String) -> Unit,
    onOpenOnce: () -> Unit,
    onLongClick: () -> Unit
) {
    val msgId = msg.optString("id")
    val ts = msg.optLong("ts", System.currentTimeMillis())
    val timeStr = remember(ts) { SimpleDateFormat("HH:mm", Locale.FRANCE).format(Date(ts)) }
    val text = msg.optString("t")
    val imgUrl = msg.optString("img")
    val audUrl = msg.optString("audio")
    val audDur = msg.optInt("dur", 0)
    val once = msg.optBoolean("once", false)
    val viewed = msg.optBoolean("viewed", false)
    val replyObj = msg.optJSONObject("replyTo")
    val reactObj = msg.optJSONObject("react")
    val reactions = remember(reactObj?.toString()) {
        buildList {
            if (reactObj != null) {
                val it = reactObj.keys()
                while (it.hasNext()) {
                    val v = reactObj.optString(it.next())
                    if (v.isNotBlank()) add(v)
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (isSending) 0.72f else 1f),
        horizontalAlignment = if (isMine) Alignment.End else Alignment.Start
    ) {
        Surface(
            color = if (isMine) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
            contentColor = if (isMine) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
            shape = RoundedCornerShape(
                topStart = 18.dp,
                topEnd = 18.dp,
                bottomStart = if (isMine) 18.dp else 6.dp,
                bottomEnd = if (isMine) 6.dp else 18.dp
            ),
            modifier = Modifier
                .widthIn(max = 300.dp)
                .combinedClickable(onClick = {}, onLongClick = onLongClick)
        ) {
            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                if (replyObj != null) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(
                                if (isMine) MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.12f)
                                else MaterialTheme.colorScheme.surfaceVariant
                            )
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    ) {
                        Text(
                            replyObj.optString("who"),
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            replyObj.optString("preview"),
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                }

                when {
                    once -> {
                        val label = when {
                            viewed -> "Photo vue unique ouverte"
                            isMine -> "Photo vue unique envoyée"
                            else -> "Ouvrir la photo (vue unique)"
                        }
                        if (!viewed && !isMine) {
                            OutlinedButton(onClick = onOpenOnce) {
                                Icon(Icons.Default.VisibilityOff, null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(label)
                            }
                        } else {
                            Text(label, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                        }
                    }
                    imgUrl.isNotBlank() -> {
                        val bmp = remember(imgUrl) { MediaHelpers.decodeDataUrlBitmap(imgUrl) }
                        if (bmp != null) {
                            Image(
                                bitmap = bmp.asImageBitmap(),
                                contentDescription = "Photo",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(max = 220.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable { onZoomImage(imgUrl) }
                            )
                        }
                        if (text.isNotBlank()) {
                            Spacer(Modifier.height(6.dp))
                            Text(text, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    audUrl.isNotBlank() -> {
                        val playing = playingAudioId == msgId
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            IconButton(
                                onClick = { onToggleAudio(msgId, audUrl) },
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (isMine) MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.18f)
                                        else MaterialTheme.colorScheme.primary.copy(alpha = 0.18f)
                                    )
                            ) {
                                Icon(
                                    imageVector = if (playing) Icons.Default.Pause else Icons.Default.PlayArrow,
                                    contentDescription = "Lire vocal"
                                )
                            }
                            Text(
                                text = "Vocal · 0:${audDur.toString().padStart(2, '0')}",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }
                    else -> {
                        Text(text, style = MaterialTheme.typography.bodyMedium)
                    }
                }

                Spacer(Modifier.height(2.dp))
                Text(
                    text = if (isSending) "$timeStr · …" else timeStr,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (isMine) MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.72f)
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.align(Alignment.End)
                )
            }
        }

        if (reactions.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .padding(top = 2.dp, start = 6.dp, end = 6.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 6.dp, vertical = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                reactions.forEach { r -> Text(r, fontSize = 13.sp) }
            }
        }
    }
}
