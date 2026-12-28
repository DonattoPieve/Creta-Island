// Compila o creta-hook e deixa uma cópia em src-tauri/binaries com o nome que o Tauri pede
// (creta-hook-<alvo>.exe), para o instalador colocá-lo ao lado do creta.exe.
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";

const release = process.argv[2] === "release";
const triple = execSync("rustc -vV").toString().match(/host: (\S+)/)[1];
const ext = process.platform === "win32" ? ".exe" : "";
const dest = `src-tauri/binaries/creta-hook-${triple}${ext}`;
// O build.rs do Tauri exige o arquivo já na primeira compilação: começa com um vazio.
mkdirSync("src-tauri/binaries", { recursive: true });
if (!existsSync(dest)) writeFileSync(dest, "");
execSync(`cargo build ${release ? "--release " : ""}--manifest-path src-tauri/Cargo.toml --bin creta-hook`, { stdio: "inherit" });
copyFileSync(`src-tauri/target/${release ? "release" : "debug"}/creta-hook${ext}`, dest);
