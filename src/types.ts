export interface ProjectState {
  app_name: string;
  bundle_id: string;
  ios_deployment_target: string;
  swift_version: string;
  team_id: string;
  xcode_project_path: string;
  features_requested: string[];
  features_implemented: string[];
  supabase: { url: string; anon_key: string };
  revenuecat: { api_key: string; entitlements: string[] };
  last_build_status: "success" | "failure" | null;
  schema_version: number;
}

export interface Task {
  id: string;
  tool: "code_writer" | "xcode_builder";
  action: string;
  params?: Record<string, unknown>;
}

export interface TaskGraph {
  goal: string;
  tasks: Task[];
}

export interface ToolResult {
  success: boolean;
  output: string;
  filesWritten?: string[];
  error?: string;
}

export interface KrorConfig {
  apple_team_id: string;
  supabase_url: string;
  supabase_anon_key: string;
  supabase_local: boolean;
  revenuecat_api_key: string;
}
