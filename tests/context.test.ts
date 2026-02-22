import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { loadState, saveState, initState } from "../src/agent/context.js";
import type { ProjectState, KrorConfig } from "../src/types.js";

const mockState: ProjectState = {
  app_name: "TestApp",
  bundle_id: "com.kror.testapp",
  ios_deployment_target: "16.4",
  swift_version: "5.8",
  team_id: "TESTTEAM",
  xcode_project_path: "",
  features_requested: ["onboarding"],
  features_implemented: [],
  supabase: { url: "https://test.supabase.co", anon_key: "test-key" },
  revenuecat: { api_key: "appl_test", entitlements: ["pro"] },
  last_build_status: null,
  schema_version: 1,
};

describe("Context Manager", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "kror-ctx-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("saves and loads state correctly", () => {
    saveState(tmpDir, mockState);
    const loaded = loadState(tmpDir);

    expect(loaded.app_name).toBe("TestApp");
    expect(loaded.bundle_id).toBe("com.kror.testapp");
    expect(loaded.features_requested).toEqual(["onboarding"]);
    expect(loaded.schema_version).toBe(1);
  });

  it("persists state to disk as JSON", () => {
    saveState(tmpDir, mockState);
    const raw = readFileSync(join(tmpDir, "project_state.json"), "utf-8");
    const parsed = JSON.parse(raw);

    expect(parsed.app_name).toBe("TestApp");
  });

  it("initState creates state with correct defaults", () => {
    const config: KrorConfig = {
      apple_team_id: "TEAM123",
      supabase_url: "https://test.supabase.co",
      supabase_anon_key: "anon-key",
      supabase_local: false,
      revenuecat_api_key: "appl_key",
    };

    const projDir = join(tmpDir, "NewApp");
    const state = initState("NewApp", ["onboarding", "paywall"], config, projDir);

    expect(state.app_name).toBe("NewApp");
    expect(state.bundle_id).toBe("com.kror.newapp");
    expect(state.team_id).toBe("TEAM123");
    expect(state.ios_deployment_target).toBe("16.4");
    expect(state.features_requested).toEqual(["onboarding", "paywall"]);
    expect(state.features_implemented).toEqual([]);
    expect(state.supabase.url).toBe("https://test.supabase.co");
    expect(state.last_build_status).toBeNull();
    expect(state.schema_version).toBe(1);

    // Verify it was written to disk
    const loaded = loadState(projDir);
    expect(loaded.app_name).toBe("NewApp");
  });

  it("initState defaults to local Supabase when supabase_local is true", () => {
    const config: KrorConfig = {
      apple_team_id: "TEAM123",
      supabase_url: "",
      supabase_anon_key: "",
      supabase_local: true,
      revenuecat_api_key: "appl_key",
    };

    const projDir = join(tmpDir, "LocalApp");
    const state = initState("LocalApp", ["onboarding"], config, projDir);

    expect(state.supabase.url).toBe("http://127.0.0.1:54321");
    expect(state.supabase.anon_key).toContain("eyJ");
  });
});
