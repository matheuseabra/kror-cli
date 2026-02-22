#!/usr/bin/env node

// Suppress Node.js punycode deprecation warning from transitive deps
const _origEmit = process.emit;
// @ts-expect-error -- monkey-patch to suppress DEP0040
process.emit = function (event: string, ...args: unknown[]) {
  if (
    event === "warning" &&
    (args[0] as { name?: string })?.name === "DeprecationWarning" &&
    (args[0] as { message?: string })?.message?.includes("punycode")
  ) {
    return false;
  }
  // @ts-expect-error -- forwarding original emit
  return _origEmit.apply(process, [event, ...args]);
};

// Load .env from package directory, not from cwd
import { fileURLToPath } from "url";
import { dirname } from "path";
import { existsSync, writeFileSync, mkdirSync, watch, readdirSync, statSync } from "fs";
import * as dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const packageDir = dirname(__dirname); // Go up from dist/ to package root
const envPath = `${packageDir}/.env`;

// Load .env from package directory (not cwd)
if (existsSync(envPath)) {
  dotenv.config({ path: envPath, override: true });
} else {
  // Fallback: try loading from cwd if package .env doesn't exist
  dotenv.config();
}

import { Command } from "commander";
import chalk from "chalk";
import ora from "ora";
import { createInterface } from "readline";
import { resolve, basename, join } from "path";
import { execSync, spawn } from "child_process";
import { loadConfig, saveConfig, initState, loadState } from "./agent/context.js";
import { plan } from "./agent/planner.js";
import { execute } from "./agent/executor.js";
import { createLLMClient, LLMClient, LLMProvider, DEFAULT_MODEL } from "./llm/index.js";
import { KrorConfig } from "./types.js";

// ─── UI Helpers ────────────────────────────────────────────

const VERSION = "0.5.0";

const LOGO = `
  ${chalk.hex("#EA580C").bold("██╗  ██╗")}${chalk.hex("#F97316").bold("██████╗  ")}${chalk.hex("#FB923C").bold("██████╗ ")}${chalk.hex("#FDBA74").bold("██████╗ ")}
  ${chalk.hex("#EA580C").bold("██║ ██╔╝")}${chalk.hex("#F97316").bold("██╔══██╗")}${chalk.hex("#FB923C").bold("██╔═══██╗")}${chalk.hex("#FDBA74").bold("██╔══██╗")}
  ${chalk.hex("#EA580C").bold("█████╔╝ ")}${chalk.hex("#F97316").bold("██████╔╝")}${chalk.hex("#FB923C").bold("██║   ██║")}${chalk.hex("#FDBA74").bold("██████╔╝")}
  ${chalk.hex("#EA580C").bold("██╔═██╗ ")}${chalk.hex("#F97316").bold("██╔══██╗")}${chalk.hex("#FB923C").bold("██║   ██║")}${chalk.hex("#FDBA74").bold("██╔══██╗")}
  ${chalk.hex("#EA580C").bold("██║  ██╗")}${chalk.hex("#F97316").bold("██║  ██║")}${chalk.hex("#FB923C").bold("╚██████╔╝")}${chalk.hex("#FDBA74").bold("██║  ██║")}
  ${chalk.hex("#EA580C").bold("╚═╝  ╚═╝")}${chalk.hex("#F97316").bold("╚═╝  ╚═╝")}${chalk.hex("#FB923C").bold(" ╚═════╝ ")}${chalk.hex("#FDBA74").bold("╚═╝  ╚═╝")}
`;

const DIM_LINE = chalk.dim("  ───────────────────────────────────────────────────────");
const BULLET = chalk.hex("#F97316")("│");

function header(title: string, subtitle?: string): void {
  console.log();
  console.log(`  ${chalk.hex("#EA580C").bold("╭")}${chalk.hex("#EA580C")("──")} ${chalk.bold.white(title)}${subtitle ? chalk.dim(` · ${subtitle}`) : ""}`);
  console.log(`  ${BULLET}`);
}

