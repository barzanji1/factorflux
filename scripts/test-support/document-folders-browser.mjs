// Exercises the real folder component against an isolated database-backed API.
// Called only by documentFolders.test.ts with VERIFY_FOLDER_BROWSER=1.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { presenceBrowser } from "./presence-browser.mjs";

export async function verifyFolderBrowser(app, origin, documentId) {
  const baseline = process.env.FOLDER_BROWSER_BASELINE_DIR;
  const condition = baseline ? "before" : "after";
  const assets = `${baseline ? `${baseline}/` : ""}dist/public/assets`;
  const component = `./${baseline ? `${baseline}/` : ""}client/src/components/documents/folder-browser`;
  const styles = (await readdir(assets)).filter(name => /^(?:App|AppShell|index)-.*\.css$/.test(name));
  assert(styles.length, "Build the production CSS before browser verification");
  const css = (await Promise.all(styles.map(name => readFile(`${assets}/${name}`, "utf8")))).join("\n");
  const bundle = await build({
    stdin: {
      contents: `
        import React, {useState,useEffect} from 'react';
        import {createRoot} from 'react-dom/client';
        import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
        import {FolderBrowser} from ${JSON.stringify(component)};
        const originalFetch=window.fetch.bind(window);
        window.fetch=(url,options={})=>originalFetch(url,{...options,headers:{...options.headers,'x-test-actor':'admin'}});
        function Fixture(){
          const [selection,onSelect]=useState({kind:'root'}),[moveDocumentId,onMoveDialogChange]=useState(null);
          useEffect(()=>{window.__folderSelection=selection;window.__openTestMove=()=>onMoveDialogChange(${documentId});},[selection]);
          return React.createElement(FolderBrowser,{selection,onSelect,moveDocumentId,onMoveDialogChange});
        }
        createRoot(document.getElementById('folder-fixture')).render(
          React.createElement(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})},
            React.createElement(Fixture)));
      `,
      resolveDir: process.cwd(), loader: "jsx",
    },
    bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
    minify: true, define: { "process.env.NODE_ENV": '"production"' },
  });
  app.get("/folder-fixture.js", (_req, res) => res.type("js").send(bundle.outputFiles[0].text));
  app.get("/", (_req, res) => res.type("html").send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body style="margin:0;background:#081b2b"><div class="ff-financial-dashboard-shell ff-institutional-root" style="padding:24px;min-height:100vh"><aside class="ff-neu-sidebar" style="display:none!important"></aside><main id="folder-fixture" style="max-width:1280px;margin:auto"></main></div><script src="/folder-fixture.js"></script></body></html>`));
  const browser = await presenceBrowser();
  const clickText = async text => {
    assert(await browser.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`), `Missing button: ${text}`);
  };
  const fillName = async name => browser.evaluate(`(()=>{
    const input=document.querySelector('[role=dialog] input');
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
    setter.call(input,${JSON.stringify(name)});input.dispatchEvent(new Event('input',{bubbles:true}));return true;
  })()`);
  const submitName = async name => {
    await fillName(name);
    await browser.waitFor(`document.querySelector('[role=dialog] button[type=submit]:not(:disabled)') !== null`);
    await browser.evaluate(`document.querySelector('[role=dialog] form').requestSubmit();true`);
    await browser.waitFor(`document.querySelector('[role=dialog]') === null`);
  };
  try {
    await browser.setViewport(1280, 900);
    await browser.navigate(origin);
    await browser.waitFor(`document.querySelectorAll('article').length >= 3`);
    await clickText("New folder");
    await browser.waitFor(`document.querySelector('[role=dialog] input') !== null`);
    await submitName("Browser folder");
    await browser.waitFor(`document.body.textContent.includes('Browser folder')`);
    await browser.evaluate(`document.querySelector('[aria-label="Rename Browser folder"]').click();true`);
    await browser.waitFor(`document.querySelector('[role=dialog] input') !== null`);
    await submitName("Browser renamed");
    await browser.waitFor(`document.body.textContent.includes('Browser renamed')`);
    await browser.evaluate(`window.__openTestMove();true`);
    await browser.waitFor(`document.querySelector('[role=dialog] [aria-label="Folder destinations"] button') !== null`);
    await browser.waitFor(`!![...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.includes('Browser renamed'))`);
    await browser.evaluate(`(()=>{[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.includes('Browser renamed')).click();return true})()`);
    await browser.waitFor(`document.querySelector('[role=dialog]') === null`);
    await browser.waitFor(`!![...document.querySelectorAll('article')].find(a=>a.textContent.includes('Browser renamed')&&a.textContent.includes('1 file'))`);
    const appearance = await browser.evaluate(`(()=>{const card=[...document.querySelectorAll('article')].find(a=>a.textContent.includes('Browser renamed'));return {background:getComputedStyle(card).backgroundImage,color:getComputedStyle(card).color,hasOrangeFolder:!!card.querySelector('path[fill="#F58232"]'),columns:getComputedStyle(card.parentElement).gridTemplateColumns.split(' ').length,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
    assert.equal(appearance.hasOrangeFolder, true);
    assert.equal(appearance.columns, 4);
    assert.equal(appearance.overflow, false);
    await writeFile(`generated-artifacts/backend-incident/document-folders-${condition}-grid.jpg`, await browser.screenshot());
    await browser.evaluate(`document.querySelector('[aria-label="List view"]').click();true`);
    await browser.waitFor(`document.querySelector('[aria-label="List view"]').getAttribute('aria-pressed') === 'true'`);
    assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('article button')).flexDirection`), "row", "List folder names must sit beside their icon");
    await browser.evaluate(`document.querySelector('[aria-label="Grid view"]').click();true`);
    await browser.setViewport(390, 844);
    assert.equal(await browser.evaluate(`document.documentElement.scrollWidth>innerWidth`), false);
    await writeFile(`generated-artifacts/backend-incident/document-folders-${condition}-mobile.jpg`, await browser.screenshot());
    await browser.evaluate(`document.querySelector('[aria-label="List view"]').click();true`);
    await browser.waitFor(`document.querySelector('[aria-label="List view"]').getAttribute('aria-pressed') === 'true'`);
    assert.equal(await browser.evaluate(`document.documentElement.scrollWidth>innerWidth`), false, "Phone list view must not overflow");
    assert.equal(await browser.evaluate(`(()=>{const name=document.querySelector('article button span[title]');return name.getBoundingClientRect().width>80})()`), true, "Phone list must leave room for folder names");
    await writeFile(`generated-artifacts/backend-incident/document-folders-${condition}-mobile-list.jpg`, await browser.screenshot());
    await browser.evaluate(`document.querySelector('[aria-label="Grid view"]').click();true`);
    await browser.setViewport(1280, 900);
    await browser.evaluate(`(()=>{[...document.querySelectorAll('article button')].find(b=>b.textContent.includes('Browser renamed')).click();return true})()`);
    await browser.waitFor(`window.__folderSelection?.kind === 'folder'`);
    if (!baseline) {
      await clickText("New folder");
      await browser.waitFor(`document.querySelector('[role=dialog] input') !== null`);
      await submitName("Browser nested");
      await browser.waitFor(`document.querySelector('[role=dialog]') === null && [...document.querySelectorAll('article')].some(e=>e.textContent.includes('Browser nested'))`);
      await browser.navigate(origin);
      await browser.waitFor(`!!document.querySelector('article')`);
      await browser.evaluate(`(()=>{[...document.querySelectorAll('article button')].find(b=>b.textContent.includes('Browser renamed')).click();return true})()`);
      await browser.waitFor(`[...document.querySelectorAll('article')].some(e=>e.textContent.includes('Browser nested'))`);
      await writeFile(`generated-artifacts/backend-incident/document-folders-after-nested.jpg`, await browser.screenshot());
      await browser.evaluate(`document.querySelector('[aria-label="Rename Browser nested"]').click();true`);
      await submitName("Browser nested renamed");
      await browser.waitFor(`document.querySelector('[role=dialog]') === null && !!document.querySelector('[aria-label="Move folder Browser nested renamed"]')`);
      await browser.evaluate(`document.querySelector('[aria-label="Move folder Browser nested renamed"]').click();true`);
      await browser.waitFor(`!!document.querySelector('[role=dialog]')`);
      await browser.evaluate(`(()=>{[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.trim()==='Root').click();return true})()`);
      await browser.waitFor(`document.querySelector('[role=dialog]') === null && document.querySelectorAll('article').length===0`);
    }
    await clickText("Root");
    await browser.waitFor(`window.__folderSelection?.kind === 'root'`);
    await browser.evaluate(`window.__openTestMove();true`);
    await browser.waitFor(`document.querySelector('[role=dialog]') !== null`);
    await browser.evaluate(`(()=>{[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.includes('Unfiled')).click();return true})()`);
    await browser.waitFor(`document.querySelector('[role=dialog]') === null`);
    await clickText("Unfiled");
    await browser.waitFor(`window.__folderSelection?.kind === 'unfiled'`);
    await clickText("All documents");
    await browser.waitFor(`window.__folderSelection?.kind === 'all'`);
    assert.deepEqual(browser.exceptions, []);
    return { condition, create: true, rename: true, move: true, unfile: true, locations: true, nestedPersistence: !baseline, folderMove: !baseline, fourColumns: true, mobileOverflow: false, ...appearance };
  } finally { await browser.close(); }
}
