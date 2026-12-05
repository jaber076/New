package com.aurelia.assistant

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
