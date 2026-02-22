# Kror — MVP Spec (CLI Edition)
### v0.5 · No Server. No UI. Just a Terminal.

> **MVP Goal:** A CLI tool that takes a plain-English prompt → generates production-ready SwiftUI code → builds it with Xcode. Run one command, get a compiling `.xcodeproj`.

---

## Architecture Decision

The previous version had three moving parts: a FastAPI server, a React control panel, and the actual agent logic. Server and UI existed purely to give the agent's output somewhere to live — but the terminal already does that for free.

Cutting to a CLI removes:
- The HTTP server (FastAPI/Express)
- The WebSocket plumbing
- The React frontend + Vite build
- The browser dependency
- Port conflicts, CORS, session management

What's left is the part that actually matters:

```
User types a command
        │
        ▼
CLI parses args → Agent runs task graph → Files land on disk → Xcode builds
        │
        ▼
All output goes straight to stdout (colored, with spinners)
```

That's it. The terminal is the UI. `xcodebuild` output streams directly to stdout. Errors are printed in red. Task progress uses spinners. No browser required.

---

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript + Node | Single language for the whole project; mature Anthropic SDK; no Python/TS split |
| CLI framework | `commander` | Minimal, well-typed, standard choice |
| Terminal output | `chalk` + `ora` | Colors + spinners; both zero-config |
| LLM | Anthropic SDK (`@anthropic-ai/sdk`) | First-party, streaming well-supported |
| Xcode automation | Ruby `xcodeproj` gem via subprocess | No alternative; stays as a subprocess call |
| Runtime | Node 20+ (or Bun) | Native fetch, good subprocess streaming |

No server framework. No frontend framework. No bundler.

---

## Repo Structure

```
kror/
├── src/
│   ├── index.ts            ← CLI entry point (commander)
│   ├── types.ts            ← ProjectState, Task, ToolResult, LogLine
│   ├── agent/
│   │   ├── planner.ts      ← LLM call → task graph
│   │   ├── executor.ts     ← sequential task runner
│   │   └── context.ts      ← project_state.json read/write
│   ├── tools/
│   │   ├── tool.ts         ← base Tool interface
│   │   ├── codeWriter.ts   ← write_file, patch_file
│   │   └── xcodeBuilder.ts ← create_project, add_spm, build
│   └── scripts/
│       └── create_project.rb  ← xcodeproj gem script (templated)
├── tests/
│   ├── fixtures/
│   │   └── empty_ios_app/  ← committed known-good .xcodeproj
│   ├── codeWriter.test.ts
│   └── xcodeBuilder.test.ts
├── package.json
├── tsconfig.json
└── README.md
```

No `frontend/`, no `backend/`. One `src/` directory, one `package.json`.

---

## CLI Interface

### Commands

```bash
# First-time setup — writes ~/.kror/config.json
kror init

# Generate a project from a prompt (main command)
kror generate "A habit tracker app called HabitForge with onboarding and paywall"

# Generate into a specific directory
kror generate "habit tracker" --output ~/Projects/HabitForge

# Re-run just the build step on an existing project
kror build --project ./HabitForge

# Add a feature to an existing project (iterative mode)
kror add "Add a statistics screen showing weekly completion rates" --project ./HabitForge

# Print current project_state.json in readable form
kror status --project ./HabitForge
```

### Config (`~/.kror/config.json`)

Set once via `kror init`, never touched again:

```json
{
  "anthropic_api_key": "sk-ant-...",
  "apple_team_id": "ABCD123456",
  "supabase_url": "https://YOUR_REF.supabase.co",
  "supabase_anon_key": "eyJ...",
  "revenuecat_api_key": "appl_..."
}
```

These seed `project_state.json` on project creation. Per-project overrides live in `project_state.json` directly.

---

## Terminal Output Design

The terminal is the only UI, so it needs to carry the full information load clearly.

### During task graph execution

