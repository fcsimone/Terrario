"use strict";
// Optional real-browser acceptance. No dependency is added to the static app.
// PLAYWRIGHT_MODULE can point at an existing Playwright installation.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const {isDeepStrictEqual}=require("node:util");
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
      const context = await browser.newContext({viewport:{width,height:1000}, hasTouch:width===390, isMobile:width===390, acceptDownloads:true});
      await context.addInitScript(({key, world}) => {
        if (!sessionStorage.getItem("fixture-loaded")) {
          localStorage.setItem(key, JSON.stringify(world)); sessionStorage.setItem("fixture-loaded", "1");
        }
        // Pause before the first frame so fixture timing does not depend on CPU load.
        addEventListener("DOMContentLoaded",()=>document.getElementById("playBtn").click(),{once:true});
      }, {key:STORE, world:initial});
      // Observe actual Canvas label positions without adding a test API to the app.
      await context.addInitScript(() => {
        const proto=CanvasRenderingContext2D.prototype, transform=proto.setTransform, fill=proto.fillText;
        proto.setTransform=function(...args){if(this.canvas.id==='map')window.drawnLabels={};return transform.apply(this,args);};
        proto.fillText=function(text,x,y,...args){
          if(this.canvas.id==='map'&&String(text).includes(' · '))window.drawnLabels[text]={x,y,w:this.measureText(text).width+18,h:23};
          return fill.call(this,text,x,y,...args);
        };
      });
      const page = await context.newPage();
      page.on("pageerror", error => report.errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") report.errors.push(message.text()); });
      await page.goto(url);
      assert.equal(await page.locator("#runText").textContent(), "Pausado");
      return {context,page};
    }
    const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), STORE);

    async function paint(page) { await page.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))); }
    async function point(page,town) {
      return page.locator('#map').evaluate((canvas,{town,W,H})=>{
        const r=canvas.getBoundingClientRect(),s=Math.min(r.width/W,r.height/H);
        return {x:r.x+(r.width-W*s)/2+(town.x+.5)*s,y:r.y+(r.height-H*s)/2+(town.y+.5)*s};
      },{town,W:sim.W,H:sim.H});
    }
    async function label(page,name) {
      await paint(page);
      const result=await page.evaluate(name=>{
        const entry=Object.entries(window.drawnLabels).find(([text])=>text.startsWith(name+' · '));
        if(!entry)return null;
        const r=document.getElementById('map').getBoundingClientRect();
        return {text:entry[0],...entry[1],x:r.x+entry[1].x,y:r.y+entry[1].y};
      },name);
      assert(result,'label drawn for '+name);return result;
    }
    async function tap(page,p,width) {
      if(width===390)await page.touchscreen.tap(p.x,p.y);else await page.mouse.click(p.x,p.y);
    }
    async function selected(page,town) {
      assert.equal(await page.locator('#focusName').textContent(),town.name);
      assert.equal(await page.locator('#inspectBody .detail-title strong').textContent(),town.name);
      assert.equal(await page.locator('#allTowns').isVisible(),true);
    }
    async function labelsAvoidControls(page) {
      await paint(page);
      const collisions=await page.evaluate(()=>{
        const map=document.getElementById('map').getBoundingClientRect();
        const labels=Object.values(window.drawnLabels).map(p=>({x:p.x-p.w/2,y:p.y-p.h/2,w:p.w,h:p.h}));
        const controls=[...document.querySelectorAll('.map-tools,.map-label')].map(el=>{
          const r=el.getBoundingClientRect();return {x:r.x-map.x,y:r.y-map.y,w:r.width,h:r.height};
        });
        const overlap=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
        return labels.some((a,i)=>controls.some(b=>overlap(a,b))||labels.slice(i+1).some(b=>overlap(a,b)));
      });
      assert.equal(collisions,false,'labels avoid controls and one another');
    }
    for(const width of [1366,390]) {
      const initial=archive.record(sim.create()),town=initial.towns[0];
      const {context,page}=await open(initial,width);
      await page.locator('#map').scrollIntoViewIfNeeded();
      await tap(page,await point(page,town),width);await selected(page,town);
      const inquiry=await page.locator('#findings').innerHTML();
      await page.locator('#allTowns').click();
      assert.equal(await page.locator('#focusName').textContent(),'Povoados');
      await page.locator('#map').scrollIntoViewIfNeeded();
      await tap(page,await label(page,town.name),width);await selected(page,town);
      assert.equal(await page.locator('#findings').innerHTML(),inquiry,'label and marker same inquiry');
      await labelsAvoidControls(page);
      await page.locator('#allTowns').click();
      const row=page.locator('#findings [data-town="'+town.id+'"]');
      await row.focus();await page.keyboard.press('Enter');await selected(page,town);
      assert.equal(await page.locator('#focusName').evaluate(el=>el===document.activeElement),true);
      assert.equal(await page.locator('#findings').innerHTML(),inquiry,'list and map same inquiry');
      const summary=page.locator('#findings summary').first();
      await summary.focus();await page.keyboard.press('Enter');
      assert.equal(await page.locator('#findings details').first().getAttribute('open'),null);
      await page.locator('#stepBtn').evaluate(el=>el.click());await selected(page,town);
      assert.equal(await summary.evaluate(el=>el===document.activeElement),true,'summary retains keyboard focus across daily render');
      assert.equal(await page.locator('#findings details').first().getAttribute('open'),null,'closed history remains closed');
      for(const layer of ['food','territory','terrain']) {
        await page.locator('[data-layer="'+layer+'"]').click();await selected(page,town);
        assert.equal(await page.locator('[data-layer="'+layer+'"]').getAttribute('aria-pressed'),'true');
      }
      await page.locator('#findings [data-locate]').click();
      assert.equal(await page.locator('#map').evaluate(el=>el===document.activeElement),true);
      await page.locator('#zoomIn').click();await page.locator('#zoomIn').click();
      await page.locator('#map').focus();await page.keyboard.press('ArrowLeft');await selected(page,town);
      // Drag via actual mouse or touch input while zoomed; it must preserve selection.
      const r=await page.locator('#map').boundingBox(),from={x:r.x+r.width*.5,y:r.y+r.height*.65};
      if(width===390) {
        const cdp=await context.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...from,id:1}]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from.x+40,y:from.y+30,id:1}]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
      } else {
        await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(from.x+60,from.y+30,{steps:4});await page.mouse.up();
      }
      await selected(page,town);await labelsAvoidControls(page);
      await page.locator('#zoomReset').click();await page.locator('#map').focus();await page.keyboard.press('Escape');
      assert.equal(await page.locator('#focusName').textContent(),'Povoados');
      const inspectorRow=page.locator('#inspectBody [data-town="'+town.id+'"]');
      await inspectorRow.focus();await page.keyboard.press('Enter');await selected(page,town);
      const firstPerson=page.locator('#inspectBody [data-person]').first();
      await firstPerson.focus();await page.keyboard.press('Enter');
      assert.equal(await page.locator('#inspectTitle').textContent(),'Habitante');
      assert.equal(await page.locator('#backBtn').textContent(),'Povoado');
      await page.locator('#backBtn').click();await selected(page,town);
      await page.locator('#backBtn').click();assert.equal(await page.locator('#focusName').textContent(),'Povoados');
      // The overview row keeps focus through a day of simulation as well.
      await row.focus();await page.locator('#stepBtn').evaluate(el=>el.click());
      assert.equal(await row.evaluate(el=>el===document.activeElement),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await row.click();await page.locator('#map').scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(evidence,'etapa05-'+(width===390?'390px':'desktop')+'.png'),fullPage:true});
      // Navigation, layers and camera consumed no simulation randomness or collection days.
      assert(isDeepStrictEqual(await saved(page),advance(clone(initial),2)),"exact world and archive after two explicit steps");
      report.scenarios.push({width,markerLabelAndLists:true,touch:width===390,keyboard:true,focusAcrossUpdates:true,
        layersPreserveSelection:true,dragPreservesSelection:true,labelsAvoidControls:true,noOverflow:true,readOnlyNavigation:true});
      await context.close();
    }
    // Extinction makes a selected person's card fall back to the same town.
    const dying=sim.create(),deadTown=dying.towns[0];
    for(const p of dying.people){p.health=.01;p.hunger=100;}
    const {context:deadContext,page:deadPage}=await open(archive.record(dying),390);
    await deadPage.locator('#findings [data-town="'+deadTown.id+'"]').click();
    await deadPage.locator('#inspectBody [data-person]').first().click();
    await deadPage.locator('#yearBtn').click();await deadPage.waitForFunction(()=>!document.getElementById('yearBtn').disabled);
    await selected(deadPage,deadTown);
    assert.match(await deadPage.locator('#findings').textContent(),/Povoado desabitado.*Sem habitantes desde Ano 1 · dia 2/s);
    assert.match(await deadPage.locator('#findings').textContent(),/Ano 1 · concluído · parcial/);
    assert.match(await deadPage.locator('#inspectBody').textContent(),/O povoado está vazio/);
    await deadPage.locator('#findings [data-locate]').click();
    assert.match((await label(deadPage,deadTown.name)).text,/desabitado/);await labelsAvoidControls(deadPage);
    await deadPage.locator('#allTowns').click();
    assert.equal(await deadPage.locator('#findings [data-town]').count(),dying.towns.length);
    await deadPage.locator('#findings [data-town="'+deadTown.id+'"]').click();await selected(deadPage,deadTown);
    await deadPage.screenshot({path:path.join(evidence,'etapa05-desabitado.png'),fullPage:true});
    report.scenarios.push({emptyTown:true,lastObservedYear:true,personDeathFallback:true,emptyTownLocation:true});
    await deadContext.close();
    // Use a real migration from the deterministic engine, including origin links.
    const migration=advance(archive.record(sim.create()),2497),next=advance(clone(migration),1);
    const migrant=migration.people.find(p=>next.people.some(q=>q.id===p.id&&q.town!==p.town));
    assert(migrant,'real migration fixture at day 2499');
    const origin=migration.towns.find(t=>t.id===migrant.town);
    const {context:moveContext,page:movePage}=await open(migration);
    await movePage.locator('#findings [data-town="'+origin.id+'"]').click();
    await movePage.locator('#inspectBody [data-person="'+migrant.id+'"]').click();
    await movePage.locator('#stepBtn').click();await selected(movePage,origin);
    assert.equal(await movePage.locator('#inspectTitle').textContent(),'Povoado');
    await movePage.locator('#allTowns').click();const colony=next.towns.at(-1);
    await movePage.locator('#findings [data-town="'+colony.id+'"]').click();await selected(movePage,colony);
    assert.match(await movePage.locator('#findings').textContent(),/Origem:/);
    await movePage.locator('#findings [data-town="'+origin.id+'"]').click();await selected(movePage,origin);
    report.scenarios.push({realMigrationDay:2499,personMigrationFallback:true,colonyOriginNavigation:true});
    await moveContext.close();
    const legacy=JSON.parse(await fs.readFile(path.join(__dirname,'fixtures/prototype-v1.json'),'utf8'));
    const {context:oldContext,page:oldPage}=await open(legacy);
    await oldPage.locator('#findings [data-town]').first().click();
    assert.match(await oldPage.locator('#findings').textContent(),/A coleta começou com a população observada/);
    assert.match(await oldPage.locator('#findings').textContent(),/Ano 3 · em andamento · parcial/);
    report.scenarios.push({legacySave:true,partialCoverage:true});await oldContext.close();
    assert.deepEqual(report.errors, []);
    await fs.writeFile(path.join(evidence,'etapa05-browser.json'),JSON.stringify(report,null,2)+'\n');
    console.log(JSON.stringify(report,null,2));
  } finally {
    await browser?.close(); await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => {console.error(error); process.exitCode=1;});
