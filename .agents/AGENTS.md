# AGENTS.md

How Kror's agent layer works — the Planner, Executor, and Context Manager.

---

## Overview

Kror uses a two-phase agent loop: a **Planner** that converts a user goal into a task graph, and an **Executor** that runs each task in order. State between tasks is carried by the **Context Manager**, which reads from and writes to `project_state.json` on disk.

```
User goal (string)
       │
       ▼
   Planner ──── LLM call (claude-opus-4-6) ────► TaskGraph (JSON)
       │
       ▼
   Executor
       │
       ├─ Task 1 → Tool.run() → ToolResult → update project_state.json
       ├─ Task 2 → Tool.run() → ToolResult → update project_state.json
       ├─ ...
       └─ Task N → Tool.run() → ToolResult → print summary, exit
```

There is no server. There is no event loop waiting for user input between tasks. The agent runs to completion and exits. Iterative use (e.g. `kror add "new feature"`) starts a fresh agent run with the updated `project_state.json` as context.

---

## Planner

**File:** `src/agent/planner.ts`

The Planner makes a single LLM call and returns a `TaskGraph`. It does not execute anything.

### Input

- `goal: string` — the user's prompt, passed directly from the CLI argument
- `state: ProjectState` — the full current `project_state.json`, injected as context

### Output

A `TaskGraph`:

```typescript
interface TaskGraph {
  goal: string;
  tasks: Task[];
}

interface Task {
  id: string;                              // e.g. "t1", "t2"
  tool: "code_writer" | "xcode_builder";
  action: string;                          // e.g. "write_models", "build_and_verify"
  params?: Record<string, unknown>;        // optional extra args for the tool
}
```

### System prompt contract

The Planner's system prompt instructs the LLM to:

1. Return **only** valid JSON — no prose, no markdown fences, no explanation
2. Use only the known tool + action combinations listed in the prompt (see `TOOLS.md`)
3. Always end the task list with `xcode_builder / build_and_verify`
4. Include a `write_config` task early so later tasks can reference credentials

The response is parsed with `JSON.parse`. If parsing fails, the Planner retries once with an explicit "your last response was not valid JSON" correction message appended to the conversation. If the second attempt also fails, Kror exits with a clear error.

### What the Planner does NOT do

- It does not decide file paths — those are the tool's responsibility
- It does not write any files
- It does not call other agents or spawn subprocesses
- It does not have memory of previous runs (state is injected fresh each time)

---

## Executor

**File:** `src/agent/executor.ts`

The Executor iterates the task list returned by the Planner and runs each task sequentially. It owns the terminal output (spinners, task counts, completion summary).

### Execution model

Tasks run **sequentially**. No parallelism in the MVP. This is intentional:

- Easier to debug — you always know which task failed
- Later tasks often depend on files written by earlier tasks (e.g. `build_and_verify` needs all source files to exist)
- The build step is the bottleneck anyway; parallelising file writes saves seconds at most

### Task lifecycle

```
1. spinner.start("  [N/total] <task description>")
2. load project_state.json
3. tool.run(task, projectDir) → ToolResult
4. save updated project_state.json
5a. success → spinner.succeed(), print filesWritten if any
5b. failure → spinner.fail(), print error, decide whether to auto-fix or exit
```

### Auto-fix behaviour

The Executor wraps `build_and_verify` tasks in a one-shot auto-fix loop:

```
build_and_verify fails
        │
        ▼
planPatch(errors, projectDir)  ← one more LLM call
        │
        ▼
code_writer / patch_file
        │
        ▼
build_and_verify retry
        │
        ├─ success → continue
        └─ failure → print errors, exit(1)   ← no further retries
```

One retry only. Looping auto-fix produces compounding errors and wastes API budget.

### Error handling contract

- If a tool throws an unhandled exception → print stack trace, exit(1)
- If a `ToolResult` has `success: false` and the task is not `build_and_verify` → print error, exit(1). No auto-fix for non-build failures (e.g. Ruby crashes, file permission errors) — these need human intervention
- `SIGINT` (Ctrl-C) → print "Interrupted. Partial output in `<projectDir>`", exit(130)

---

## Context Manager

**File:** `src/agent/context.ts`

The Context Manager is two functions. That's it.

```typescript
loadState(projectDir: string): ProjectState
saveState(projectDir: string, state: ProjectState): void
```

`project_state.json` lives at `<projectDir>/project_state.json`. Every tool calls `loadState` at the top of its `run()` method and `saveState` before returning. This ensures state is always current on disk even if the process is interrupted mid-run.

### State initialization

When `kror generate` runs for the first time, `initState()` creates a fresh `project_state.json` by merging:

1. Global config from `~/.kror/config.json` (API keys, team ID)
2. Values parsed from the user's prompt (app name → bundle ID, features mentioned)
3. Defaults (`ios_deployment_target: "17.0"`, `schema_version: 1`, etc.)

### What lives in state

See `TOOLS.md` for the full `ProjectState` schema. The fields that the agent layer itself reads and writes are:

| Field | Written by | Read by |
|---|---|---|
| `features_implemented` | Executor (after each `write_feature_views` task) | Planner (to skip already-done features on `kror add`) |
| `xcode_project_path` | `xcode_builder / create_project` | `xcode_builder / build_and_verify` |
| `last_build_status` | `xcode_builder / build_and_verify` | `kror status` command |

### State is not a message bus

State is not used to pass data between tasks within a single run. Tasks communicate through the filesystem (one task writes a file, the next task reads it). State is used only to carry information **across runs** — things that were true from a previous `kror generate` or `kror add` invocation.

---

## LLM Usage

Both the Planner and the `code_writer` tool make LLM calls. The Executor and `xcode_builder` tool do not.

| Call site | Model | Max tokens | Output format |
|---|---|---|---|
| `planner.ts` | `claude-opus-4-6` | 1024 | Strict JSON (`TaskGraph`) |
| `codeWriter.ts` (per action) | `claude-opus-4-6` | 4096 | Strict JSON (`{ filepath: content }`) |
| `planPatch()` in executor | `claude-opus-4-6` | 1024 | Strict JSON (single `Task`) |

All calls use `@anthropic-ai/sdk` with the API key from `~/.kror/config.json`. There is no streaming — all calls wait for the full response before proceeding. This keeps the code simple and makes JSON parsing reliable.

### Prompt layering

Each LLM call uses two prompts:

1. **System prompt** — role, output format rules, Swift/iOS constraints, what "return ONLY JSON" means
2. **User message** — the injected `project_state.json` + the specific request

There is no conversation history carried across tasks. Each call is stateless. The `project_state.json` injection is the memory.
