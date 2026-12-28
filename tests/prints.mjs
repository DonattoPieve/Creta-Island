// Abre o dist/ com o mock do Tauri e tira um print de cada estado e aba em tests/prints/.
// Uso: npm run prints (gera o dist/ antes). Usa o Edge do Windows, sem baixar navegador.
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const out = join(import.meta.dirname, "prints");
mkdirSync(out, { recursive: true });
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wav": "audio/wav", ".mp3": "audio/mpeg" };

const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 700, height: 520 }, locale: "pt-BR" });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

// Serve o dist/ sem abrir porta; a internet fica de fora para o print sair sempre igual.
await page.route("**/*", (route) => {
  const url = new URL(route.request().url());
  if (url.hostname !== "creta.test") return route.fulfill({ json: [] });
  const file = url.pathname === "/" ? "/index.html" : url.pathname;
  try {
    return route.fulfill({ body: readFileSync(join(root, "dist", file)), contentType: mime[extname(file)] });
  } catch {
    return route.fulfill({ status: 404 });
  }
});
await page.addInitScript({ path: join(import.meta.dirname, "mock-tauri.js") });
await page.addInitScript(() => {
  const now = Date.now();
  localStorage.setItem("creta-rems", JSON.stringify([{ id: 1, text: "Beber água", at: now + 36e5, made: now }]));
  localStorage.setItem("creta-clips", JSON.stringify([{ text: "Texto copiado de teste", at: now }]));
  localStorage.setItem("creta-tray", JSON.stringify(["C:\\Teste\\relatório final.pdf", "C:\\Teste\\foto.png"]));
});

const fire = (event, payload) => page.evaluate(([e, p]) => window.__fire(e, p), [event, payload]);
const shot = async (name) => {
  await page.waitForTimeout(700); // espera o redesenho (500 ms) e as animações
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log(`tests/prints/${name}.png`);
};

try {
  await page.goto("http://creta.test/");
  await page.addStyleTag({ content: "html{background:#5b6b7f!important}" }); // a janela real é transparente
  await shot("00-pilula");

  await fire("media", { title: "Música de teste", artist: "Artista", cover: null, position: 60, duration: 200, playing: true });
  await shot("01-pilula-musica");

  await page.locator("#island").dispatchEvent("pointerdown");
  await page.waitForSelector("#island.wide");
  const views = await page.$$eval('[data-a^="view:"].pico, [data-a="view:settings"]', (els) => [
    ...new Set(els.map((e) => e.dataset.a.slice(5))),
  ]);
  if (views.length < 11) throw new Error(`esperava 10 abas + ajustes, achei: ${views}`);
  let n = 10;
  for (const v of views) {
    await page.locator(`[data-a="view:${v}"]`).first().dispatchEvent("pointerdown");
    await shot(`${n++}-${v}`);
  }

  await fire("claude-request", { id: 1, tool: "Bash", input: { command: "npm test" }, cwd: "C:\\Teste" });
  await shot("30-pedido-claude");

  // Ilha aberta só pelo pedido (sem clique): o estado do hook já tem de estar certo.
  await page.reload();
  await page.waitForTimeout(300); // espera os listeners
  await fire("claude-request", { id: 2, tool: "Bash", input: { command: "echo oi" }, cwd: "C:\\Teste" });
  await page.waitForTimeout(700);
  if (!(await page.innerText("body")).includes("Hook instalado")) throw new Error("pedido sem clique não mostrou 'Hook instalado'");
} finally {
  await browser.close();
}
if (errors.length) {
  console.error("Erros na página:\n" + errors.join("\n"));
  process.exit(1);
}
