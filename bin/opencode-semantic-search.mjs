#!/usr/bin/env node
/**
 * Published package entry: npx / bunx opencode-semantic-search
 * Resolves the plugin root and runs install.sh so the shim points at the installed package copy.
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pluginRoot = join(__dirname, "..");
const installSh = join(pluginRoot, "install.sh");

function printHelp() {
  console.log(`OpenCode Semantic Search — installer

Usage:
  bunx opencode-semantic-search@latest [install] [options]
  npx opencode-semantic-search@latest [install] [options]

Options (passed to install.sh):
  --global              Install to ~/.config/opencode/plugins/ (default)
  --local               Install to ./.opencode/plugins/ in the current directory
  --ollama-model MODEL  Embedding model to pull (default: nomic-embed-text)
  --openai-key-env VAR  Use OpenAI; pass the env var name (e.g. OPENAI_API_KEY)
  --skip-ollama         Skip Ollama checks and model pull
  -h, --help            Show install.sh help

Examples:
  bunx opencode-semantic-search@latest
  bunx opencode-semantic-search@latest install --local
  bunx opencode-semantic-search@latest --openai-key-env OPENAI_API_KEY --skip-ollama

From a git clone:
  bash install.sh
  bash install.sh --local

Docs: https://github.com/jainprashul/opencode-semantic-search
`);
}

const argv = process.argv.slice(2);

if (argv[0] === "help" || argv[0] === "-h" || argv[0] === "--help") {
  printHelp();
  process.exit(0);
}

let installArgs;
if (argv.length === 0) {
  installArgs = [];
} else if (argv[0] === "install") {
  installArgs = argv.slice(1);
} else if (argv[0]?.startsWith("-")) {
  installArgs = argv;
} else {
  console.error(`Unknown command: ${argv[0]}. Try: opencode-semantic-search install [...]`);
  process.exit(1);
}

const result = spawnSync("bash", [installSh, ...installArgs], {
  stdio: "inherit",
  cwd: process.cwd(),
  env: {
    ...process.env,
    PLUGIN_DIR: pluginRoot
  }
});

process.exit(result.status ?? 1);