```
◆ Kror  HabitForge  ─────────────────────────────────

  Planning...
  ✔ Task graph ready (8 tasks)

  ⠸ [1/8] Creating Xcode project...
  ✔ [1/8] Created HabitForge.xcodeproj

  ⠸ [2/8] Writing app entry point...
  ✔ [2/8] HabitForgeApp.swift

  ⠸ [3/8] Writing models...
  ✔ [3/8] Habit.swift, UserProfile.swift

  ⠸ [4/8] Writing network layer...
  ✔ [4/8] APIClient.swift, AuthManager.swift

  ⠸ [5/8] Writing Onboarding feature...
  ✔ [5/8] OnboardingView.swift, OnboardingViewModel.swift

  ⠸ [6/8] Writing Habits feature...
  ✔ [6/8] HabitsListView.swift, HabitsViewModel.swift

  ⠸ [7/8] Adding SPM packages...
  ✔ [7/8] supabase-swift 2.0.0, purchases-ios 4.0.0

  ⠸ [8/8] Building for simulator...
```

### Build output (streamed directly, filtered)

```
  ── Build Output ──────────────────────────────────────────────
  ▸ Compiling HabitForgeApp.swift
  ▸ Compiling HabitsViewModel.swift
  ▸ Compiling APIClient.swift
  ▸ Linking HabitForge
  ── ✔ Build succeeded (11.3s) ─────────────────────────────────
```

### On build error (with auto-fix attempt)

```
  ── Build Output ──────────────────────────────────────────────
  ✘ HabitsViewModel.swift:14:5
    error: value of type 'SupabaseClient' has no member 'from'

  ── Auto-fix ──────────────────────────────────────────────────
  ⠸ Patching HabitsViewModel.swift...
  ✔ Patched. Retrying build...

  ── ✔ Build succeeded on retry (9.7s) ─────────────────────────
```

### On completion

```
  ─────────────────────────────────────────────────────────────
  ✔ Done in 47s

  Project: ~/Projects/HabitForge
  Open in Xcode: open HabitForge/HabitForge.xcodeproj

  Files written (9):
    HabitForge/HabitForgeApp.swift
    HabitForge/Configuration/Config.swift
    HabitForge/Core/Network/APIClient.swift
    HabitForge/Core/Auth/AuthManager.swift
    HabitForge/Models/Habit.swift
    HabitForge/Features/Onboarding/OnboardingView.swift
    HabitForge/Features/Onboarding/OnboardingViewModel.swift
    HabitForge/Features/Habits/HabitsListView.swift
    HabitForge/Features/Habits/HabitsViewModel.swift
  ─────────────────────────────────────────────────────────────
```

---

## Module 1 — Agent Core

### Types (`src/types.ts`)

The single source of shared types. No duplication across frontend/backend because there is no frontend/backend.

```typescript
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
  revenuecat: { api_key: string };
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
  output: string;        // printed to terminal on completion
  filesWritten?: string[];
  error?: string;
}
```

### Context Manager (`src/agent/context.ts`)

```typescript
import { readFileSync, writeFileSync } from "fs";
import { ProjectState } from "../types";

export function loadState(projectDir: string): ProjectState {
  return JSON.parse(readFileSync(`${projectDir}/project_state.json`, "utf-8"));
}

export function saveState(projectDir: string, state: ProjectState): void {
  writeFileSync(
    `${projectDir}/project_state.json`,
    JSON.stringify(state, null, 2)
  );
}
```

That's the entire context manager. No class, no HTTP endpoint, no validation middleware. Two functions.

### Planner (`src/agent/planner.ts`)

```typescript
import Anthropic from "@anthropic-ai/sdk";
import { TaskGraph, ProjectState } from "../types";

const client = new Anthropic();

export async function plan(
  goal: string,
  state: ProjectState
): Promise<TaskGraph> {
  const msg = await client.messages.create({
    model: "claude-opus-4-6",
    max_tokens: 1024,
    system: PLANNER_SYSTEM_PROMPT,
    messages: [{
      role: "user",
      content: `Project state:\n${JSON.stringify(state, null, 2)}\n\nGoal: ${goal}`
    }]
  });

  // Response is strict JSON — parse and validate
  const raw = (msg.content[0] as { text: string }).text;
  return JSON.parse(raw) as TaskGraph;
}

const PLANNER_SYSTEM_PROMPT = `
You are Kror, an expert iOS engineer.
Given a project state and a goal, return a JSON task graph.
Return ONLY valid JSON matching the TaskGraph schema. No prose.

