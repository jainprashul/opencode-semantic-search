import { loadConfig } from "../src/config";
import { buildDiagnosticBundle } from "../src/diagnostics/bundle";
import { createLogger } from "../src/logger";
import { createRuntime } from "../src/runtime";

function parseWorktreeArg(argv: string[]): string {
  const flag = argv.find((item) => item.startsWith("--worktree="));
  if (flag) return flag.replace("--worktree=", "");
  const idx = argv.indexOf("--worktree");
  if (idx >= 0) {
    const candidate = argv[idx + 1];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  return process.cwd();
}

async function main(): Promise<void> {
  const worktree = parseWorktreeArg(process.argv.slice(2));
  const config = await loadConfig(worktree);
  const logger = createLogger({
    enabled: false,
    level: "error",
  });
  const runtime = await createRuntime(worktree, config, logger);

  try {
    const bundle = await buildDiagnosticBundle(runtime);
    console.log(JSON.stringify(bundle, null, 2));
  } finally {
    runtime.store.close();
  }
}

void main();
