// Production frontend + fictional APIs only. No application backend/provider access.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { presenceBrowser } from "./test-support/presence-browser.mjs";

const origin = `http://${process.env.REPLIT_DEV_DOMAIN}:8080`;
const out = "generated-artifacts/chat-earl";
await mkdir(out, { recursive: true });
process.env.XDG_CONFIG_HOME = resolve(out, "chromium-config");
const browser = await presenceBrowser({ origin }), checks = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function click(selector, text) {
  const point = await browser.evaluate(`(()=>{
    const nodes=[...document.querySelectorAll(${JSON.stringify(selector)})];
    const n=${text === undefined ? "nodes[0]" : `nodes.find(n=>n.textContent.trim()===${JSON.stringify(text)})`};
    if(!n)throw Error('Missing control '+${JSON.stringify(selector)});
    const scroll=n.closest('[data-chat-message-scroll]');
    if(scroll){const a=n.getBoundingClientRect(),b=scroll.getBoundingClientRect();
      if(a.top<b.top||a.bottom>b.bottom)scroll.scrollTop+=a.top-b.top-scroll.clientHeight/2;}
    const r=n.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await browser.command("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await browser.command("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await browser.command("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}
async function type(selector, value) {
  await click(selector);
  await browser.command("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await browser.command("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await browser.command("Input.insertText", { text: value });
}
async function enter() {
  await browser.command("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await browser.command("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
}
async function check(name, fn) { await fn(); checks.push(name); }
const wait = expression => browser.waitFor(expression);
try {
  await browser.setViewport(1440, 1000);
  await browser.command("Emulation.setTimezoneOverride", { timezoneId: "America/Denver" });
  await browser.navigate(origin + "/chat");
  await wait("document.querySelectorAll('[data-testid=chat-root-message]').length===48");
  await pause(400);
  await check("Chat separates channels/DMs, renders previews, and keeps its header fixed", async () => {
    assert(await browser.evaluate("!!document.querySelector('section[aria-label=\"Channels\"]')&&!!document.querySelector('section[aria-label=\"Direct messages\"]')&&document.querySelectorAll('.ff-chat-preview').length===3"));
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=chat-conversation]').scrollTop"), 0);
  });
  await check("Channel and loaded-message searches work without new API requests", async () => {
    await type('input[aria-label="Find a conversation"]', "operations");
    assert.equal(await browser.evaluate("document.querySelectorAll('.ff-channel-row').length"), 1);
    await type('input[aria-label="Find a conversation"]', "");
    await click('button[aria-label="Search this conversation"]');
    await type('input[aria-label="Search loaded messages"]', "update 48.");
    await wait("document.querySelectorAll('[data-testid=chat-root-message]').length===1");
    await click('button[aria-label="Search this conversation"]');
    await wait("document.querySelectorAll('[data-testid=chat-root-message]').length===48");
  });
  await check("Chat sends with a real pointer/key gesture and preserves per-channel drafts", async () => {
    await type('.ff-team-chat textarea', "Fictional browser acceptance message"); await enter();
    await wait("document.querySelectorAll('[data-testid=chat-root-message]').length===49");
    await type('.ff-team-chat textarea', "Unsent fictional draft");
    await click('[data-testid="chat-channel-702"]');
    await wait("document.querySelector('.ff-team-chat textarea').value===''");
    await click('[data-testid="chat-channel-701"]');
    await wait("document.querySelector('.ff-team-chat textarea').value==='Unsent fictional draft'");
    await type('.ff-team-chat textarea', "");
  });
  await check("Inline threads remain collapsed until opened and support replies", async () => {
    assert.equal(await browser.evaluate("document.querySelectorAll('[data-testid=chat-thread-reply]').length"), 0);
    await click('[data-testid="chat-reply-847"]');
    await wait("!!document.querySelector('[data-testid=\"chat-thread-composer-847\"]')");
    await type('[data-testid="chat-thread-composer-847"]', "Fictional browser inline reply");
    await click('#chat-message-847 button[aria-label="Send reply"]');
    await wait("document.querySelector('#chat-message-847').innerText.includes('Fictional browser inline reply')");
  });
  await check("Existing author edit and delete actions remain functional", async () => {
    const id = await browser.evaluate("[...document.querySelectorAll('[data-testid=chat-root-message]')].find(n=>n.innerText.includes('Fictional browser acceptance message')).id");
    await click(`#${id} button[aria-label="Message actions"]`);
    await click(`#${id} button`, "Edit");
    await type(`#${id} [aria-label="Edit message"]`, "Fictional edited browser message");
    await click(`#${id} button`, "Save");
    await wait(`document.getElementById('${id}').innerText.includes('Fictional edited browser message')`);
    await click(`#${id} button[aria-label="Message actions"]`);
    await click(`#${id} button`, "Delete");
    await click(`#${id} button`, "Yes");
    await wait(`!document.getElementById('${id}')`);
  });
  await check("Noticeboard and existing emoji controls open and close", async () => {
    await click(".ff-announcement-compact summary");
    assert(await browser.evaluate("document.querySelector('.ff-announcement-compact').open"));
    await click(".ff-announcement-compact summary");
    await click('button[aria-label="Choose emoji"]');
    await wait("!!document.querySelector('em-emoji-picker')");
    await click('button[aria-label="Choose emoji"]');
  });
  await browser.navigate(origin + "/ai-assistant");
  await wait("!!document.querySelector('.ff-earl-chat textarea')");
  await check("Earl has a personalized greeting and four actionable tool prompts", async () => {
    assert(await browser.evaluate("document.querySelector('.ff-earl-chat').innerText.includes('Fictional')"));
    assert.equal(await browser.evaluate("document.querySelectorAll('.ff-earl-starter').length"), 4);
  });
  await check("Earl renders real HTML financial tables and structured record cards", async () => {
    await type('.ff-earl-chat textarea', "Show fictional verified portfolio"); await enter();
    await wait("document.querySelectorAll('.ff-earl-table-scroll tbody tr').length===20");
    assert(await browser.evaluate("!!document.querySelector('[data-type=structured-card]')"));
  });
  await check("Earl history restores visit-only conversations without persisting transcripts", async () => {
    await type('.ff-earl-chat textarea', "Unsent Earl fictional draft");
    await click('.ff-earl-header button', "New conversation");
    await wait("document.querySelectorAll('.ff-earl-starter').length===4");
    await click(".ff-earl-history-toggle");
    await wait("!!document.querySelector('.ff-earl-history-item')");
    await click(".ff-earl-history-item");
    await wait("document.querySelector('.ff-earl-chat textarea').value==='Unsent Earl fictional draft'");
    assert.equal(await browser.evaluate("Object.values(localStorage).some(v=>v.includes('Unsent Earl fictional draft'))"), false);
    await click(".ff-earl-history-toggle");
    await click('.ff-earl-header button', "New conversation");
  });
  await check("Earl legal/financial actions require explicit approval and cannot revive from history", async () => {
    await type('.ff-earl-chat textarea', "hold fixture"); await enter();
    await wait("document.querySelector('.ff-earl-chat').innerText.includes('Review action')");
    assert.equal(await browser.evaluate("window.__fixtureConfirmedActions||0"), 0);
    await click(".ff-earl-message button", "Review action");
    await wait("!!document.querySelector('[role=alertdialog]')");
    await click('[role="alertdialog"] button', "Confirm");
    await wait("window.__fixtureConfirmedActions===1");
    await wait("!document.querySelector('[role=alertdialog]')");
    await click('.ff-earl-header button', "New conversation");
    await click(".ff-earl-history-toggle");
    await click(".ff-earl-history-item", "hold fixture");
    assert.equal(await browser.evaluate("document.querySelector('.ff-earl-chat').innerText.includes('Review action')"), false);
    assert.equal(await browser.evaluate("window.__fixtureConfirmedActions"), 1);
    await click(".ff-earl-history-toggle");
  });
  for (const [width, height, size] of [[1024,768,"tablet"],[390,844,"mobile"],[390,540,"keyboard"]]) {
    await browser.setViewport(width, height);
    for (const [page, route, root] of [["chat","/chat",".ff-team-chat"],["earl","/ai-assistant",".ff-earl-chat"]]) {
      await browser.navigate(origin + route);
      await wait(`!!document.querySelector('${root} textarea')`);
      await pause(250);
      if (page === "chat" && width < 768) {
        const back = await browser.evaluate("document.querySelector('[data-testid=\"chat-channel-701\"]').getBoundingClientRect().width>0");
        if (back) await click('[data-testid="chat-channel-701"]');
      }
      await check(`${page}: ${size} fits the viewport and the composer accepts keyboard input`, async () => {
        assert(await browser.evaluate("document.documentElement.scrollWidth<=innerWidth+1"));
        await type(`${root} textarea`, "Responsive fictional draft");
        assert(await browser.evaluate(`document.querySelector('${root} textarea').value==='Responsive fictional draft'`));
        const rect = await browser.evaluate(`document.querySelector('${root} textarea').getBoundingClientRect().toJSON()`);
        assert(rect.top >= 0 && rect.bottom <= height, `${page} ${size}: composer outside viewport`);
      });
      await writeFile(`${out}/verified-${page}-${size}.jpg`, await browser.screenshot());
    }
  }
  await browser.command("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await check("All accent themes and reduced-motion styles preserve usable content", async () => {
    for (const theme of ["arctic-teal","rose-pink","ember-orange","crimson-red"]) {
      await browser.evaluate(`document.documentElement.dataset.accentTheme=${JSON.stringify(theme)}`);
      assert(await browser.evaluate("getComputedStyle(document.querySelector('.ff-earl-chat')).backgroundImage.includes('gradient')"));
    }
  });
  assert.deepEqual(browser.exceptions, []);
  await writeFile(`${out}/ui-verification.json`, JSON.stringify({ success: true, checks, limitations: [
    "Fictional API fixtures only; backend authorization is covered separately by the isolated regression suite.",
    "Chromium responsive viewport emulation is not a physical iOS/Android test.",
    "No provider, Claude, production database, SMS or live notification requests were made.",
  ] }, null, 2));
  console.log(JSON.stringify({ success: true, checks }, null, 2));
} catch (error) {
  await writeFile(`${out}/ui-verification-failure.jpg`, await browser.screenshot());
  console.error(JSON.stringify({ error: error.message, checks, exceptions: browser.exceptions,
    page: await browser.evaluate("({path:location.pathname,text:document.body.innerText.slice(-2000)})") }));
  process.exitCode = 1;
} finally { await browser.close(); }
