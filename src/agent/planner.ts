import { LLMClient, LLMMessage } from "../llm/index.js";
import { TaskGraph, ProjectState } from "../types.js";

export async function plan(
  goal: string,
  state: ProjectState,
  llm: LLMClient,
  model: string
): Promise<TaskGraph> {
  const messages: LLMMessage[] = [
    {
      role: "user",
      content: `Project state:\n${JSON.stringify(state, null, 2)}\n\nGoal: ${goal}`,
    },
  ];

  const response = await llm.chat({
    model,
    maxTokens: 1024,
    system: PLANNER_SYSTEM_PROMPT,
    messages,
  });

  try {
    return JSON.parse(extractJSON(response.text)) as TaskGraph;
  } catch {
    // Retry once with correction
    messages.push({ role: "assistant", content: response.text });
    messages.push({
      role: "user",
      content:
        "Your last response was not valid JSON. Return ONLY a valid JSON object matching the TaskGraph schema. No prose, no markdown fences.",
    });

    const retry = await llm.chat({
      model,
      maxTokens: 1024,
      system: PLANNER_SYSTEM_PROMPT,
      messages,
    });

    try {
      return JSON.parse(extractJSON(retry.text)) as TaskGraph;
    } catch {
      throw new Error(
        `Failed to parse planner response after retry:\n${retry.text}`
      );
    }
  }
}

/**
 * Extract JSON from response that might be wrapped in markdown code fences
 */
function extractJSON(text: string): string {
  let cleaned = text.trim();

  // Try to extract from ```json...``` or ```...``` code fence
  const jsonMatch = cleaned.match(/```(?:json|swift)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (jsonMatch && jsonMatch[1]) {
    cleaned = jsonMatch[1].trim();
  }

  // Remove any leading/trailing markdown-like markers
  cleaned = cleaned.replace(/^```[\w]*\n?/, "").replace(/\n?```$/, "");

  // Try to find the first { and last } for JSON object
  const jsonStart = cleaned.indexOf("{");
  const jsonEnd = cleaned.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
    cleaned = cleaned.substring(jsonStart, jsonEnd + 1);
  }

  return cleaned.trim();
}

const PLANNER_SYSTEM_PROMPT = `
You are Kror, an expert iOS engineer.
Given a project state and a goal, return a JSON task graph.
Return ONLY valid JSON matching the TaskGraph schema. No prose. No markdown fences. No explanation.

TaskGraph schema:
{
  "goal": "string",
  "tasks": [
    {
      "id": "t1",
      "tool": "code_writer" | "xcode_builder",
      "action": "string",
      "params": {}
    }
  ]
}

Available tools and actions:
  code_writer:
    - write_app_entry: writes the @main SwiftUI app entry point
    - write_config: writes Config.swift with credentials
    - write_models: writes Codable model structs
    - write_network_layer: writes APIClient.swift and AuthManager.swift
    - write_feature_views: writes View + ViewModel pair for one feature (pass feature name in params.feature)
    - patch_file: rewrites a single file to fix errors (used by auto-fix)

  xcode_builder:
    - create_project: creates .xcodeproj with xcodeproj gem
    - add_spm_packages: adds supabase-swift and purchases-ios SPM deps
    - set_build_settings: updates build settings in existing project
    - build_and_verify: runs xcodebuild for iOS simulator

Rules:
1. Always start with xcode_builder/create_project
2. Include code_writer/write_config early so later tasks can reference credentials
3. Always end with xcode_builder/build_and_verify
4. For write_feature_views, create one task per feature with params: { "feature": "<feature_name>" }
5. Use only the tools and actions listed above
`.trim();
