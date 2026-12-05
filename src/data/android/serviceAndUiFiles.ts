import type { AndroidProjectFile } from './gradleFiles';

export const SERVICE_AND_UI_FILES: AndroidProjectFile[] = [
  {
    path: 'app/src/main/java/com/aurelia/assistant/service/VoiceAssistantService.kt',
    fileName: 'VoiceAssistantService.kt',
    packageGroup: 'service',
    language: 'kotlin',
    summary: 'Microphone Foreground Service keeping the voice session reliable while keeping UI completely unblocked.',
    code: `package com.aurelia.assistant.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Binder
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.aurelia.assistant.AureliaApplication
import com.aurelia.assistant.voice.VoiceSessionController

class VoiceAssistantService : Service() {

    inner class LocalBinder : Binder() {
        fun controller(): VoiceSessionController =
            (application as AureliaApplication).voiceController
    }

    private val binder = LocalBinder()

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                val notification = buildNotification()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
            }
            ACTION_STOP -> {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder = binder

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Voice Assistant Session",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Keeps Aurelia microphone streaming active."
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Aurelia")
            .setContentText("Voice session active")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .setSilent(true)
            .build()

    companion object {
        const val ACTION_START = "com.aurelia.assistant.action.START"
        const val ACTION_STOP = "com.aurelia.assistant.action.STOP"
        private const val CHANNEL_ID = "aurelia_voice_session"
        private const val NOTIFICATION_ID = 1001
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/AureliaApplication.kt',
    fileName: 'AureliaApplication.kt',
    packageGroup: 'service',
    language: 'kotlin',
    summary: 'Lightweight manual dependency container wiring ToolRegistry, NetworkMonitor, and VoiceSessionController cleanly.',
    code: `package com.aurelia.assistant

import android.app.Application
import com.aurelia.assistant.tools.ToolRegistry
import com.aurelia.assistant.voice.NetworkMonitor
import com.aurelia.assistant.voice.VoiceSessionController

class AureliaApplication : Application() {

    val toolRegistry: ToolRegistry by lazy {
        // Step 1: empty registry ready for Step 2 phone-control tools.
        ToolRegistry()
    }

    val networkMonitor: NetworkMonitor by lazy {
        NetworkMonitor(applicationContext)
    }

    val voiceController: VoiceSessionController by lazy {
        VoiceSessionController(
            context = applicationContext,
            toolRegistry = toolRegistry,
            networkMonitor = networkMonitor,
        )
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/MainActivity.kt',
    fileName: 'MainActivity.kt',
    packageGroup: 'ui',
    language: 'kotlin',
    summary: 'Edge-to-edge Compose host managing RECORD_AUDIO runtime permission and foreground voice service lifecycle.',
    code: `package com.aurelia.assistant

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aurelia.assistant.data.ThemeMode
import com.aurelia.assistant.service.VoiceAssistantService
import com.aurelia.assistant.ui.HomeScreen
import com.aurelia.assistant.ui.HomeViewModel
import com.aurelia.assistant.ui.HomeViewModelFactory
import com.aurelia.assistant.ui.theme.AureliaTheme

class MainActivity : ComponentActivity() {

    private val viewModel: HomeViewModel by viewModels {
        HomeViewModelFactory((application as AureliaApplication).voiceController)
    }

    private val micPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        viewModel.onMicPermissionChanged(granted)
        if (granted) {
            startVoiceForegroundService()
            viewModel.startListening()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val initialGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED
        viewModel.onMicPermissionChanged(initialGranted)

        setContent {
            val state by viewModel.uiState.collectAsStateWithLifecycle()
            val useDarkTheme = when (state.themeMode) {
                ThemeMode.DARK -> true
                ThemeMode.LIGHT -> false
                ThemeMode.SYSTEM -> isSystemInDarkTheme()
            }

            AureliaTheme(darkTheme = useDarkTheme) {
                HomeScreen(
                    state = state,
                    onOrbClick = { handleOrbClick(state.isSessionActive, state.hasMicPermission) },
                    onToggleTheme = viewModel::onToggleTheme,
                )
            }
        }
    }

    private fun handleOrbClick(isSessionActive: Boolean, hasPermission: Boolean) {
        if (isSessionActive) {
            viewModel.stopListening()
            stopVoiceForegroundService()
            return
        }
        if (hasPermission) {
            startVoiceForegroundService()
            viewModel.startListening()
        } else {
            micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    private fun startVoiceForegroundService() {
        val intent = Intent(this, VoiceAssistantService::class.java).apply {
            action = VoiceAssistantService.ACTION_START
        }
        ContextCompat.startForegroundService(this, intent)
    }

    private fun stopVoiceForegroundService() {
        val intent = Intent(this, VoiceAssistantService::class.java).apply {
            action = VoiceAssistantService.ACTION_STOP
        }
        startService(intent)
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/ui/theme/Theme.kt',
    fileName: 'Theme.kt',
    packageGroup: 'ui',
    language: 'kotlin',
    summary: 'Deep navy dark scheme and warm porcelain light scheme with a single gold accent, serif greeting typography, and clean sans UI typography.',
    code: `package com.aurelia.assistant.ui.theme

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
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/ui/components/VoiceOrb.kt',
    fileName: 'VoiceOrb.kt',
    packageGroup: 'ui',
    language: 'kotlin',
    summary: 'Large round tactile orb mic button with gold accent ring, audio-reactive scale, and distinct idle/listening/thinking/speaking animations.',
    code: `package com.aurelia.assistant.ui.components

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
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/ui/components/DebugOverlay.kt',
    fileName: 'DebugOverlay.kt',
    packageGroup: 'ui',
    language: 'kotlin',
    summary: 'Compact monospace overlay displaying speech-end-to-first-audio latency (ms) and the last WebSocket event received.',
    code: `package com.aurelia.assistant.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aurelia.assistant.data.DebugMetrics

@Composable
fun DebugOverlay(
    metrics: DebugMetrics,
    modifier: Modifier = Modifier,
) {
    val latencyLabel = metrics.lastLatencyMs?.let { "\${it} ms" } ?: "-- ms"

    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(10.dp),
        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.85f),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Latency  \$latencyLabel",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
            )
            Text(
                text = "Event  \${metrics.lastEvent}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/ui/HomeViewModel.kt',
    fileName: 'HomeViewModel.kt',
    packageGroup: 'ui',
    language: 'kotlin',
    summary: 'ViewModel exposing StateFlow<SessionUiState> and forwarding orb, permission, and theme intents to VoiceSessionController.',
    code: `package com.aurelia.assistant.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.aurelia.assistant.data.SessionUiState
import com.aurelia.assistant.voice.VoiceSessionController
import kotlinx.coroutines.flow.StateFlow

class HomeViewModel(
    private val controller: VoiceSessionController,
) : ViewModel() {

    val uiState: StateFlow<SessionUiState> = controller.uiState

    fun onMicPermissionChanged(granted: Boolean) {
        controller.setMicPermission(granted)
    }

    fun startListening() {
        controller.startSession()
    }

    fun stopListening() {
        controller.stopSession()
    }

    fun onToggleTheme() {
        controller.toggleTheme()
    }
}

class HomeViewModelFactory(
    private val controller: VoiceSessionController,
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        return HomeViewModel(controller) as T
    }
}
`,
  },
  {
    path: 'app/src/main/java/com/aurelia/assistant/ui/HomeScreen.kt',
    fileName: 'HomeScreen.kt',
    packageGroup: 'ui',
    language: 'kotlin',
    summary: 'Single minimalist Home screen: serif greeting, light/dark toggle, live two-way transcript, large round VoiceOrb, state label, and compact DebugOverlay.',
    code: `package com.aurelia.assistant.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.aurelia.assistant.data.SessionUiState
import com.aurelia.assistant.data.Speaker
import com.aurelia.assistant.data.ThemeMode
import com.aurelia.assistant.data.TranscriptEntry
import com.aurelia.assistant.ui.components.DebugOverlay
import com.aurelia.assistant.ui.components.VoiceOrb
import java.util.Calendar

@Composable
fun HomeScreen(
    state: SessionUiState,
    onOrbClick: () -> Unit,
    onToggleTheme: () -> Unit,
) {
    val greeting = remember { timeBasedGreeting() }
    val listState = rememberLazyListState()

    LaunchedEffect(state.transcript.size, state.transcript.lastOrNull()?.text) {
        if (state.transcript.isNotEmpty()) {
            listState.animateScrollToItem(state.transcript.lastIndex)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 24.dp, vertical = 16.dp),
    ) {
        // Top header: Serif greeting + Light/Dark toggle
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = greeting,
                style = MaterialTheme.typography.headlineLarge,
                color = MaterialTheme.colorScheme.onBackground,
            )
            IconButton(onClick = onToggleTheme) {
                Icon(
                    imageVector = if (state.themeMode == ThemeMode.DARK) {
                        Icons.Outlined.LightMode
                    } else {
                        Icons.Outlined.DarkMode
                    },
                    contentDescription = "Switch light or dark theme",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        // Live two-way transcript
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
        ) {
            if (state.transcript.isEmpty()) {
                Column(
                    modifier = Modifier.align(Alignment.Center),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = "Speak naturally in Bangla, Banglish, English, or Hindi.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                    )
                }
            } else {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    items(state.transcript, key = { it.id }) { entry ->
                        TranscriptBubble(entry)
                    }
                }
            }
        }

        // Error line if API key or permission is missing
        state.errorMessage?.let { error ->
            Text(
                text = error,
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 8.dp),
            )
        }

        // Focal anchor: Large round orb + state label
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            VoiceOrb(
                assistantState = state.assistantState,
                audioLevel = state.audioLevel,
                onClick = onOrbClick,
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = state.assistantState.label,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onBackground,
            )
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Compact debug overlay
        DebugOverlay(metrics = state.debug)
    }
}

@Composable
private fun TranscriptBubble(entry: TranscriptEntry) {
    val isUser = entry.speaker == Speaker.USER
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = if (isUser) {
                MaterialTheme.colorScheme.surfaceVariant
            } else {
                MaterialTheme.colorScheme.surface
            },
        ) {
            Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                Text(
                    text = if (isUser) "You" else "Aurelia",
                    style = MaterialTheme.typography.labelMedium,
                    color = if (isUser) {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    } else {
                        MaterialTheme.colorScheme.primary
                    },
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = entry.text,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

private fun timeBasedGreeting(): String {
    val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
    return when (hour) {
        in 5..11 -> "Good morning."
        in 12..16 -> "Good afternoon."
        in 17..21 -> "Good evening."
        else -> "Good night."
    }
}
`,
  },
];
