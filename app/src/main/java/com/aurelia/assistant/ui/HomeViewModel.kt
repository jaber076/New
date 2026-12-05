package com.aurelia.assistant.ui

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