function footer(): void {
  console.log(`  ${BULLET}`);
  console.log(`  ${chalk.hex("#EA580C").bold("╰──────────────────────────────────────────────────────")}`);
  console.log();
}

function infoLine(label: string, value: string): void {
  console.log(`  ${BULLET}  ${chalk.dim(label.padEnd(14))}${value}`);
}

function successLine(msg: string): void {
  console.log(`  ${BULLET}  ${chalk.green("✔")} ${msg}`);
}

function errorLine(msg: string): void {
  console.log(`  ${BULLET}  ${chalk.red("✘")} ${msg}`);
}

function warnLine(msg: string): void {
  console.log(`  ${BULLET}  ${chalk.yellow("⚠")} ${msg}`);
}

function hintLine(msg: string): void {
  console.log(`  ${BULLET}  ${chalk.dim(msg)}`);
}

function blankLine(): void {
  console.log(`  ${BULLET}`);
}

// ─── Program ───────────────────────────────────────────────

const program = new Command();

program
  .name("kror")
  .description("Generate production-ready SwiftUI apps from plain-English prompts")
  .version(VERSION);

// ─── Resolve LLM client from env ──────────────────────────

function resolveLLM(): { llm: LLMClient; model: string } {
  const provider = (process.env.LLM_PROVIDER || "openrouter") as LLMProvider;
  const model = process.env.LLM_MODEL || DEFAULT_MODEL;

  let apiKey: string | undefined;
  if (provider === "openrouter") {
    apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      console.log();
      errorLine(`${chalk.bold("OPENROUTER_API_KEY")} not set`);
      hintLine("Set it in .env or run: kror init");
      console.log();
      process.exit(1);
    }
  } else if (provider === "anthropic") {
    apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      console.log();
      errorLine(`${chalk.bold("ANTHROPIC_API_KEY")} not set`);
      hintLine("Set it in .env or run: kror init");
      console.log();
      process.exit(1);
    }
  } else if (provider === "openai") {
    apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      console.log();
      errorLine(`${chalk.bold("OPENAI_API_KEY")} not set`);
      hintLine("Set it in .env or run: kror init");
      console.log();
      process.exit(1);
    }
  } else {
    console.log();
    errorLine(`Unknown LLM_PROVIDER: ${chalk.bold(provider)}`);
    hintLine("Supported: openrouter, anthropic, openai");
    console.log();
    process.exit(1);
  }

  return { llm: createLLMClient(provider, apiKey), model };
}

