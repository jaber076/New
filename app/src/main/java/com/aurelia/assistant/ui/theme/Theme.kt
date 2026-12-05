package com.aurelia.assistant.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// Deep Navy + Single Gold Accent (Dark)
val NavyCanvas = Color(0xFF09111E)
val NavySurface = Color(0xFF101C30)
val NavySurfaceElevated = Color(0xFF172742)
val GoldAccentDark = Color(0xFFD4AF37)
val IvoryText = Color(0xFFF2EFE9)
val SlateMutedDark = Color(0xFF96A5BC)
val HairlineDark = Color(0xFF21324D)

// Crisp Alabaster + Refined Burnished Gold Accent (Light)
val AlabasterCanvas = Color(0xFFF8F7F4)
val PorcelainSurface = Color(0xFFFFFFFF)
val WarmMistElevated = Color(0xFFEFEDE7)
val GoldAccentLight = Color(0xFFB38B1D)
val InkText = Color(0xFF0E1726)
val SlateMutedLight = Color(0xFF556277)
val HairlineLight = Color(0xFFE2DFD7)

private val AureliaDarkColors = darkColorScheme(
    primary = GoldAccentDark,
    onPrimary = NavyCanvas,
    background = NavyCanvas,
    onBackground = IvoryText,
    surface = NavySurface,
    onSurface = IvoryText,
    surfaceVariant = NavySurfaceElevated,
    onSurfaceVariant = SlateMutedDark,
    outline = HairlineDark,
)

private val AureliaLightColors = lightColorScheme(
    primary = GoldAccentLight,
    onPrimary = Color.White,
    background = AlabasterCanvas,
    onBackground = InkText,
    surface = PorcelainSurface,
    onSurface = InkText,
    surfaceVariant = WarmMistElevated,
    onSurfaceVariant = SlateMutedLight,
    outline = HairlineLight,
)

private val AureliaTypography = Typography(
    // Serif strictly for the editorial greeting
    headlineLarge = TextStyle(
        fontFamily = FontFamily.Serif,
        fontWeight = FontWeight.Medium,
        fontSize = 32.sp,
        lineHeight = 38.sp,
        letterSpacing = (-0.2).sp,
    ),
    // Sans-serif for all state labels, transcript, and controls
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 16.sp,
        lineHeight = 22.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 15.sp,
        lineHeight = 23.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Medium,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontWeight = FontWeight.Normal,
        fontSize = 11.sp,
        lineHeight = 16.sp,
    ),
)

@Composable
fun AureliaTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) AureliaDarkColors else AureliaLightColors,
        typography = AureliaTypography,
        content = content,
    )
}
