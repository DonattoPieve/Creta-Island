// Barra rápida do painel (luz noturna e seletores de som) no Edge, com o Tauri simulado.
// Uso: npx vite build && node --test tests/luz-noturna.test.mjs
import { after, before, beforeEach, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
let browser, page, errors;
before(async () => (browser = await chromium.launch({ channel: "msedge" })));
after(() => browser.close());

beforeEach(async () => {
  errors = [];
  page = await browser.newPage({ viewport: { width: 700, height: 520 }, locale: "pt-BR" });
  page.on("pageerror", (e) => errors.push(e.message));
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
    const t = window.__TAURI_INTERNALS__;
    const real = t.invoke.bind(t);
    window.__sent = [];
    let cpu = 0;
    t.invoke = async (cmd, args) => {
      if (cmd === "sys_stats") return { cpu: ++cpu % 100, ram: 50 }; // muda sempre: força o redesenho
      if (cmd === "night_set") {
        window.__sent.push({ ...args, at: performance.now() });
        await new Promise((r) => setTimeout(r, window.__slow ?? 0));
        if (window.__fail) throw "falhou";
      }
      return real(cmd, args);
    };
  });
  await page.goto("http://creta.test/");
  await page.waitForTimeout(300);
  await page.locator("#island").dispatchEvent("pointerdown");
  await page.waitForSelector("#night-str");
  await page.waitForTimeout(600); // fim da animação de abrir
});
afterEach(async () => {
  await page.close();
  assert.deepEqual(errors, []);
});

const val = () => page.$eval("#night-str", (e) => e.value);
const sent = () => page.evaluate(() => window.__sent.map(({ at, ...a }) => a));
const focused = () => page.evaluate(() => document.activeElement?.id);
const mark = (id) => page.$eval(id, (e) => void (e.dataset.velho = "1"));
const isOld = (id) => page.$eval(id, (e) => e.dataset.velho === "1");
/** Espera a ilha redesenhar de fato (o elemento marcado sai). */
const redrawn = (id) => page.waitForFunction((s) => document.querySelector(s) && !document.querySelector(s).dataset.velho, id, { timeout: 6000 });
const box = () => page.$eval("#night-str", (e) => e.getBoundingClientRect().toJSON()); // numa chamada só: a ilha pode redesenhar no meio

test("setas: foco e valor sobrevivem ao redesenho, grava uma vez", async () => {
  await page.focus("#night-str");
  await mark("#night-str");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  assert.deepEqual(await sent(), []); // ainda dentro dos 200 ms
  await redrawn("#night-str");
  await page.waitForTimeout(300);
  assert.equal(await focused(), "night-str");
  assert.equal(await val(), "43");
  assert.deepEqual(await sent(), [{ strength: 0.43 }]);
  await page.keyboard.press("ArrowLeft"); // ainda responde depois de redesenhar
  assert.equal(await val(), "42");
});

test("seta segurada através de redesenhos: anda sempre e só grava o último", async () => {
  await page.focus("#night-str");
  await mark("#night-str");
  for (let i = 0; i < 50; i++) {
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(50);
  }
  await page.keyboard.up("ArrowRight");
  assert.equal(await isOld("#night-str"), false, "não houve redesenho durante o teste");
  await page.waitForTimeout(400);
  assert.equal(await val(), "90");
  assert.deepEqual(await sent(), [{ strength: 0.9 }]);
});

test("arrastar: não redesenha no meio; soltar fora grava e destrava", async () => {
  const b = await box();
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width * 0.4, y);
  await page.mouse.down();
  await mark("#night-str");
  await page.mouse.move(b.x + b.width * 0.8, y, { steps: 5 });
  await page.waitForTimeout(2500);
  assert.equal(await isOld("#night-str"), true, "redesenhou durante o arraste");
  assert.deepEqual(await sent(), []);
  const v = await val();
  assert.ok(Number(v) > 65, v);
  await page.mouse.move(b.x + b.width * 0.8, y + 250, { steps: 5 }); // fora do regulador
  const solto = await val();
  await page.mouse.up();
  await redrawn("#night-str");
  await page.waitForTimeout(300);
  assert.equal(await val(), solto);
  assert.deepEqual(await sent(), [{ strength: Number(solto) / 100 }]);
});

