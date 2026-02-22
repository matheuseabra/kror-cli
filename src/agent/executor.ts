import ora from "ora";
import chalk from "chalk";
import { Task, TaskGraph, ToolResult } from "../types.js";
import { LLMClient } from "../llm/index.js";
import { CodeWriterTool } from "../tools/codeWriter.js";
import { XcodeBuilderTool } from "../tools/xcodeBuilder.js";

const BULLET = chalk.hex("#F97316")("│");

export async function execute(
  graph: TaskGraph,
  projectDir: string,
  llm: LLMClient,
  model: string
): Promise<{ filesWritten: string[]; elapsed: number }> {
  const tools = {
    code_writer: new CodeWriterTool(llm, model),
    xcode_builder: new XcodeBuilderTool(),
  };

  const total = graph.tasks.length;
  const allFiles: string[] = [];
  const startTime = Date.now();

  for (const [i, task] of graph.tasks.entries()) {
    const step = chalk.hex("#EA580C")(`[${i + 1}/${total}]`);
    const label = describeTask(task);
    const spinner = ora({
      text: `  ${BULLET}  ${step} ${label}`,
      indent: 0,
    }).start();

    try {
      let result: ToolResult;

      if (task.action === "build_and_verify") {
        spinner.stop();
        console.log(`  ${BULLET}  ${step} ${label}`);
        result = await runWithAutoFix(task, projectDir, tools, llm, model);
      } else {
        result = await tools[task.tool].run(task, projectDir);
      }

      if (result.success) {
        if (task.action !== "build_and_verify") {
          spinner.stopAndPersist({
            symbol: `  ${BULLET}  ${chalk.green("✔")}`,
            text: `${step} ${label}`,
          });
        } else {
          console.log(`  ${BULLET}  ${chalk.green("✔")} ${step} ${label}`);
        }
        if (result.filesWritten?.length) {
          result.filesWritten.forEach((f) =>
            console.log(`  ${BULLET}    ${chalk.dim(f)}`)
          );
          allFiles.push(...result.filesWritten);
        }
      } else {
        if (task.action !== "build_and_verify") {
          spinner.stopAndPersist({
            symbol: `  ${BULLET}  ${chalk.red("✘")}`,
            text: `${step} ${chalk.red(label)}`,
          });
        } else {
          console.log(`  ${BULLET}  ${chalk.red("✘")} ${step} ${chalk.red(label)}`);
        }
        console.log(`  ${BULLET}`);
        console.log(`  ${BULLET}  ${chalk.red(result.error)}`);
        process.exit(1);
      }
    } catch (err) {
      spinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.red("✘")}`,
        text: `${step} ${chalk.red(label)}`,
      });
      throw err;
    }
  }

  const elapsed = (Date.now() - startTime) / 1000;
  return { filesWritten: allFiles, elapsed };
}

async function runWithAutoFix(
  task: Task,
  projectDir: string,
  tools: {
    code_writer: CodeWriterTool;
    xcode_builder: XcodeBuilderTool;
  },
  llm: LLMClient,
  model: string
): Promise<ToolResult> {
  const result = await tools.xcode_builder.run(task, projectDir);

  if (!result.success && result.error) {
    console.log(`  ${BULLET}`);
    console.log(`  ${BULLET}  ${chalk.yellow("⚠")} Build failed — attempting auto-fix...`);

    const spinner = ora({
      text: `  ${BULLET}  Analyzing build errors...`,
      indent: 0,
    }).start();

    try {
      const patchTask = await planPatch(result.error, projectDir, llm, model);
      const fileName = (patchTask.params?.file as string) || "unknown file";
      spinner.text = `  ${BULLET}  Patching ${chalk.cyan(fileName)}...`;

      await tools.code_writer.run(patchTask, projectDir);
      spinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.green("✔")}`,
        text: `Patch applied — retrying build...`,
      });
      console.log(`  ${BULLET}`);

      return await tools.xcode_builder.run(task, projectDir);
    } catch (err) {
      spinner.stopAndPersist({
        symbol: `  ${BULLET}  ${chalk.red("✘")}`,
        text: chalk.red("Auto-fix failed"),
      });
      return result;
    }
  }

  return result;
}

async function planPatch(
  errors: string,
  projectDir: string,
  llm: LLMClient,
  model: string
): Promise<Task> {
  const response = await llm.chat({
    model,
    maxTokens: 1024,
    system: `You are Kror. Given build errors, return a single JSON task to fix them.
Return ONLY valid JSON. No prose. No markdown.
Schema: { "id": "fix1", "tool": "code_writer", "action": "patch_file", "params": { "file": "relative/path.swift", "errors": ["error line 1", "error line 2"] } }`,
    messages: [
      {
        role: "user",
        content: `Build errors:\n${errors}\n\nProject directory: ${projectDir}`,
      },
    ],
  });

  return JSON.parse(extractJSON(response.text)) as Task;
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


function describeTask(task: Task): string {
  const descriptions: Record<string, string> = {
    create_project: "Creating Xcode project",
    write_app_entry: "Writing app entry point",
    write_config: "Writing configuration",
    write_models: "Writing data models",
    write_network_layer: "Writing network layer",
    write_feature_views: task.params?.feature
      ? `Writing ${task.params.feature} views`
      : "Writing feature views",
    add_spm_packages: "Adding SPM packages",
    set_build_settings: "Setting build settings",
    build_and_verify: "Building for simulator",
    patch_file: `Patching ${task.params?.file || "file"}`,
  };

  return descriptions[task.action] || `${task.tool}/${task.action}`;
}
