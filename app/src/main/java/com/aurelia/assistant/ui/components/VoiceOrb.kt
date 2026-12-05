package com.aurelia.assistant.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aurelia.assistant.data.AssistantState

@Composable
fun VoiceOrb(
    assistantState: AssistantState,
    audioLevel: Float,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val accent = MaterialTheme.colorScheme.primary
    val surface = MaterialTheme.colorScheme.surface
    val onAccent = MaterialTheme.colorScheme.onPrimary

    val transition = rememberInfiniteTransition(label = "orbPulse")
    val breathe by transition.animateFloat(
        initialValue = 0.96f,
        targetValue = 1.06f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = when (assistantState) {
                    AssistantState.THINKING -> 900
                    AssistantState.SPEAKING -> 1100
                    AssistantState.LISTENING -> 1600
                    AssistantState.IDLE -> 2600
                },
                easing = FastOutSlowInEasing,
            ),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "breathe",
    )

    val reactiveBoost by animateFloatAsState(
        targetValue = if (assistantState == AssistantState.LISTENING) audioLevel * 0.22f else 0f,
        animationSpec = tween(durationMillis = 90),
        label = "audioLevel",
    )

    val isActive = assistantState != AssistantState.IDLE
    val accessibilityText = if (isActive) "Stop voice session" else "Start voice session"

    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .size(168.dp)
            .clip(CircleShape)
            .semantics { contentDescription = accessibilityText }
            .clickable(
                role = Role.Button,
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClick,
            ),
    ) {
        Canvas(modifier = Modifier.size(168.dp)) {
            val baseRadius = size.minDimension * 0.34f
            val outerRing = baseRadius * (breathe + reactiveBoost) * 1.24f
            val midRing = baseRadius * (1.08f + reactiveBoost * 0.6f)

            if (isActive) {
                drawCircle(
                    color = accent.copy(alpha = 0.14f),
                    radius = outerRing,
                )
                drawCircle(
                    color = accent.copy(alpha = 0.36f),
                    radius = midRing,
                    style = Stroke(width = 2.dp.toPx()),
                )
            } else {
                drawCircle(
                    color = accent.copy(alpha = 0.24f),
                    radius = baseRadius * 1.12f,
                    style = Stroke(width = 1.5.dp.toPx()),
                )
            }

            // Core tactile orb
            drawCircle(
                brush = Brush.radialGradient(
                    colors = if (isActive) {
                        listOf(accent.copy(alpha = 0.96f), accent.copy(alpha = 0.78f))
                    } else {
                        listOf(surface, surface.copy(alpha = 0.92f))
                    },
                ),
                radius = baseRadius,
            )

            drawCircle(
                color = if (isActive) Color.Transparent else accent.copy(alpha = 0.55f),
                radius = baseRadius,
                style = Stroke(width = 1.5.dp.toPx()),
            )
        }

        Icon(
            imageVector = if (isActive) Icons.Rounded.Stop else Icons.Rounded.Mic,
            contentDescription = null,
            tint = if (isActive) onAccent else accent,
            modifier = Modifier.size(34.dp),
        )
    }
}
