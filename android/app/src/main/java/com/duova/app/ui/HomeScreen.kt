package com.duova.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.GroupAdd
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    ui: DuovaUiState,
    onRefresh: () -> Unit,
    onOpenRoom: (String) -> Unit,
    onCreateRoom: (String, String) -> Unit,
    onJoinInvite: (String) -> Unit,
    onUpdateName: (String) -> Unit,
    onGenerateTransfer: () -> Unit,
    onImportTransfer: (String) -> Unit,
    onSetPin: (String) -> Unit,
    onClearPin: () -> Unit,
    onLockNow: () -> Unit,
    onToggleDiscreet: (Boolean) -> Unit,
    onToggleNotifications: (Boolean) -> Unit,
    onToggleLiveService: (Boolean) -> Unit,
    onTestNotification: () -> Unit,
    onRequestNotifPermission: () -> Unit,
    onSaveServerUrl: (String) -> Unit,
    onShowToast: (String) -> Unit
) {
    var showCreate by remember { mutableStateOf(false) }
    var showJoin by remember { mutableStateOf(false) }
    var showAccount by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("DUOVA", fontWeight = FontWeight.Bold)
                        Text(
                            text = "Bonjour ${ui.playerName}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                ),
                actions = {
                    if (ui.hasPin) {
                        IconButton(onClick = onLockNow) {
                            Icon(Icons.Default.Lock, contentDescription = "Verrouiller")
                        }
                    }
                    IconButton(onClick = onRefresh) {
                        Icon(Icons.Default.Refresh, contentDescription = "Actualiser")
                    }
                    IconButton(onClick = { showAccount = true }) {
                        Icon(Icons.Default.Person, contentDescription = "Compte")
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Button(
                    onClick = { showCreate = true },
                    modifier = Modifier.weight(1f).height(48.dp),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Nouveau duo")
                }
                OutlinedButton(
                    onClick = { showJoin = true },
                    modifier = Modifier.weight(1f).height(48.dp),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Icon(Icons.Default.GroupAdd, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Rejoindre")
                }
            }

            Spacer(Modifier.height(10.dp))
            Text(
                text = "Mes duos",
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.height(8.dp))

            if (ui.rooms.isEmpty()) {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    shape = RoundedCornerShape(18.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(
                            "Aucun duo pour le moment",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Crée un nouveau duo, colle un lien d'invitation, ou importe ton compte PWA depuis l'icône Compte en haut à droite.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 24.dp)
                ) {
                    items(ui.rooms, key = { it.code }) { room ->
                        RoomRowCard(room = room, onClick = { onOpenRoom(room.code) })
                    }
                }
            }
        }
    }

    if (showCreate) {
        CreateDuoDialog(
            onDismiss = { showCreate = false },
            onConfirm = { name, rel ->
                showCreate = false
                onCreateRoom(name, rel)
            }
        )
    }

    if (showJoin) {
        JoinDuoDialog(
            onDismiss = { showJoin = false },
            onConfirm = { raw ->
                showJoin = false
                onJoinInvite(raw)
            }
        )
    }

    if (showAccount) {
        AccountSheet(
            ui = ui,
            onDismiss = { showAccount = false },
            onUpdateName = onUpdateName,
            onGenerateTransfer = onGenerateTransfer,
            onImportTransfer = onImportTransfer,
            onSetPin = onSetPin,
            onClearPin = onClearPin,
            onToggleDiscreet = onToggleDiscreet,
            onToggleNotifications = onToggleNotifications,
            onToggleLiveService = onToggleLiveService,
            onTestNotification = onTestNotification,
            onRequestNotifPermission = onRequestNotifPermission,
            onSaveServerUrl = onSaveServerUrl,
            onShowToast = onShowToast
        )
    }
}

@Composable
private fun RoomRowCard(room: RoomSummary, onClick: () -> Unit) {
    val timeLabel = remember(room.lastTs) {
        if (room.lastTs <= 0L) "" else SimpleDateFormat("HH:mm", Locale.FRANCE).format(Date(room.lastTs))
    }
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        shape = RoundedCornerShape(18.dp)
    ) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(46.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.16f))
                    .border(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.5f), CircleShape),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = room.title.firstOrNull()?.uppercase() ?: "D",
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.primary
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = room.title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    if (room.streak > 0) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.14f))
                                .padding(horizontal = 7.dp, vertical = 2.dp)
                        ) {
                            Icon(
                                Icons.Default.LocalFireDepartment,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                "${room.streak}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
                Spacer(Modifier.height(3.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = room.lastPreview,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    if (timeLabel.isNotEmpty()) {
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = timeLabel,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CreateDuoDialog(
    onDismiss: () -> Unit,
    onConfirm: (String, String) -> Unit
) {
    var duoName by remember { mutableStateOf("") }
    var relation by remember { mutableStateOf("couple") }
    val rels = listOf(
        "couple" to "Couple",
        "decouverte" to "Découverte",
        "amis" to "Amis",
        "distance" to "À distance",
        "famille" to "Famille"
    )
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Créer un duo") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = duoName,
                    onValueChange = { if (it.length <= 40) duoName = it },
                    label = { Text("Nom du duo (optionnel)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Text("Type de lien", style = MaterialTheme.typography.labelMedium)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    rels.take(3).forEach { (id, lbl) ->
                        FilterChip(
                            selected = relation == id,
                            onClick = { relation = id },
                            label = { Text(lbl) }
                        )
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    rels.drop(3).forEach { (id, lbl) ->
                        FilterChip(
                            selected = relation == id,
                            onClick = { relation = id },
                            label = { Text(lbl) }
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(onClick = { onConfirm(duoName, relation) }) {
                Text("Créer")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Annuler") }
        }
    )
}

@Composable
private fun JoinDuoDialog(
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var input by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Rejoindre un duo") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Colle le lien d'invitation secret reçu depuis la PWA ou l'app, ou le code à 5 lettres.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    label = { Text("Lien d'invitation ou code") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(input) },
                enabled = input.trim().length >= 5
            ) {
                Text("Rejoindre")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Annuler") }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AccountSheet(
    ui: DuovaUiState,
    onDismiss: () -> Unit,
    onUpdateName: (String) -> Unit,
    onGenerateTransfer: () -> Unit,
    onImportTransfer: (String) -> Unit,
    onSetPin: (String) -> Unit,
    onClearPin: () -> Unit,
    onToggleDiscreet: (Boolean) -> Unit,
    onToggleNotifications: (Boolean) -> Unit,
    onToggleLiveService: (Boolean) -> Unit,
    onTestNotification: () -> Unit,
    onRequestNotifPermission: () -> Unit,
    onSaveServerUrl: (String) -> Unit,
    onShowToast: (String) -> Unit
) {
    val clipboard = LocalClipboardManager.current
    var nameDraft by remember(ui.playerName) { mutableStateOf(ui.playerName) }
    var importDraft by remember { mutableStateOf("") }
    var pinDraft by remember { mutableStateOf("") }
    var serverDraft by remember(ui.serverUrl) { mutableStateOf(ui.serverUrl) }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("Compte & Sync PWA", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = nameDraft,
                    onValueChange = { if (it.length <= 20) nameDraft = it },
                    label = { Text("Ton prénom") },
                    singleLine = true,
                    modifier = Modifier.weight(1f)
                )
                Button(onClick = { onUpdateName(nameDraft); onShowToast("Prénom enregistré") }) {
                    Text("OK")
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Synchronisation multi-appareils (PWA ↔ APK)", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                OutlinedButton(onClick = onGenerateTransfer, modifier = Modifier.fillMaxWidth()) {
                    Text("Générer un code de transfert (12 car.)")
                }
                if (ui.transferCode.isNotBlank()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                            .padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(ui.transferCode, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                        IconButton(onClick = {
                            clipboard.setText(AnnotatedString(ui.transferCode))
                            onShowToast("Code copié")
                        }) {
                            Icon(Icons.Default.ContentCopy, contentDescription = "Copier")
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = importDraft,
                        onValueChange = { importDraft = it.uppercase() },
                        label = { Text("Importer un code 12 car.") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    Button(
                        onClick = { onImportTransfer(importDraft); importDraft = "" },
                        enabled = importDraft.replace(Regex("[^A-Z0-9]"), "").length == 12
                    ) {
                        Text("Importer")
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Notifications", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                val statusLabel = when {
                    !ui.notifPermGranted -> "Permission système requise sur Android"
                    ui.fcmAvailable && ui.serverFcmConfigured -> "Push instantané FCM actif (même app fermée)"
                    ui.liveServiceEnabled -> "Veille temps réel active (instantané sans Firebase)"
                    else -> "Synchronisation périodique (~15 min)"
                }
                Text(
                    text = statusLabel,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                if (!ui.notifPermGranted) {
                    Button(onClick = onRequestNotifPermission, modifier = Modifier.fillMaxWidth()) {
                        Text("Autoriser les notifications")
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Notifications en arrière-plan")
                    Switch(checked = ui.notificationsEnabled, onCheckedChange = onToggleNotifications)
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Notifications discrètes (masquer contenu)")
                    Switch(checked = ui.discreetPush, onCheckedChange = onToggleDiscreet)
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text("Veille temps réel (sans Firebase)")
                        Text(
                            "Réception instantanée même app réduite",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Switch(checked = ui.liveServiceEnabled, onCheckedChange = onToggleLiveService)
                }
                OutlinedButton(onClick = onTestNotification, modifier = Modifier.fillMaxWidth()) {
                    Text("Tester une notification")
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Sécurité par code PIN", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                if (ui.hasPin) {
                    OutlinedButton(onClick = onClearPin, modifier = Modifier.fillMaxWidth()) {
                        Text("Désactiver le code PIN")
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedTextField(
                            value = pinDraft,
                            onValueChange = { if (it.length <= 4 && it.all { c -> c.isDigit() }) pinDraft = it },
                            label = { Text("PIN à 4 chiffres") },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        Button(onClick = { onSetPin(pinDraft); pinDraft = "" }, enabled = pinDraft.length == 4) {
                            Text("Activer")
                        }
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Serveur DUOVA", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = serverDraft,
                        onValueChange = { serverDraft = it },
                        label = { Text("URL du serveur") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    Button(onClick = { onSaveServerUrl(serverDraft) }) {
                        Text("Sauver")
                    }
                }
            }
        }
    }
}