// ─── kror init ─────────────────────────────────────────────
program
  .command("init")
  .description("Set up .env file and project configuration")
  .action(async () => {
    console.log(LOGO);
    console.log(`  ${chalk.dim(`v${VERSION}`)}  ${chalk.dim("·")}  ${chalk.hex("#FB923C")("iOS app generator powered by LLMs")}`);
    console.log();

    header("Setup", "configure API keys and project settings");
    hintLine("API keys are stored in .env (git-ignored)");
    hintLine("Project config is saved to ~/.kror/config.json");
    blankLine();

    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    const ask = (q: string): Promise<string> =>
      new Promise((res) => rl.question(`  ${BULLET}  ${chalk.hex("#FB923C")("?")} ${q}`, res));

    // LLM setup
    console.log(`  ${BULLET}  ${chalk.bold.white("LLM Configuration")}`);
    blankLine();
    const provider = (await ask(`Provider ${chalk.dim("[openrouter/anthropic/openai]")} ${chalk.dim("(openrouter)")}: `)).trim() || "openrouter";
    let llmApiKey: string;
    if (provider === "anthropic") {
      llmApiKey = (await ask("Anthropic API key: ")).trim();
    } else if (provider === "openai") {
      llmApiKey = (await ask("OpenAI API key: ")).trim();
    } else {
      llmApiKey = (await ask("OpenRouter API key: ")).trim();
    }
    const model = (await ask(`Model ${chalk.dim(`(${DEFAULT_MODEL})`)}: `)).trim() || DEFAULT_MODEL;

    blankLine();
    console.log(`  ${BULLET}  ${chalk.bold.white("Supabase")}`);
    blankLine();

    const useLocalSupabase = (await ask(`Use local Supabase? ${chalk.dim("[Y/n]")} ${chalk.dim("(Y)")}: `)).trim().toLowerCase();
    const isLocal = useLocalSupabase !== "n" && useLocalSupabase !== "no";

    let supabaseUrl = "";
    let supabaseAnonKey = "";
    if (isLocal) {
      hintLine("Local Supabase → http://127.0.0.1:54321 (run: npx supabase start)");
      hintLine("Requires Docker Desktop (supabase CLI installed per-project)");
    } else {
      supabaseUrl = (await ask("Supabase URL: ")).trim();
      supabaseAnonKey = (await ask("Supabase anon key: ")).trim();
    }

    blankLine();
    console.log(`  ${BULLET}  ${chalk.bold.white("Project Configuration")}`);
    blankLine();

    const config: KrorConfig = {
      apple_team_id: (await ask("Apple Team ID: ")).trim(),
      supabase_url: supabaseUrl,
      supabase_anon_key: supabaseAnonKey,
      supabase_local: isLocal,
      revenuecat_api_key: (await ask("RevenueCat API key: ")).trim(),
    };

    rl.close();

    blankLine();

    // Write .env
    const envLines = [
      `LLM_PROVIDER=${provider}`,
      `LLM_MODEL=${model}`,
      provider === "anthropic"
        ? `ANTHROPIC_API_KEY=${llmApiKey}`
        : provider === "openai"
          ? `OPENAI_API_KEY=${llmApiKey}`
          : `OPENROUTER_API_KEY=${llmApiKey}`,
      `APPLE_TEAM_ID=${config.apple_team_id}`,
      `SUPABASE_LOCAL=${isLocal}`,
    ];
    if (!isLocal) {
      envLines.push(`SUPABASE_URL=${supabaseUrl}`);
      envLines.push(`SUPABASE_ANON_KEY=${supabaseAnonKey}`);
    }
    envLines.push(`REVENUECAT_API_KEY=${config.revenuecat_api_key}`);

    writeFileSync(".env", envLines.join("\n") + "\n");
    successLine(".env file created");

    saveConfig(config);
    successLine("Config saved to ~/.kror/config.json");

    blankLine();
    hintLine("Tip: Make sure .env is in your .gitignore");
    if (isLocal) {
      hintLine(`Start local stack:    ${chalk.cyan("cd <project> && npx supabase start")}`);
    }
    hintLine(`Run ${chalk.cyan("kror generate \"your app idea\"")} to get started`);

    footer();
  });

// ─── kror generate ─────────────────────────────────────────
program
  .command("generate")
  .argument("<prompt>", "Plain-English description of the app to generate")
  .option("-d, --dir <path>", "Base directory for the generated project (default: cwd)")
  .option("-m, --model <model>", "LLM model override")
  .description("Generate a complete iOS app from a prompt")
  .action(async (prompt: string, opts: { dir?: string; model?: string }) => {
    let config: KrorConfig;
    try {
      config = loadConfig();
    } catch (err) {
      console.log();
      errorLine((err as Error).message);
      hintLine("Run: kror init");
      console.log();
      process.exit(1);
    }

    const { llm, model: defaultModel } = resolveLLM();
    const model = opts.model || defaultModel;

    preflightCheck();

    const appName = parseAppName(prompt);
    const baseDir = resolve(opts.dir || ".");
    const projectDir = resolve(baseDir, appName);
    const features = parseFeatures(prompt);

    header(`Generating ${chalk.hex("#FB923C")(appName)}`);
    infoLine("Provider", chalk.cyan(process.env.LLM_PROVIDER || "openrouter"));
    infoLine("Model", chalk.cyan(model));
    infoLine("Output", chalk.dim(projectDir));
    infoLine("Features", features.map(f => chalk.hex("#FDBA74")(f)).join(chalk.dim(", ")));
    infoLine("Supabase", config.supabase_local !== false ? chalk.green("local") : chalk.cyan("remote"));
    blankLine();

    const state = initState(appName, features, config, projectDir);

    // Plan
    const planSpinner = ora({ text: `  ${BULLET}  Planning task graph...`, indent: 0 }).start();
    let graph;
    try {
      graph = await plan(prompt, state, llm, model);
      planSpinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.green("✔")}`,
        text: `Plan ready — ${chalk.bold(String(graph.tasks.length))} tasks`,
      });
    } catch (err) {
      planSpinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.red("✘")}`,
        text: chalk.red("Planning failed"),
      });
      blankLine();
      hintLine((err as Error).message);
      footer();
      process.exit(1);
    }

    blankLine();

    // Execute
    const { filesWritten, elapsed } = await execute(graph, projectDir, llm, model);

    // Summary
    blankLine();
    console.log(`  ${BULLET}  ${chalk.green.bold(`Done in ${elapsed.toFixed(1)}s`)}`);
    blankLine();
    infoLine("Project", projectDir);
    infoLine("Files", `${filesWritten.length} written`);
    blankLine();
    hintLine(`Open in Xcode: ${chalk.cyan(`open ${basename(projectDir)}/${appName}.xcodeproj`)}`);

    if (filesWritten.length > 0) {
      blankLine();
      console.log(`  ${BULLET}  ${chalk.dim("Files:")}`);
      filesWritten.forEach((f) => {
        const ext = f.split(".").pop();
        const icon = ext === "swift" ? "󰛥" : ext === "rb" ? "󰴭" : "📄";
        console.log(`  ${BULLET}    ${chalk.dim(icon)} ${chalk.dim(f)}`);
      });
    }

    footer();
  });

