// npm run instalar: gera o instalador e instala a Creta por cima, sem cliques.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
try {
  execSync("taskkill /IM creta.exe /F", { stdio: "ignore" }); // fecha a Creta aberta
} catch {} // não estava aberta
run("npm run tauri build");
const dir = "src-tauri\\target\\release\\bundle\\nsis";
// pela versão: a pasta guarda também os instaladores antigos
const { version } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const setup = `Creta_${version}_x64-setup.exe`;
run(`"${dir}\\${setup}" /S`); // /S = instala em silêncio
// via explorer: filha do app do Claude (MSIX), a Creta herdaria um HKCU isolado e a luz noturna não funcionaria.
// `start` fica porque o explorer sai com código 1 mesmo dando certo.
run(`start "" explorer.exe "%LOCALAPPDATA%\\Creta\\creta.exe"`);
console.log("Creta instalada e aberta.");