Available tools: code_writer, xcode_builder
Available actions:
  code_writer: write_app_entry, write_config, write_models,
               write_network_layer, write_auth_manager,
               write_feature_views, patch_file
  xcode_builder: create_project, add_spm_packages,
                 set_build_settings, build_and_verify
`.trim();
```

### Executor (`src/agent/executor.ts`)

```typescript
import ora from "ora";
import { Task, TaskGraph, ToolResult } from "../types";
import { CodeWriterTool } from "../tools/codeWriter";
import { XcodeBuilderTool } from "../tools/xcodeBuilder";

const tools = {
  code_writer: new CodeWriterTool(),
  xcode_builder: new XcodeBuilderTool(),
};

export async function execute(
  graph: TaskGraph,
  projectDir: string
): Promise<void> {
  const total = graph.tasks.length;

  for (const [i, task] of graph.tasks.entries()) {
    const label = `[${i + 1}/${total}] ${describeTask(task)}`;
    const spinner = ora(label).start();

    try {
      const result: ToolResult = await tools[task.tool].run(task, projectDir);

      if (result.success) {
        spinner.succeed(label);
        if (result.filesWritten?.length) {
          result.filesWritten.forEach(f => console.log(`    ${f}`));
        }
      } else {
        spinner.fail(label);
        console.error(`\n  ${result.error}\n`);
        process.exit(1);
      }
    } catch (err) {
      spinner.fail(label);
      throw err;
    }
  }
}
```

---

## Module 2 — iOS Code Generation

The `CodeWriterTool` calls the LLM once per action with a task-specific prompt, then writes the response directly to disk.

```typescript
// src/tools/codeWriter.ts
import Anthropic from "@anthropic-ai/sdk";
import { writeFileSync, mkdirSync } from "fs";
import { dirname } from "path";
import { Task, ToolResult } from "../types";
import { loadState } from "../agent/context";
import { CODE_PROMPTS } from "./prompts";

const client = new Anthropic();

export class CodeWriterTool {
  async run(task: Task, projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const prompt = CODE_PROMPTS[task.action](state, task.params);

    const msg = await client.messages.create({
      model: "claude-opus-4-6",
      max_tokens: 4096,
      system: SWIFT_SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }]
    });

    // Response is a JSON map of { filepath: fileContent }
    const files: Record<string, string> = JSON.parse(
      (msg.content[0] as { text: string }).text
    );

    const written: string[] = [];
    for (const [relPath, content] of Object.entries(files)) {
      const absPath = `${projectDir}/${relPath}`;
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, content, "utf-8");
      written.push(relPath);
    }

    return { success: true, output: "Files written", filesWritten: written };
  }
}

const SWIFT_SYSTEM_PROMPT = `
You are Kror. Generate production-ready Swift code.
Rules:
- No // MOCK: comments. All ViewModels make real async API calls.
- Use @Observable, not ObservableObject (iOS 17+)
- Use async/await throughout. No completion handlers.
- Use SwiftData @Model for persistence.
- Every async function has do/catch. Errors exposed as var error: Error?
- Return ONLY a JSON object: { "relative/path/File.swift": "file content" }
  No prose. No markdown. No backticks.
`.trim();
```

The key design: the LLM returns a JSON map of `{ filepath → content }`. The tool writes every file in that map. One LLM call per action. No streaming needed for code gen — wait for the full response, write everything atomically.

---

## Module 3 — Xcode Automation