// ─── kror build ────────────────────────────────────────────
program
  .command("build")
  .option("-p, --project <dir>", "Project directory", ".")
  .description("Re-run the build step on an existing project")
  .action(async (opts: { project: string }) => {
    const projectDir = resolve(opts.project);

    if (!existsSync(`${projectDir}/project_state.json`)) {
      console.log();
      errorLine("No project found. Run `kror generate` first.");
      console.log();
      process.exit(1);
    }

    const { llm, model } = resolveLLM();
    const state = loadState(projectDir);

    header(`Building ${chalk.hex("#FB923C")(state.app_name)}`);

    const buildGraph = {
      goal: "Rebuild project",
      tasks: [
        { id: "b1", tool: "xcode_builder" as const, action: "build_and_verify" },
      ],
    };

    const { elapsed } = await execute(buildGraph, projectDir, llm, model);
    blankLine();
    successLine(`Build completed in ${chalk.bold(`${elapsed.toFixed(1)}s`)}`);
    footer();
  });

// ─── kror dev ──────────────────────────────────────────────
program
  .command("dev")
  .option("-p, --project <dir>", "Project directory", ".")
  .option("-d, --device <name>", "Simulator device name", "iPhone 14 Pro")
  .description("Watch for changes, auto-build and launch on simulator")
  .action(async (opts: { project: string; device: string }) => {
    const projectDir = resolve(opts.project);

    if (!existsSync(`${projectDir}/project_state.json`)) {
      console.log();
      errorLine("No project found. Run `kror generate` first.");
      console.log();
      process.exit(1);
    }

    const state = loadState(projectDir);
    const scheme = state.app_name;
    const xcproj = state.xcode_project_path;
    const device = opts.device;

    header(`Dev Mode`, `${scheme} → ${device}`);
    infoLine("Project", chalk.dim(projectDir));
    infoLine("Scheme", chalk.cyan(scheme));
    infoLine("Simulator", chalk.cyan(device));
    blankLine();
    hintLine("Watching .swift files — auto-builds on save");
    hintLine("Press Ctrl+C to stop");
    blankLine();

    // Boot simulator if needed
    try {
      execSync(`xcrun simctl boot "${device}" 2>/dev/null || true`, { stdio: "pipe" });
      execSync("open -a Simulator", { stdio: "pipe" });
      successLine(`Simulator booted: ${device}`);
    } catch {
      warnLine("Could not boot simulator — it may already be running");
    }

    // Derived data path for finding .app bundle
    const derivedData = join(projectDir, "DerivedData");

    // Initial build + launch
    blankLine();
    await buildAndLaunch(projectDir, xcproj, scheme, device, derivedData, state.bundle_id);

    // Watch for .swift changes
    let buildTimer: ReturnType<typeof setTimeout> | null = null;
    const swiftDirs = findSwiftDirs(projectDir);

    for (const dir of swiftDirs) {
      watch(dir, { recursive: false }, (_event, filename) => {
        if (!filename || !filename.endsWith(".swift")) return;

        // Debounce: wait 500ms after last change before rebuilding
        if (buildTimer) clearTimeout(buildTimer);
        buildTimer = setTimeout(async () => {
          console.log();
          console.log(`  ${BULLET}  ${chalk.dim("Change detected:")} ${chalk.cyan(filename)}`);
          await buildAndLaunch(projectDir, xcproj, scheme, device, derivedData, state.bundle_id);
        }, 500);
      });
    }

    // Also watch the top-level app source dir recursively
    const appSourceDir = join(projectDir, state.app_name);
    if (existsSync(appSourceDir)) {
      watch(appSourceDir, { recursive: true }, (_event, filename) => {
        if (!filename || !filename.endsWith(".swift")) return;

        if (buildTimer) clearTimeout(buildTimer);
        buildTimer = setTimeout(async () => {
          console.log();
          console.log(`  ${BULLET}  ${chalk.dim("Change detected:")} ${chalk.cyan(String(filename))}`);
          await buildAndLaunch(projectDir, xcproj, scheme, device, derivedData, state.bundle_id);
        }, 500);
      });
    }

    // Keep process alive
    await new Promise(() => {});
  });

