import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groupedChatMessage, conversationPreview } from "./arctic-communications";
import { archiveEarlMessages, earlResponseBlocks } from "./earl-response-blocks";

const message = { senderId: "one", channelId: 1, createdAt: "2026-12-06T15:00:00Z" };

test("chat grouping requires the same sender, channel, day and ordered five-minute window", () => {
  assert.equal(groupedChatMessage(undefined, message), false);
  assert.equal(groupedChatMessage(message, { ...message, createdAt: "2026-12-06T15:05:00Z" }), true);
  for (const next of [
    { ...message, senderId: "two" }, { ...message, channelId: 2 },
    { ...message, createdAt: "2026-12-06T15:05:01Z" },
    { ...message, createdAt: "2026-12-06T14:59:59Z" }, { ...message, createdAt: "invalid" },
  ]) assert.equal(groupedChatMessage(message, next), false);
});

test("conversation previews stay compact and never expose encoded GIF payloads", () => {
  assert.equal(conversationPreview("  Invoice\n    ready  "), "Invoice ready");
  assert.equal(conversationPreview("https://media.giphy.com/media/fictional/giphy.gif"), "GIF");
  assert.equal(conversationPreview("a".repeat(200)).length, 110);
});

test("Earl financial tables preserve amounts as text, surrounding prose and column boundaries", () => {
  assert.deepEqual(earlResponseBlocks("Verified amounts\n\n| Record | Balance |\n| --- | ---: |\n| INV-1 | $1,200.00 |\n| INV-2 | $0.00 |\n\nCheck the records."), [
    { type: "text", content: "Verified amounts\n" },
    { type: "table", headers: ["Record", "Balance"], rows: [["INV-1", "$1,200.00"], ["INV-2", "$0.00"]] },
    { type: "text", content: "\nCheck the records." },
  ]);
});

test("Earl preserves malformed tables and untrusted markup as non-executable text", () => {
  const text = "<img src=x onerror=alert(1)>\n| One | Two |\n| not a divider |\nA | B";
  assert.deepEqual(earlResponseBlocks(text), [{ type: "text", content: text }]);
  assert.deepEqual(earlResponseBlocks("No records found."), [{ type: "text", content: "No records found." }]);
});

test("archiving Earl conversations strips every approval token without mutating live state", () => {
  const messages = [{ content: "Review", confirmation: { id: "must-not-be-restored" } }, { content: "Done", confirmation: null }];
  const archived = archiveEarlMessages(messages);
  assert(archived.every(message => message.confirmation === null));
  assert.equal(messages[0].confirmation?.id, "must-not-be-restored");
  assert.equal(archived[0].content, "Review");
});

test("new Arctic styles are scoped, token-based and introduce no blur or continuous animation", () => {
  for (const page of ["chat", "earl"]) {
    const css = readFileSync(new URL(`../pages/${page}-arctic.css`, import.meta.url), "utf8");
    assert.match(css, /var\(--ff-user-accent/);
    assert.doesNotMatch(css, /(?:backdrop-filter|(?:^|[;\s])filter|animation)\s*:|@keyframes/);
    assert.doesNotMatch(css, /(?:^|\})\s*(?:html|body|:root)\s*[{,]/);
  }
});
