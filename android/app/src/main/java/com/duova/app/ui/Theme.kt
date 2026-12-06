package com.duova.app.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object DuovaColors {
    val Gold = Color(0xFFD8B878)
    val GoldDeep = Color(0xFFB98A40)
    val ObsidianBg = Color(0xFF0B0C10)
    val ObsidianSurface = Color(0xFF15171F)
    val ObsidianElevated = Color(0xFF1E212B)
    val ObsidianBorder = Color(0xFF2B2F3D)
    val TextPrimaryDark = Color(0xFFF5F5F7)
    val TextMutedDark = Color(0xFF9AA0AE)

    val AlabasterBg = Color(0xFFF7F5F0)
    val AlabasterSurface = Color(0xFFFFFFFF)
    val AlabasterElevated = Color(0xFFEFECE4)
    val AlabasterBorder = Color(0xFFE2DDD2)
    val TextPrimaryLight = Color(0xFF14151A)
    val TextMutedLight = Color(0xFF6B6F7B)

    val Success = Color(0xFF34D399)
    val Danger = Color(0xFFF87171)
}

private val DarkScheme = darkColorScheme(
    primary = DuovaColors.Gold,
    onPrimary = Color(0xFF17130A),
    secondary = DuovaColors.GoldDeep,
    onSecondary = Color(0xFF17130A),
    background = DuovaColors.ObsidianBg,
    onBackground = DuovaColors.TextPrimaryDark,
    surface = DuovaColors.ObsidianSurface,
    onSurface = DuovaColors.TextPrimaryDark,
    surfaceVariant = DuovaColors.ObsidianElevated,
    onSurfaceVariant = DuovaColors.TextMutedDark,
    outline = DuovaColors.ObsidianBorder,
    error = DuovaColors.Danger
)

private val LightScheme = lightColorScheme(
    primary = DuovaColors.GoldDeep,
    onPrimary = Color.White,
    secondary = DuovaColors.Gold,
    onSecondary = Color(0xFF17130A),
    background = DuovaColors.AlabasterBg,
    onBackground = DuovaColors.TextPrimaryLight,
    surface = DuovaColors.AlabasterSurface,
    onSurface = DuovaColors.TextPrimaryLight,
    surfaceVariant = DuovaColors.AlabasterElevated,
    onSurfaceVariant = DuovaColors.TextMutedLight,
    outline = DuovaColors.AlabasterBorder,
    error = DuovaColors.Danger
)

@Composable
fun DuovaTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkScheme else LightScheme,
        content = content
    )
}