// ─── kror add ──────────────────────────────────────────────
program
  .command("add")
  .argument("<prompt>", "Feature to add to the existing project")
  .option("-p, --project <dir>", "Project directory", ".")
  .option("-m, --model <model>", "LLM model override")
  .description("Add a feature to an existing project")
  .action(async (prompt: string, opts: { project: string; model?: string }) => {
    const projectDir = resolve(opts.project);

    if (!existsSync(`${projectDir}/project_state.json`)) {
      console.log();
      errorLine("No project found. Run `kror generate` first.");
      console.log();
      process.exit(1);
    }

    const { llm, model: defaultModel } = resolveLLM();
    const model = opts.model || defaultModel;
    const state = loadState(projectDir);

    header(`Adding to ${chalk.hex("#FB923C")(state.app_name)}`, "incremental update");
    hintLine(`"${prompt}"`);
    blankLine();

    const planSpinner = ora({ text: `  ${BULLET}  Planning...`, indent: 0 }).start();
    let graph;
    try {
      graph = await plan(prompt, state, llm, model);
      planSpinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.green("✔")}`,
        text: `Plan ready — ${chalk.bold(String(graph.tasks.length))} tasks`,
      });
    } catch (err) {
      planSpinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.red("✘")}`,
        text: chalk.red("Planning failed"),
      });
      blankLine();
      hintLine((err as Error).message);
      footer();
      process.exit(1);
    }

    blankLine();

    const { filesWritten, elapsed } = await execute(graph, projectDir, llm, model);

    blankLine();
    successLine(`Done in ${chalk.bold(`${elapsed.toFixed(1)}s`)} — ${filesWritten.length} files updated`);
    footer();
  });

