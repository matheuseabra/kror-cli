import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import type { ProjectState } from "../src/types.js";
import type { LLMClient } from "../src/llm/types.js";

const mockLLM: LLMClient = {
  chat: vi.fn().mockResolvedValue({
    text: `BEGIN_FILE:TestApp/Models/Habit.swift
import Foundation

struct Habit: Codable, Identifiable {
    var id: UUID
    var title: String
}
END_FILE

BEGIN_FILE:TestApp/Models/UserProfile.swift
import Foundation

struct UserProfile: Codable, Identifiable {
    var id: UUID
    var name: String
}
END_FILE`,
  }),
};

const mockState: ProjectState = {
  app_name: "TestApp",
  bundle_id: "com.kror.testapp",
  ios_deployment_target: "16.4",
  swift_version: "5.8",
  team_id: "TESTTEAM",
  xcode_project_path: "",
  features_requested: ["onboarding", "habits_list"],
  features_implemented: [],
  supabase: { url: "https://test.supabase.co", anon_key: "test-key" },
  revenuecat: { api_key: "appl_test", entitlements: ["pro"] },
  last_build_status: null,
  schema_version: 1,
};

describe("CodeWriterTool", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "kror-test-"));
    writeFileSync(
      join(tmpDir, "project_state.json"),
      JSON.stringify(mockState, null, 2)
    );
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("writes files from BEGIN_FILE/END_FILE format response", async () => {
    const { CodeWriterTool } = await import("../src/tools/codeWriter.js");
    const tool = new CodeWriterTool(mockLLM, "test-model");

    const result = await tool.run(
      { id: "t1", tool: "code_writer", action: "write_models" },
      tmpDir
    );

    expect(result.success).toBe(true);
    expect(result.filesWritten).toHaveLength(2);
    expect(result.filesWritten).toContain("TestApp/Models/Habit.swift");
    expect(result.filesWritten).toContain("TestApp/Models/UserProfile.swift");

    const habitPath = join(tmpDir, "TestApp/Models/Habit.swift");
    expect(existsSync(habitPath)).toBe(true);
    expect(readFileSync(habitPath, "utf-8")).toContain("Codable");
  });

  it("creates intermediate directories", async () => {
    const { CodeWriterTool } = await import("../src/tools/codeWriter.js");
    const tool = new CodeWriterTool(mockLLM, "test-model");

    await tool.run(
      { id: "t1", tool: "code_writer", action: "write_models" },
      tmpDir
    );

    expect(existsSync(join(tmpDir, "TestApp/Models"))).toBe(true);
  });

  it("returns error for unknown action", async () => {
    const { CodeWriterTool } = await import("../src/tools/codeWriter.js");
    const tool = new CodeWriterTool(mockLLM, "test-model");

    const result = await tool.run(
      { id: "t1", tool: "code_writer", action: "nonexistent_action" },
      tmpDir
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain("nonexistent_action");
  });

  it("updates features_implemented for write_feature_views", async () => {
    const { CodeWriterTool } = await import("../src/tools/codeWriter.js");
    const tool = new CodeWriterTool(mockLLM, "test-model");

    await tool.run(
      {
        id: "t1",
        tool: "code_writer",
        action: "write_feature_views",
        params: { feature: "onboarding" },
      },
      tmpDir
    );

    const updatedState: ProjectState = JSON.parse(
      readFileSync(join(tmpDir, "project_state.json"), "utf-8")
    );
    expect(updatedState.features_implemented).toContain("onboarding");
  });
});
