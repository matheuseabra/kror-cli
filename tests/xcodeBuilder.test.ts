import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import type { ProjectState } from "../src/types.js";

const mockState: ProjectState = {
  app_name: "TestApp",
  bundle_id: "com.kror.testapp",
  ios_deployment_target: "16.4",
  swift_version: "5.8",
  team_id: "TESTTEAM",
  xcode_project_path: "/tmp/test/TestApp.xcodeproj",
  features_requested: ["onboarding", "habits_list"],
  features_implemented: [],
  supabase: { url: "https://test.supabase.co", anon_key: "test-key" },
  revenuecat: { api_key: "appl_test", entitlements: ["pro"] },
  last_build_status: null,
  schema_version: 1,
};

describe("XcodeBuilderTool", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "kror-xcode-test-"));
    writeFileSync(
      join(tmpDir, "project_state.json"),
      JSON.stringify(mockState, null, 2)
    );
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns error for unknown action", async () => {
    const { XcodeBuilderTool } = await import(
      "../src/tools/xcodeBuilder.js"
    );
    const tool = new XcodeBuilderTool();

    // Override preflight to skip system checks in test
    (tool as any).preflightDone = true;

    const result = await tool.run(
      { id: "t1", tool: "xcode_builder", action: "unknown_action" },
      tmpDir
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain("unknown_action");
  });
});
