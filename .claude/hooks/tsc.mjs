// Hook PostToolUse: checa os tipos quando um .ts muda. Saída 2 devolve os erros para o Claude corrigir.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { tool_input } = JSON.parse(readFileSync(0, "utf8"));
if (tool_input?.file_path?.endsWith(".ts")) {
  try {
    execSync("npx tsc --noEmit", { cwd: process.env.CLAUDE_PROJECT_DIR, stdio: "pipe" });
  } catch (e) {
    console.error(`${e.stdout}${e.stderr}`);
    process.exit(2);
  }
}
