"use strict";
// Optional real-browser acceptance. No dependency is added to the static app.
// PLAYWRIGHT_MODULE can point at an existing Playwright installation.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const sim = require("../dist/sim.js");
const archive = require("../dist/archive.js");
const {STORE} = require("../dist/app.js");
const dist = path.resolve(__dirname, "../dist");
const evidence = path.join(__dirname, "evidence");
const clone = w => JSON.parse(JSON.stringify(w));
function advance(w, days) {
  for (let i = 0; i < days; i++) { sim.step(w); archive.record(w); }
  return w;
}
async function main() {
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, "http://localhost").pathname;
    if (name === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    const file = {"/terrario/":"index.html", "/terrario/style.css":"style.css",
      "/terrario/sim.js":"sim.js", "/terrario/archive.js":"archive.js", "/terrario/app.js":"app.js"}[name];
    if (!file) { res.writeHead(404); res.end(); return; }
    try {
      const type = file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : "text/javascript";
      res.writeHead(200, {"Content-Type":type + "; charset=utf-8"}); res.end(await fs.readFile(path.join(dist, file)));
    } catch { res.writeHead(500); res.end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  const report = {scenarios:[], errors:[]};
  try {
    browser = await chromium.launch({headless:true,
      ...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} : {})});
    report.browser = await browser.version();
    const url = "http://127.0.0.1:" + server.address().port + "/terrario/";
    await fs.mkdir(evidence, {recursive:true});
    async function open(initial, width = 1366) {
      const context = await browser.newContext({viewport:{width,height:1000}, acceptDownloads:true});
      await context.addInitScript(({key, world}) => {
        if (!sessionStorage.getItem("fixture-loaded")) {
          localStorage.setItem(key, JSON.stringify(world)); sessionStorage.setItem("fixture-loaded", "1");
        }
      }, {key:STORE, world:initial});
      const page = await context.newPage();
      page.on("pageerror", error => report.errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") report.errors.push(message.text()); });
      await page.goto(url);
      await page.locator("#playBtn").click();
      assert.equal(await page.locator("#runText").textContent(), "Pausado");
      return {context,page};
    }
    const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), STORE);
    for (const width of [390, 1366]) {
      const {context,page} = await open(archive.record(sim.create()), width);
      for (let day = 0; day < 10; day++) await page.locator("#stepBtn").click();
      const totals = page.locator("#intervalTotals");
      const expected = await totals.textContent();
      assert.doesNotMatch(expected, /indisponíveis/);
      await page.locator(".event-chart").first().click();
      assert.equal(await totals.textContent(), expected);
      await page.locator("#yearBtn").click();
      await page.waitForFunction(() => !document.getElementById("yearBtn").disabled);
      const history = await saved(page);
      for (const first of [1, 2]) {
        await page.locator("#fromYear").selectOption(String(first));
        await page.locator("#toYear").selectOption("2");
        const current = archive.totals(history, null, (first - 1) * 360 + 1, history.day);
        assert.equal(await totals.textContent(),
          current.born + " nascimentos · " + current.deaths + " mortes · " +
          current.out + " saídas · " + current.low + " dias críticos");
      }
      report.scenarios.push({width, currentYearTotals:true});
      await context.close();
    }
    for (const start of [1, 150]) {
      const initial = advance(archive.record(sim.create()), start - 1);
      const expected = advance(clone(initial), 360);
      const {context,page} = await open(initial, start === 150 ? 390 : 1366);
      assert.equal((await saved(page)).day, start);
      const immediate = await page.evaluate(() => {
        const $ = id => document.getElementById(id);
        $("yearBtn").click();
        // Watch actual animation frames while timer batches execute.
        window.batchFrames = [];
        function sample() {
          window.batchFrames.push({progress:$("yearProgress").value, disabled:$("yearBtn").disabled});
          if ($("yearBtn").disabled) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
        $("yearBtn").click(); $("stepBtn").click(); $("newBtn").click();
        window.dispatchEvent(new KeyboardEvent("keydown", {code:"Space", bubbles:true}));
        return {progress:$("yearProgress").value, disabled:["yearBtn","stepBtn","playBtn","newBtn"].every(id => $(id).disabled)};
      });
      assert.deepEqual(immediate, {progress:0, disabled:true});
      await page.waitForFunction(() => !document.getElementById("yearBtn").disabled);
      assert.deepEqual(await saved(page), expected);
      assert.equal(await page.locator("#date").textContent(), "Ano 2 · dia " + start);
      assert.equal(await page.locator("#runText").textContent(), "Pausado");
      const frames = await page.evaluate(() => window.batchFrames);
      assert(frames.some(f => f.disabled && f.progress > 0 && f.progress < 360), "painting runs between batches");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false, "no page overflow at test viewport");
      await page.locator(".transport").scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(evidence, "etapa04-" + (start === 1 ? "desktop" : "390px") + ".png"), fullPage:true});
      const downloadEvent = page.waitForEvent("download");
      await page.locator("#exportBtn").click();
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), "terrario-Eden-01-dia-" + (start + 360) + ".json");
      assert.deepEqual(JSON.parse(await fs.readFile(await download.path(), "utf8")), expected);
      await page.reload(); await page.locator("#playBtn").click();
      assert.deepEqual(await saved(page), expected, "same-origin reload preserves exact world and archive");
      await page.locator("#map").focus(); await page.keyboard.press("Space");
      assert.equal(await page.locator("#runText").textContent(), "Em evolução");
      assert.equal(await page.locator("#yearFeedback").isVisible(), false);
      await page.keyboard.press("Space");
      assert.equal(await page.locator("#runText").textContent(), "Pausado");
      await page.locator("#stepBtn").click();
      assert.equal((await saved(page)).day, start + 361);
      // A native dialog and native Escape still restore the paused clock.
      const beforeDialog = await saved(page);
      await page.locator("#newBtn").click(); await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("newDialog").open);
      assert.equal(await page.locator("#newBtn").evaluate(el => el === document.activeElement), true);
      assert.deepEqual(await saved(page), beforeDialog);
      assert.equal(await page.locator("#runText").textContent(), "Pausado");
      await page.locator("#newBtn").click(); await page.locator("#cancelNew").click();
      assert.deepEqual(await saved(page), beforeDialog);
      assert.equal(await page.locator("#runText").textContent(), "Pausado");
      // Confirming a new world clears the old batch feedback and resumes.
      await page.locator("#newBtn").click(); await page.locator("#seed").fill("  São João  ");
      await page.locator("#createWorld").click(); await page.locator("#playBtn").click();
      assert.deepEqual(await saved(page), archive.record(sim.create("São João")));
      assert.equal(await page.locator("#yearFeedback").isVisible(), false);
      report.scenarios.push({start,end:expected.day,width:start === 1 ? 1366 : 390,
        exactWorldAndArchive:true, paintingBetweenBatches:true, frames:frames.length,
        sameOriginReload:true, nativeDownload:true, keyboardAndDialog:true, noOverflow:true});
      await context.close();
    }
    const initial = sim.create();
    for (const p of initial.people) { p.health=0.01; p.hunger=100; }
    archive.record(initial);
    const {context,page} = await open(initial);
    await page.locator("#yearBtn").click();
    await page.waitForFunction(() => !document.getElementById("yearBtn").disabled);
    assert.deepEqual(await saved(page), advance(clone(initial),360));
    assert.equal(await page.locator("#pop").textContent(), "0");
    report.scenarios.push({start:1,end:361,extinctionDay:2,exactWorldAndArchive:true});
    await context.close();
    assert.deepEqual(report.errors, []);
    await fs.writeFile(path.join(evidence,"etapa04-browser.json"), JSON.stringify(report,null,2) + "\n");
    console.log(JSON.stringify(report,null,2));
  } finally {
    await browser?.close(); await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