```typescript
// src/tools/xcodeBuilder.ts
import { spawn, execSync } from "child_process";
import chalk from "chalk";
import { Task, ToolResult } from "../types";
import { loadState, saveState } from "../agent/context";

export class XcodeBuilderTool {
  async run(task: Task, projectDir: string): Promise<ToolResult> {
    switch (task.action) {
      case "create_project":  return this.createProject(projectDir);
      case "add_spm_packages": return this.addSpmPackages(projectDir);
      case "build_and_verify": return this.buildAndVerify(projectDir);
      default: throw new Error(`Unknown action: ${task.action}`);
    }
  }

  private async createProject(projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const script = RUBY_TEMPLATE
      .replace("{app_name}", state.app_name)
      .replace("{bundle_id}", state.bundle_id)
      .replace("{team_id}", state.team_id)
      .replace("{output_dir}", projectDir);

    execSync(`ruby -e '${script}'`, { stdio: "inherit" });

    saveState(projectDir, {
      ...state,
      xcode_project_path: `${projectDir}/${state.app_name}.xcodeproj`
    });

    return { success: true, output: `Created ${state.app_name}.xcodeproj` };
  }

  private async buildAndVerify(projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const scheme = state.app_name;

    console.log(chalk.dim("\n  ── Build Output ────────────────────────────"));

    return new Promise((resolve) => {
      // Stream xcodebuild directly to stdout — no WebSocket needed
      const proc = spawn("xcodebuild", [
        "build",
        "-scheme", scheme,
        "-destination", "platform=iOS Simulator,name=iPhone 16 Pro",
        "-quiet"
      ]);

      const errors: string[] = [];

      proc.stdout.on("data", (chunk: Buffer) => {
        const line = chunk.toString().trim();
        if (!line) return;

        if (line.includes("error:")) {
          console.log("  " + chalk.red(line));
          errors.push(line);
        } else if (line.includes("warning:")) {
          console.log("  " + chalk.yellow(line));
        } else {
          console.log("  " + chalk.dim(line));
        }
      });

      proc.on("close", (code) => {
        console.log(chalk.dim("  ────────────────────────────────────────────\n"));

        const state = loadState(projectDir);
        if (code === 0) {
          saveState(projectDir, { ...state, last_build_status: "success" });
          resolve({ success: true, output: "Build succeeded" });
        } else {
          saveState(projectDir, { ...state, last_build_status: "failure" });
          resolve({ success: false, output: "Build failed", error: errors.join("\n") });
        }
      });
    });
  }
}
```

`xcodebuild` stdout pipes directly to the terminal process stdout. No intermediate buffer, no WebSocket, no log classification service. The terminal handles it natively.

---

## Module 4 — Auto-Fix Loop

When the build fails, the executor doesn't immediately exit. It makes one auto-fix attempt: feeds the errors back to the LLM, gets a `patch_file` task, applies it, and retries the build once.

```typescript
// In executor.ts — wraps build_and_verify
async function runWithAutoFix(
  task: Task,
  projectDir: string
): Promise<ToolResult> {
  const result = await tools.xcode_builder.run(task, projectDir);

  if (!result.success && result.error) {
    console.log(chalk.yellow("\n  ── Auto-fix ─────────────────────────────────"));
    const spinner = ora("  Analyzing build errors...").start();

    // Ask the LLM what to patch
    const patchTask = await planPatch(result.error, projectDir);
    spinner.text = `  Patching ${patchTask.params?.file}...`;

    await tools.code_writer.run(patchTask, projectDir);
    spinner.succeed("  Patch applied. Retrying build...\n");

    // One retry — if this fails too, surface to user
    return tools.xcode_builder.run(task, projectDir);
  }

  return result;
}
```

One retry only. If the second build fails, print the errors clearly and exit with a non-zero code. Don't loop — infinite auto-fix loops produce garbage.

---

## One-Day Rollout Plan

### Hour 0–1: Repo scaffold + CLI entry

- `npm init`, `tsconfig.json`, install deps: `commander`, `chalk`, `ora`, `@anthropic-ai/sdk`
- `src/index.ts` — wire `commander` with `generate`, `build`, `init`, `status` commands
- `kror init` — reads stdin for API key + team ID, writes `~/.kror/config.json`
- Smoke test: `kror --help` prints usage

### Hour 1–2: Types + Context + Planner

- Write `src/types.ts` — `ProjectState`, `Task`, `TaskGraph`, `ToolResult`
- Write `src/agent/context.ts` — `loadState`, `saveState`, `initState` (creates fresh `project_state.json`)
- Write `src/agent/planner.ts` — LLM call returns task graph JSON
- Unit test: mock the Anthropic response, assert `plan()` returns a valid `TaskGraph`
- Manual test: `kror generate "habit tracker"` prints a task graph and exits

### Hour 2–3: Executor + terminal output

- Write `src/agent/executor.ts` — sequential loop with `ora` spinners
- Wire `generate` command: `init project dir → load config → plan → execute`
- At this point tools are stubs that return `{ success: true }` — the execution flow should work end-to-end with fake tools
- Confirm spinners render correctly, task counts are right, completion summary prints