test("ligar/desligar dentro dos 200 ms não perde a intensidade", async () => {
  await page.focus("#night-str");
  await page.keyboard.press("ArrowRight");
  await page.click('[data-a="night:toggle"]');
  await page.waitForTimeout(700);
  assert.deepEqual(await sent(), [{ on: false }, { strength: 0.41 }]);
  assert.equal(await val(), "41");
  assert.equal(await page.$eval('[data-a="night:toggle"]', (e) => e.classList.contains("on")), false);
});

test("loadQuick com gravação pendente ou em andamento não volta o valor", async () => {
  await page.evaluate(() => (window.__slow = 1500));
  await page.focus("#night-str");
  await page.keyboard.press("ArrowRight");
  await page.selectOption("#aud-out", "out-2"); // chama loadQuick com o valor antigo no Windows
  await page.waitForTimeout(150);
  assert.equal(await val(), "41");
  await page.waitForTimeout(300); // gravação em andamento
  await page.selectOption("#aud-out", "out-1");
  await page.waitForTimeout(200);
  assert.equal(await val(), "41");
  await page.waitForTimeout(1500);
  assert.equal(await val(), "41");
});

for (const redesenhou of [true, false])
  test(`night_set falhando volta ao valor anterior (${redesenhou ? "depois de" : "sem"} redesenhar)`, async () => {
    await page.evaluate((r) => { window.__fail = true; window.__slow = r ? 2500 : 0; }, redesenhou);
    await page.focus("#night-str");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
    assert.equal(await val(), "45");
    await page.waitForTimeout(redesenhou ? 3000 : 400);
    assert.equal(await val(), "40");
    assert.equal(await focused(), "night-str");
    await page.evaluate(() => { window.__fail = false; window.__slow = 0; });
    await page.keyboard.press("ArrowRight"); // volta a gravar
    await page.waitForTimeout(400);
    assert.equal(await val(), "41");
    assert.deepEqual((await sent()).at(-1), { strength: 0.41 });
  });

test("falha antiga não desfaz valor novo", async () => {
  await page.evaluate(() => { window.__fail = true; window.__slow = 500; });
  await page.focus("#night-str");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(550); // a 1ª está em andamento
  await page.keyboard.press("ArrowRight");
  await page.evaluate(() => (window.__slow = 1000));
  await page.waitForTimeout(300); // a 1ª já falhou
  assert.equal(await val(), "42");
  await page.evaluate(() => (window.__fail = false));
  await page.waitForTimeout(1200);
  assert.equal(await val(), "42");
});

test("pedido do Claude aparece com o regulador focado", async () => {
  await page.focus("#night-str");
  await page.evaluate(() => window.__fire("claude-request", { id: 7, tool: "Bash", input: { command: "echo regulador" }, cwd: "C:\\Teste" }));
  await page.waitForFunction(() => document.body.innerText.includes("echo regulador"), null, { timeout: 1000 });
});

test("pedido do Claude durante o arraste aparece ao soltar", async () => {
  const b = await box();
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height / 2, { steps: 3 });
  await page.evaluate(() => window.__fire("claude-request", { id: 8, tool: "Bash", input: { command: "echo arraste" }, cwd: "C:\\Teste" }));
  await page.mouse.up();
  await page.waitForFunction(() => document.body.innerText.includes("echo arraste"), null, { timeout: 3000 });
  await page.waitForTimeout(400);
  assert.equal((await sent()).length, 1);
});

test("seletores de som: abertos não são redesenhados; trocar aplica e solta", async () => {
  for (const [id, alvo] of [["#aud-out", "out-2"], ["#aud-in", "in-2"]]) {
    await page.click(id);
    await mark(id);
    await page.waitForTimeout(3000);
    assert.equal(await isOld(id), true, "redesenhou com o seletor aberto");
    assert.equal(await focused(), id.slice(1));
    await page.keyboard.press("Escape");
    await page.selectOption(id, alvo);
    await redrawn(id);
    assert.equal(await page.$eval(id, (e) => e.value), alvo);
  }
  const sets = await page.evaluate(() => window.__calls.filter((c) => c.cmd === "audio_set").map((c) => c.args.id));
  assert.deepEqual(sets, ["out-2", "in-2"]);
});
