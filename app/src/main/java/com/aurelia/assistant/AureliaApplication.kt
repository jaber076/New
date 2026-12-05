package com.aurelia.assistant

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
