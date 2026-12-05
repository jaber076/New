package com.aurelia.assistant.tools

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap

/**
 * Central registry for phone-control tools.
 * Empty in Step 1 (voice foundation only); Step 2 registers concrete [Tool] modules here.
 */
class ToolRegistry {
    private val tools = ConcurrentHashMap<String, Tool>()

    fun register(tool: Tool) {
        tools[tool.schema.name] = tool
    }

    fun unregister(name: String) {
        tools.remove(name)
    }

    fun find(name: String): Tool? = tools[name]

    fun isEmpty(): Boolean = tools.isEmpty()

    fun allSchemas(): List<ToolSchema> = tools.values.map { it.schema }

    suspend fun dispatch(name: String, argumentsJson: String): ToolResult {
        val tool = tools[name]
            ?: return ToolResult.Failure("Tool '$name' is not registered.")
        return runCatching { tool.execute(argumentsJson) }
            .getOrElse { ToolResult.Failure(it.message ?: "Tool execution failed") }
    }

    /** Serializes registered tools for the Gemini Live setup frame. */
    fun toGeminiFunctionDeclarations(): JsonArray = buildJsonArray {
        allSchemas().forEach { schema ->
            add(buildToolDeclaration(schema))
        }
    }

    private fun buildToolDeclaration(schema: ToolSchema): JsonObject = buildJsonObject {
        put("name", schema.name)
        put("description", schema.description)
        put("parameters", buildJsonObject {
            put("type", "OBJECT")
            put("properties", buildJsonObject {
                schema.parameters.forEach { param ->
                    put(param.name, buildJsonObject {
                        put("type", param.type)
                        put("description", param.description)
                    })
                }
            })
            val requiredParams = schema.parameters.filter { it.required }
            if (requiredParams.isNotEmpty()) {
                put("required", buildJsonArray {
                    requiredParams.forEach { add(JsonPrimitive(it.name)) }
                })
            }
        })
    }
}
