import { writeFileSync, mkdirSync, readFileSync } from "fs";
import { dirname } from "path";
import { Task, ToolResult } from "../types.js";
import { LLMClient, LLMMessage } from "../llm/index.js";
import { loadState, saveState } from "../agent/context.js";
import { CODE_PROMPTS } from "./prompts.js";

const SWIFT_SYSTEM_PROMPT = `
You are Kror. Generate production-ready Swift code.
Rules:
- No // MOCK: comments. All ViewModels make real async API calls.
- Target iOS 16+ / Swift 5.8. Do NOT use iOS 17+ APIs.
- Use ObservableObject + @Published for ViewModels (NOT @Observable — that requires iOS 17)
- Do NOT use SwiftData or @Model (requires iOS 17). Use Codable structs instead.
- Do NOT use ContentUnavailableView (requires iOS 17). Use a custom error view.
- Use async/await throughout. No completion handlers.
- Every async function has do/catch. Errors exposed as @Published var error: Error?
- isLoading and error are always present on ViewModels with async calls
- Use .task modifier for data loading, not .onAppear
- No // TODO:, // FIXME:, or placeholder comments
- Every View file MUST include a PreviewProvider struct at the bottom for Xcode SwiftUI Previews.
  Use the iOS 16 syntax: struct <ViewName>_Previews: PreviewProvider { static var previews: some View { ... } }
  Do NOT use the #Preview macro (iOS 17+ only).
- Return output using BEGIN_FILE / END_FILE markers. Each file must be wrapped like:

BEGIN_FILE:AppName/Features/Home/HomeView.swift
import SwiftUI
// full file content here
END_FILE

This is mandatory. Every file must start with BEGIN_FILE:path and end with END_FILE on its own line.
`.trim();

export class CodeWriterTool {
  private llm: LLMClient;
  private model: string;

  constructor(llm: LLMClient, model: string) {
    this.llm = llm;
    this.model = model;
  }

  async run(task: Task, projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const promptFn = CODE_PROMPTS[task.action];

    if (!promptFn) {
      return {
        success: false,
        output: `Unknown action: ${task.action}`,
        error: `code_writer has no action "${task.action}"`,
      };
    }

    // For patch_file, inject current file content into params
    if (task.action === "patch_file" && task.params?.file) {
      try {
        const filePath = `${projectDir}/${task.params.file}`;
        task.params.current_content = readFileSync(filePath, "utf-8");
      } catch {
        // File might not exist yet
      }
    }

    const prompt = promptFn(state, task.params);

    const messages: LLMMessage[] = [
      { role: "user", content: prompt },
    ];

    let files: Record<string, string>;
    let rawResponse = "";

    const response = await this.llm.chat({
      model: this.model,
      maxTokens: 8192,
      system: SWIFT_SYSTEM_PROMPT,
      messages,
    });

    rawResponse = response.text;
    files = parseFilesFromResponse(rawResponse);

    // If no files found, retry once asking explicitly for the right format
    if (Object.keys(files).length === 0) {
      messages.push({
        role: "assistant",
        content: rawResponse,
      });
      messages.push({
        role: "user",
        content:
          "Your response did not use the required format. Rewrite your response wrapping each file with BEGIN_FILE:filepath on its own line before the code, and END_FILE on its own line after the code. Do not use any other format.",
      });

      const retry = await this.llm.chat({
        model: this.model,
        maxTokens: 8192,
        system: SWIFT_SYSTEM_PROMPT,
        messages,
      });

      files = parseFilesFromResponse(retry.text);
    }

    if (Object.keys(files).length === 0) {
      return {
        success: false,
        output: "No files in LLM response",
        error: `code_writer/${task.action}: LLM returned empty file map`,
      };
    }

    const written: string[] = [];
    for (const [relPath, content] of Object.entries(files)) {
      const absPath = `${projectDir}/${relPath}`;
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, content, "utf-8");
      written.push(relPath);
    }

    // Update features_implemented for write_feature_views
    if (task.action === "write_feature_views" && task.params?.feature) {
      const currentState = loadState(projectDir);
      const feature = task.params.feature as string;
      if (!currentState.features_implemented.includes(feature)) {
        currentState.features_implemented.push(feature);
        saveState(projectDir, currentState);
      }
    }

    return { success: true, output: "Files written", filesWritten: written };
  }
}

/**
 * Parse files from LLM response. Supports multiple formats:
 * 1. BEGIN_FILE:path ... END_FILE markers (preferred)
 * 2. Markdown ```swift fences with // FILE: path comments
 * 3. Single file from a markdown code block when only one file expected
 */
function parseFilesFromResponse(text: string): Record<string, string> {
  const files: Record<string, string> = {};

  // Strategy 1: BEGIN_FILE / END_FILE markers
  const beginEndRegex = /BEGIN_FILE:\s*([^\n]+?)\s*\n([\s\S]*?)\nEND_FILE/g;
  let match;
  while ((match = beginEndRegex.exec(text)) !== null) {
    const filepath = match[1].trim();
    const content = match[2].replace(/\s+$/, "");
    if (filepath && content) {
      files[filepath] = content;
    }
  }
  if (Object.keys(files).length > 0) return files;

  // Strategy 2: Markdown fences with file path headers
  // Looks for patterns like:
  //   ### `path/File.swift`  or  **path/File.swift**  or  // path/File.swift
  //   ```swift
  //   ...code...
  //   ```
  const fenceRegex = /(?:#{1,4}\s*`?|(?:\*\*)|(?:\/\/\s*(?:FILE:\s*)?))([^\n`*]+\.swift)`?\**\s*\n\s*```(?:swift)?\s*\n([\s\S]*?)```/g;
  while ((match = fenceRegex.exec(text)) !== null) {
    const filepath = match[1].trim();
    const content = match[2].replace(/\s+$/, "");
    if (filepath && content) {
      files[filepath] = content;
    }
  }
  if (Object.keys(files).length > 0) return files;

  // Strategy 3: Look for ```swift blocks that start with a // FILE: comment
  const fileCommentRegex = /```(?:swift)?\s*\n\/\/\s*(?:FILE:|File:)\s*([^\n]+\.swift)\s*\n([\s\S]*?)```/g;
  while ((match = fileCommentRegex.exec(text)) !== null) {
    const filepath = match[1].trim();
    const content = match[2].replace(/\s+$/, "");
    if (filepath && content) {
      files[filepath] = content;
    }
  }
  if (Object.keys(files).length > 0) return files;

  // Strategy 4: Try JSON format as last resort
  try {
    const jsonStr = extractJSON(text);
    const parsed = JSON.parse(jsonStr);
    if (typeof parsed === "object" && parsed !== null) {
      for (const [key, value] of Object.entries(parsed)) {
        if (key.endsWith(".swift") && typeof value === "string") {
          files[key] = value;
        }
      }
    }
  } catch {
    // Not valid JSON, that's ok
  }

  return files;
}

/**
 * Extract JSON from response that might be wrapped in markdown code fences
 */
function extractJSON(text: string): string {
  let cleaned = text.trim();

  const jsonMatch = cleaned.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (jsonMatch && jsonMatch[1]) {
    cleaned = jsonMatch[1].trim();
  }

  cleaned = cleaned.replace(/^```[\w]*\n?/, "").replace(/\n?```$/, "");

  const jsonStart = cleaned.indexOf("{");
  const jsonEnd = cleaned.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
    cleaned = cleaned.substring(jsonStart, jsonEnd + 1);
  }

  return cleaned.trim();
}
