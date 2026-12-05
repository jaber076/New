package com.aurelia.assistant.tools

/**
 * Contract for modular assistant actions (Step 2+: alarms, calls, messaging, device controls).
 * Kept intentionally lightweight so new Android tools register cleanly into [ToolRegistry].
 */
data class ToolParameter(
    val name: String,
    val type: String, // "STRING", "INTEGER", "NUMBER", "BOOLEAN"
    val description: String,
    val required: Boolean = true,
)

data class ToolSchema(
    val name: String,
    val description: String,
    val parameters: List<ToolParameter> = emptyList(),
)

sealed interface ToolResult {
    data class Success(val payloadJson: String) : ToolResult
    data class Failure(val message: String) : ToolResult
}

interface Tool {
    val schema: ToolSchema
    suspend fun execute(argumentsJson: String): ToolResult
}