### Hour 3–4: `xcodeBuilder` — `create_project` + `add_spm_packages`

- Write the Ruby template string for `xcodeproj` gem (create project + add targets)
- Write the SPM Ruby addition script for Supabase Swift + RevenueCat
- Write `src/tools/xcodeBuilder.ts` with `createProject` and `addSpmPackages`
- **Manual test first:** run the Ruby script by hand, open result in Xcode, confirm it loads before writing a single line of TypeScript wrapper code
- Integration test: `createProject` produces a `.xcodeproj` that passes `xcodebuild -list`

### Hour 4–5: `codeWriter` — prompt engineering

- Write `src/tools/prompts.ts` — one prompt function per action
- Write `src/tools/codeWriter.ts` — calls LLM, parses JSON map, writes files
- Start with `write_models` and `write_network_layer` — these are pure Swift with no UI, easier to get compiling first
- Manual test: run `write_models` in isolation, paste output into a scratch Xcode project, confirm it compiles
- Iterate on the system prompt until generated code is clean on first try (this will take most of the hour)

### Hour 5–6: Remaining code gen actions

- Implement `write_app_entry`, `write_config`, `write_auth_manager`
- Implement `write_feature_views` — one LLM call per feature (Onboarding, Habits, Paywall)
- Each view + viewmodel pair generated together in a single call so they're guaranteed to agree on the interface
- Manual test: assemble all generated files in a fresh Xcode project manually, resolve any import issues

### Hour 6–7: `build_and_verify` + auto-fix

- Implement `buildAndVerify` in `xcodeBuilder.ts` — spawn `xcodebuild`, stream stdout to terminal
- Test error parsing: introduce a deliberate syntax error, confirm it appears in red with correct file + line
- Implement `planPatch` and the auto-fix retry loop in executor
- End-to-end test: `kror generate "habit tracker"` should now run the complete 8-step pipeline

### Hour 7–8: Polish + edge cases

- `kror status` — pretty-print `project_state.json` (features done, build status, paths)
- `kror build` — skip planning, jump straight to `build_and_verify` on an existing project
- Preflight check in `generate`: verify `xcode-select -p` works and `ruby` + `xcodeproj` gem are present; print actionable error if not
- Graceful `SIGINT` handling — if the user Ctrl-C's mid-run, print "Interrupted. Partial files in `./ProjectName`"
- Update README with install steps and usage examples

---

## End-of-Day Acceptance Test

```bash
# Should complete in under 60 seconds and exit 0
kror generate "A habit tracker app called HabitForge \
  with onboarding, a habits list, and a paywall" \
  --output ~/Projects/HabitForge

# Should open directly and build green in Xcode
open ~/Projects/HabitForge/HabitForge.xcodeproj
```

Pass criteria: the `.xcodeproj` builds for iOS simulator with no errors on the first `Cmd+B`.

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| `project.pbxproj` corruption from SPM addition | Test Ruby script manually against fixture before writing any TS wrapper; use gem's SPM API not raw string manipulation |
| LLM returns non-JSON (prose, backticks, markdown) | System prompt says "return ONLY JSON, no prose"; wrap `JSON.parse` in try/catch and retry once with stricter instruction |
| Generated Swift doesn't compile | Prompt refinement in Hour 5 is the main investment; one auto-fix retry catches the long tail |
| `xcodebuild` stdout buffering | Use `{ stdio: 'pipe' }` with `data` events, not `{ stdio: 'inherit' }` — the latter blocks line-by-line processing |
| Ruby not installed or xcodeproj gem missing | Preflight check in `generate` with clear install instructions: `gem install xcodeproj` |

---

## What the CLI Architecture Unlocks for Day 2+

The CLI shape makes future capabilities straightforward to add — they're just new commands, not new server endpoints + new UI panels:

```bash
kror add "Add a statistics screen"        # iterative feature addition
kror provision                            # Supabase provisioning (Day 2)
kror screenshot                           # simulator capture (Day 3)
kror beta                                 # fastlane + TestFlight (Day 4–5)
```

Each is a new `commander` command wired to a new tool. No server routes to add, no React components to build, no WebSocket events to define. The terminal output pattern established today scales to all of them.
