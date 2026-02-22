import { execSync, spawn } from "child_process";
import chalk from "chalk";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { Task, ToolResult } from "../types.js";
import { loadState, saveState } from "../agent/context.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SCRIPTS_DIR = join(__dirname, "..", "..", "src", "scripts");

export class XcodeBuilderTool {
  private preflightDone = false;

  async run(task: Task, projectDir: string): Promise<ToolResult> {
    if (!this.preflightDone) {
      const check = this.preflightCheck();
      if (!check.success) return check;
      this.preflightDone = true;
    }

    switch (task.action) {
      case "create_project":
        return this.createProject(projectDir);
      case "add_spm_packages":
        return this.addSpmPackages(projectDir);
      case "set_build_settings":
        return this.setBuildSettings(projectDir);
      case "build_and_verify":
        return this.buildAndVerify(projectDir);
      default:
        return {
          success: false,
          output: `Unknown action: ${task.action}`,
          error: `xcode_builder has no action "${task.action}"`,
        };
    }
  }

  private preflightCheck(): ToolResult {
    try {
      execSync("xcode-select -p", { stdio: "pipe" });
    } catch {
      return {
        success: false,
        output: "Xcode not found",
        error:
          "Xcode command line tools not installed. Run: xcode-select --install",
      };
    }

    try {
      execSync("ruby --version", { stdio: "pipe" });
    } catch {
      return {
        success: false,
        output: "Ruby not found",
        error: "Ruby is required. Install via: brew install ruby",
      };
    }

    try {
      const gems = execSync("gem list xcodeproj", { encoding: "utf-8" });
      if (!gems.includes("xcodeproj")) {
        return {
          success: false,
          output: "xcodeproj gem missing",
          error:
            "The xcodeproj gem is required. Install via: gem install xcodeproj",
        };
      }
    } catch {
      return {
        success: false,
        output: "gem check failed",
        error: "Could not check for xcodeproj gem. Install via: gem install xcodeproj",
      };
    }

    return { success: true, output: "Preflight passed" };
  }

  private async createProject(projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const scriptPath = join(SCRIPTS_DIR, "create_project.rb");

    try {
      execSync(
        `ruby "${scriptPath}" "${state.app_name}" "${state.bundle_id}" "${state.team_id}" "${projectDir}"`,
        { stdio: "pipe" }
      );
    } catch (err: unknown) {
      const error = err as { stderr?: Buffer };
      return {
        success: false,
        output: "Failed to create Xcode project",
        error: error.stderr?.toString() || "Ruby script failed",
      };
    }

    const xcprojPath = join(projectDir, `${state.app_name}.xcodeproj`);

    // Validate project
    try {
      execSync(`xcodebuild -list -project "${xcprojPath}"`, { stdio: "pipe" });
    } catch {
      return {
        success: false,
        output: "Created project is invalid",
        error: `xcodebuild -list failed on ${xcprojPath}`,
      };
    }

    saveState(projectDir, {
      ...state,
      xcode_project_path: xcprojPath,
    });

    return {
      success: true,
      output: `Created ${state.app_name}.xcodeproj`,
    };
  }

  private async addSpmPackages(projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const scriptPath = join(SCRIPTS_DIR, "add_spm_packages.rb");

    try {
      execSync(
        `ruby "${scriptPath}" "${state.xcode_project_path}" "${state.app_name}"`,
        { stdio: "pipe" }
      );
    } catch (err: unknown) {
      const error = err as { stderr?: Buffer };
      return {
        success: false,
        output: "Failed to add SPM packages",
        error: error.stderr?.toString() || "Ruby script failed",
      };
    }

    return {
      success: true,
      output: "Added supabase-swift 2.0.0, purchases-ios 4.0.0",
    };
  }

  private async setBuildSettings(projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);

    try {
      const script = `
require 'xcodeproj'
project = Xcodeproj::Project.open("${state.xcode_project_path}")
project.targets.first.build_configurations.each do |config|
  config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = "${state.bundle_id}"
  config.build_settings['DEVELOPMENT_TEAM'] = "${state.team_id}"
end
project.save
`;
      execSync(`ruby -e '${script}'`, { stdio: "pipe" });
    } catch (err: unknown) {
      const error = err as { stderr?: Buffer };
      return {
        success: false,
        output: "Failed to set build settings",
        error: error.stderr?.toString() || "Ruby script failed",
      };
    }

    return { success: true, output: "Build settings updated" };
  }

  private async buildAndVerify(projectDir: string): Promise<ToolResult> {
    const state = loadState(projectDir);
    const scheme = state.app_name;

    console.log(
      chalk.dim("\n  ── Build Output ────────────────────────────")
    );

    return new Promise((resolve) => {
      const proc = spawn("xcodebuild", [
        "build",
        "-project",
        state.xcode_project_path,
        "-scheme",
        scheme,
        "-destination",
        "platform=iOS Simulator,name=iPhone 14 Pro",
        "-quiet",
      ], { cwd: projectDir });

      const errors: string[] = [];

      proc.stdout.on("data", (chunk: Buffer) => {
        const lines = chunk.toString().split("\n").filter(Boolean);
        for (const line of lines) {
          if (line.includes("error:")) {
            console.log("  " + chalk.red(line.trim()));
            errors.push(line.trim());
          } else if (line.includes("warning:")) {
            console.log("  " + chalk.yellow(line.trim()));
          } else {
            console.log("  " + chalk.dim(line.trim()));
          }
        }
      });

      proc.stderr.on("data", (chunk: Buffer) => {
        const lines = chunk.toString().split("\n").filter(Boolean);
        for (const line of lines) {
          if (line.includes("error:")) {
            console.log("  " + chalk.red(line.trim()));
            errors.push(line.trim());
          }
        }
      });

      proc.on("close", (code) => {
        console.log(
          chalk.dim(
            "  ────────────────────────────────────────────\n"
          )
        );

        const currentState = loadState(projectDir);
        if (code === 0) {
          saveState(projectDir, {
            ...currentState,
            last_build_status: "success",
          });
          resolve({ success: true, output: "Build succeeded" });
        } else {
          saveState(projectDir, {
            ...currentState,
            last_build_status: "failure",
          });
          resolve({
            success: false,
            output: "Build failed",
            error: errors.join("\n"),
          });
        }
      });
    });
  }
}