// ─── kror backend ──────────────────────────────────────────
program
  .command("backend")
  .option("-p, --project <dir>", "Project directory", ".")
  .description("Set up local Supabase backend (CLI, migrations, start)")
  .action(async (opts: { project: string }) => {
    const projectDir = resolve(opts.project);

    let config: KrorConfig;
    try {
      config = loadConfig();
    } catch (err) {
      console.log();
      errorLine((err as Error).message);
      hintLine("Run: kror init");
      console.log();
      process.exit(1);
    }

    const appName = existsSync(`${projectDir}/project_state.json`)
      ? loadState(projectDir).app_name
      : basename(projectDir);
    const features = existsSync(`${projectDir}/project_state.json`)
      ? loadState(projectDir).features_requested
      : [];

    header(`Backend Setup`, appName);
    infoLine("Project", chalk.dim(projectDir));
    infoLine("Supabase", config.supabase_local !== false ? chalk.green("local") : chalk.cyan("remote"));
    blankLine();

    if (config.supabase_local === false) {
      warnLine("Supabase is configured as remote — no local setup needed.");
      hintLine("Run `kror init` and choose local Supabase to use this command.");
      footer();
      return;
    }

    setupLocalSupabase(projectDir, appName, features);

    blankLine();
    hintLine(`Start Supabase: ${chalk.cyan(`cd ${projectDir} && npx supabase start`)}`);
    hintLine(`Reset database: ${chalk.cyan(`cd ${projectDir} && npx supabase db reset`)}`);

    footer();
  });

// ─── kror status ───────────────────────────────────────────
program
  .command("status")
  .option("-p, --project <dir>", "Project directory", ".")
  .description("Print current project state")
  .action((opts: { project: string }) => {
    const projectDir = resolve(opts.project);

    if (!existsSync(`${projectDir}/project_state.json`)) {
      console.log();
      errorLine("No project found. Run `kror generate` first.");
      console.log();
      process.exit(1);
    }

    const state = loadState(projectDir);
    const provider = process.env.LLM_PROVIDER || "openrouter";
    const model = process.env.LLM_MODEL || DEFAULT_MODEL;

    header(`Status`, state.app_name);

    infoLine("App", chalk.white.bold(state.app_name));
    infoLine("Bundle ID", state.bundle_id);
    infoLine("Team ID", state.team_id || chalk.dim("not set"));
    infoLine("iOS Target", state.ios_deployment_target);
    infoLine("Swift", state.swift_version);
    blankLine();

    const buildBadge =
      state.last_build_status === "success"
        ? chalk.bgGreen.black(" PASS ")
        : state.last_build_status === "failure"
          ? chalk.bgRed.white(" FAIL ")
          : chalk.bgGray.white(" N/A  ");
    infoLine("Build", buildBadge);
    blankLine();

    infoLine("Requested", state.features_requested.length > 0
      ? state.features_requested.map(f => chalk.hex("#FDBA74")(f)).join(chalk.dim(", "))
      : chalk.dim("none"));
    infoLine("Implemented", state.features_implemented.length > 0
      ? state.features_implemented.map(f => chalk.green(f)).join(chalk.dim(", "))
      : chalk.dim("none"));
    blankLine();

    infoLine("Project", state.xcode_project_path || chalk.dim("not created"));
    infoLine("Supabase", state.supabase.url.includes("127.0.0.1")
      ? `${chalk.green("local")} ${chalk.dim("→ " + state.supabase.url)}`
      : `${chalk.cyan("remote")} ${chalk.dim("→ " + state.supabase.url)}`);
    infoLine("LLM", `${chalk.cyan(provider)} ${chalk.dim("/")} ${chalk.cyan(model)}`);

    footer();
  });

// ─── SIGINT handler ────────────────────────────────────────
process.on("SIGINT", () => {
  console.log();
  warnLine("Interrupted. Partial output may exist in the project directory.");
  console.log();
  process.exit(130);
});

// ─── Helpers ───────────────────────────────────────────────

function preflightCheck(): void {
  try {
    execSync("xcode-select -p", { stdio: "pipe" });
  } catch {
    errorLine("Xcode command line tools not found");
    hintLine("Run: xcode-select --install");
    process.exit(1);
  }

  try {
    execSync("ruby --version", { stdio: "pipe" });
  } catch {
    errorLine("Ruby not found");
    hintLine("Install: brew install ruby");
    process.exit(1);
  }

  try {
    const gems = execSync("gem list xcodeproj", { encoding: "utf-8" });
    if (!gems.includes("xcodeproj")) {
      errorLine("xcodeproj gem not found");
      hintLine("Install: gem install xcodeproj");
      process.exit(1);
    }
  } catch {
    errorLine("Could not check for xcodeproj gem");
    hintLine("Install: gem install xcodeproj");
    process.exit(1);
  }
}

