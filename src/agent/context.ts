import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { ProjectState, KrorConfig } from "../types.js";
import { homedir } from "os";
import { join } from "path";

export function loadState(projectDir: string): ProjectState {
  return JSON.parse(readFileSync(`${projectDir}/project_state.json`, "utf-8"));
}

export function saveState(projectDir: string, state: ProjectState): void {
  writeFileSync(
    `${projectDir}/project_state.json`,
    JSON.stringify(state, null, 2)
  );
}

export function loadConfig(): KrorConfig {
  const configPath = join(homedir(), ".kror", "config.json");
  if (!existsSync(configPath)) {
    throw new Error(
      "Config not found. Run `kror init` first to set up your API keys."
    );
  }
  return JSON.parse(readFileSync(configPath, "utf-8"));
}

export function saveConfig(config: KrorConfig): void {
  const configDir = join(homedir(), ".kror");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(
    join(configDir, "config.json"),
    JSON.stringify(config, null, 2)
  );
}

// Deterministic local Supabase anon key (same for all supabase local instances)
const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const LOCAL_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

export function initState(
  appName: string,
  featuresRequested: string[],
  config: KrorConfig,
  projectDir: string
): ProjectState {
  const bundleId = `com.kror.${appName.toLowerCase().replace(/[^a-z0-9]/g, "")}`;

  const isLocal = config.supabase_local !== false;
  const supabaseUrl = isLocal ? LOCAL_SUPABASE_URL : config.supabase_url;
  const supabaseKey = isLocal ? LOCAL_SUPABASE_ANON_KEY : config.supabase_anon_key;

  const state: ProjectState = {
    app_name: appName,
    bundle_id: bundleId,
    ios_deployment_target: "16.4",
    swift_version: "5.8",
    team_id: config.apple_team_id,
    xcode_project_path: "",
    features_requested: featuresRequested,
    features_implemented: [],
    supabase: {
      url: supabaseUrl,
      anon_key: supabaseKey,
    },
    revenuecat: {
      api_key: config.revenuecat_api_key,
      entitlements: ["pro"],
    },
    last_build_status: null,
    schema_version: 1,
  };

  mkdirSync(projectDir, { recursive: true });
  saveState(projectDir, state);
  return state;
}
