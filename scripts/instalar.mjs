// npm run instalar: gera o instalador e instala a Creta por cima, sem cliques.
import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
try {
  execSync("taskkill /IM creta.exe /F", { stdio: "ignore" }); // fecha a Creta aberta
} catch {} // não estava aberta
run("npm run tauri build");
const dir = "src-tauri\\target\\release\\bundle\\nsis";
const setup = readdirSync(dir).find((f) => f.endsWith("-setup.exe"));
run(`"${dir}\\${setup}" /S`); // /S = instala em silêncio
run(`start "" "%LOCALAPPDATA%\\Creta\\creta.exe"`);
console.log("Creta instalada e aberta.");