function parseAppName(prompt: string): string {
  const calledMatch = prompt.match(/called\s+(\w+)/i);
  if (calledMatch) return calledMatch[1];

  const namedMatch = prompt.match(/named\s+(\w+)/i);
  if (namedMatch) return namedMatch[1];

  const words = prompt
    .replace(/[^a-zA-Z\s]/g, "")
    .split(/\s+/)
    .filter(
      (w) =>
        !["a", "an", "the", "app", "with", "and", "for"].includes(w.toLowerCase())
    );

  if (words.length > 0) {
    return words[0].charAt(0).toUpperCase() + words[0].slice(1);
  }

  return "KrorApp";
}

function parseFeatures(prompt: string): string[] {
  const features: string[] = [];
  const lower = prompt.toLowerCase();

  if (lower.includes("onboarding")) features.push("onboarding");
  if (lower.includes("habit")) features.push("habits_list");
  if (lower.includes("paywall") || lower.includes("subscription"))
    features.push("paywall");
  if (lower.includes("settings")) features.push("settings");
  if (lower.includes("profile")) features.push("profile");
  if (lower.includes("statistics") || lower.includes("stats"))
    features.push("statistics");

  if (features.length === 0) {
    features.push("onboarding", "habits_list");
  }

  return features;
}

function setupLocalSupabase(projectDir: string, appName: string, features: string[]): void {
  // Install supabase CLI as a local devDependency in the generated project
  const pkgJsonPath = join(projectDir, "package.json");
  if (!existsSync(pkgJsonPath)) {
    writeFileSync(pkgJsonPath, JSON.stringify({
      name: appName.toLowerCase().replace(/[^a-z0-9]/g, "-"),
      private: true,
      description: `Supabase local dev for ${appName}`,
    }, null, 2));
  }

  try {
    execSync("npm install supabase --save-dev", { cwd: projectDir, stdio: "pipe" });
    successLine("Supabase CLI installed (local devDependency)");
  } catch {
    warnLine("Could not install supabase — skipping supabase init");
    hintLine(`Run manually: ${chalk.cyan(`cd ${projectDir} && npm install supabase --save-dev`)}`);
    blankLine();
  }

  // Run supabase init inside the project using local install
  try {
    execSync("npx supabase init", { cwd: projectDir, stdio: "pipe" });
    successLine("Supabase project initialized");
  } catch {
    hintLine("supabase init skipped (may already exist)");
  }

  // Write seed migration regardless
  const timestamp = "20250101000000";
  const migrationsDir = join(projectDir, "supabase", "migrations");
  mkdirSync(migrationsDir, { recursive: true });

  const migrationSql = generateSeedMigration(appName, features);
  writeFileSync(join(migrationsDir, `${timestamp}_initial_schema.sql`), migrationSql);
  successLine("Seed migration created → supabase/migrations/");
  blankLine();
}

// ─── Dev mode helpers ──────────────────────────────────────

async function buildAndLaunch(
  projectDir: string,
  xcproj: string,
  scheme: string,
  device: string,
  derivedData: string,
  bundleId: string
): Promise<void> {
  const spinner = ora({
    text: `  ${BULLET}  Building ${chalk.cyan(scheme)}...`,
    indent: 0,
  }).start();

  const startTime = Date.now();

  try {
    execSync(
      `xcodebuild build ` +
      `-project "${xcproj}" ` +
      `-scheme "${scheme}" ` +
      `-destination "platform=iOS Simulator,name=${device}" ` +
      `-derivedDataPath "${derivedData}" ` +
      `-quiet 2>&1`,
      { cwd: projectDir, stdio: "pipe", encoding: "utf-8" }
    );
  } catch (err: unknown) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    spinner.stopAndPersist({
      symbol: `  ${BULLET}  ${chalk.red("✘")}`,
      text: `Build failed ${chalk.dim(`(${elapsed}s)`)}`,
    });
    const stderr = (err as { stdout?: string }).stdout || "";
    const errorLines = stderr.split("\n").filter((l: string) => l.includes("error:")).slice(0, 5);
    if (errorLines.length > 0) {
      errorLines.forEach((l: string) => console.log(`  ${BULLET}    ${chalk.red(l.trim())}`));
    }
    return;
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  spinner.stopAndPersist({
    symbol: `  ${BULLET}  ${chalk.green("✔")}`,
    text: `Built ${chalk.cyan(scheme)} ${chalk.dim(`(${elapsed}s)`)}`,
  });

  // Find the .app bundle in DerivedData
  const appPath = findAppBundle(derivedData, scheme);
  if (!appPath) {
    warnLine("Could not locate .app bundle — skipping install");
    return;
  }

  // Install and launch on simulator
  try {
    execSync(`xcrun simctl install booted "${appPath}"`, { stdio: "pipe" });
    execSync(`xcrun simctl launch booted "${bundleId}"`, { stdio: "pipe" });
    successLine(`Launched on ${chalk.cyan(device)}`);
  } catch {
    // Try to terminate existing instance first, then relaunch
    try {
      execSync(`xcrun simctl terminate booted "${bundleId}" 2>/dev/null || true`, { stdio: "pipe" });
      execSync(`xcrun simctl install booted "${appPath}"`, { stdio: "pipe" });
      execSync(`xcrun simctl launch booted "${bundleId}"`, { stdio: "pipe" });
      successLine(`Relaunched on ${chalk.cyan(device)}`);
    } catch {
      warnLine("Could not install/launch on simulator");
    }
  }
}

function findAppBundle(derivedData: string, scheme: string): string | null {
  const productsDir = join(derivedData, "Build", "Products");
  if (!existsSync(productsDir)) return null;

  // Look in Debug-iphonesimulator first
  const debugDir = join(productsDir, "Debug-iphonesimulator");
  if (existsSync(debugDir)) {
    const appDir = join(debugDir, `${scheme}.app`);
    if (existsSync(appDir)) return appDir;

    // Search for any .app
    try {
      const entries = readdirSync(debugDir);
      const app = entries.find((e) => e.endsWith(".app"));
      if (app) return join(debugDir, app);
    } catch { /* ignore */ }
  }

  return null;
}

function findSwiftDirs(projectDir: string): string[] {
  const dirs = new Set<string>();
  function walk(dir: string, depth: number): void {
    if (depth > 4) return;
    try {
      const entries = readdirSync(dir);
      for (const entry of entries) {
        if (entry.startsWith(".") || entry === "node_modules" || entry === "DerivedData" || entry === "supabase") continue;
        const full = join(dir, entry);
        try {
          const s = statSync(full);
          if (s.isDirectory()) walk(full, depth + 1);
          else if (entry.endsWith(".swift")) dirs.add(dir);
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }
  walk(projectDir, 0);
  return [...dirs];
}

function generateSeedMigration(_appName: string, features: string[]): string {
  const tables: string[] = [];

  tables.push(`-- User profiles
CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  avatar_url TEXT,
  onboarding_complete BOOLEAN DEFAULT FALSE,
  preferences JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can read own profile" ON user_profiles FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can update own profile" ON user_profiles FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own profile" ON user_profiles FOR INSERT WITH CHECK (auth.uid() = user_id);`);

  if (features.includes("habits_list")) {
    tables.push(`
-- Habits
CREATE TABLE IF NOT EXISTS habits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  emoji TEXT DEFAULT '✅',
  frequency TEXT DEFAULT 'daily',
  target_count INTEGER DEFAULT 1,
  is_archived BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE habits ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can CRUD own habits" ON habits FOR ALL USING (auth.uid() = user_id);

-- Habit completions
CREATE TABLE IF NOT EXISTS habit_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habit_id UUID REFERENCES habits(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  completed_at TIMESTAMPTZ DEFAULT now(),
  notes TEXT
);

ALTER TABLE habit_completions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can CRUD own completions" ON habit_completions FOR ALL USING (auth.uid() = user_id);`);
  }

  return `-- Kror generated migration\n-- Run: supabase start && supabase db reset\n\n${tables.join("\n\n")}\n`;
}

program.parse();
