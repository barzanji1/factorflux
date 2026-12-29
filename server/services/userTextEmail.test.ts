import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepareBrandedEmail } from "../emailTemplate.js";
import { clientMessageEmailHtml, supportEmailHtml, userTextHtml } from "./userTextEmail";

// Assert on the HTML as delivered, after the branded shell has rewritten it.
const delivered = (html: string) => prepareBrandedEmail({ to: "a@example.com", subject: "s", html }).html!;
const support = (value: string) => delivered(supportEmailHtml({ name: value, email: value, subject: value, message: value }));
const client = (value: string) => delivered(clientMessageEmailHtml({ clientName: value, typeLabel: "Follow Up", body: value }));

/** What a mail reader shows for one fragment of escaped text. */
const read = (html: string) => html.replace(/<br>/g, "\n")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&#44;/g, ",").replace(/&amp;/g, "&");
const typedBlock = (html: string) => read(html.match(/<span style="white-space: pre-wrap;">([\s\S]*?)<\/span>/)![1]);

const hostile = [
  "<b>bold</b><img src=x onerror=alert(1)>",
  "<script>alert('x')</script>",
  "</span></p></div><h1>Injected</h1><!--",
  `"><a href="javascript:alert(1)">click</a>`,
  `' onmouseover='alert(1)`,
  `<table data-tpf-actions="broker-receipt"><tr><td>x</td></tr></table>`,
  `<div data-tpf-email="1"></div>`,
];

test("markup, scripts and quotes arrive as text in both support and client email", () => {
  for (const build of [support, client]) {
    const baseline = build("plain").match(/<[^>]*>/g)!;
    for (const value of hostile) {
      const html = build(value);
      // Typed text adds no element or attribute anywhere in the message.
      assert.deepEqual(html.match(/<[^>]*>/g), baseline, value);
      assert.equal(typedBlock(html), value);
    }
  }
});

test("links, special characters and line breaks are preserved as plain text", () => {
  const values = [
    "See https://example.com/a?x=1&y=\"2\"#top and www.example.com",
    "<https://example.com> & &lt;already escaped&gt; $& $1 100% “curly” — é 🚚",
    "first\n\n  indented   spacing\nlast",
    "Hello  BOB SMITH,",
    "Please email Support@Truckingprosfinancial.com today.",
    "This is an automated message, or so it says.",
  ];
  for (const build of [support, client]) for (const value of values) {
    const html = build(value);
    assert.equal(typedBlock(html), value);
    assert.doesNotMatch(html, /<a href="(?:https:\/\/example|www)/);
  }
  assert.equal(userTextHtml("a\r\nb\rc"), "a<br>b<br>c");
});

test("support fields and the carrier name are escaped individually", () => {
  const html = delivered(supportEmailHtml({ name: "<i>N</i>", email: "<i>E</i>", subject: "<i>S</i>", message: "m" }));
  for (const [label, letter] of [["Name", "N"], ["Email", "E"], ["Subject", "S"]]) {
    assert.ok(html.includes(`<strong>${label}:</strong> &lt;i&gt;${letter}&lt;/i&gt;</p>`), label);
  }
  const greeting = delivered(clientMessageEmailHtml({ clientName: "SMITH & SONS <LLC>", typeLabel: "Follow Up", body: "m" }));
  assert.match(greeting, /Dear Smith &amp; Sons &lt;LLC&gt;,/);
});

test("support and client message routes build their HTML from the escaping builders", () => {
  const routes = readFileSync("server/routes.ts", "utf8");
  assert.equal(routes.match(/supportEmailHtml\(\{ name, email, subject, message \}\)/g)?.length, 2);
  assert.match(routes, /const html = clientMessageEmailHtml\(\{/);
  assert.doesNotMatch(routes, /New FactorFlux Help Message<\/h2>|Dear \$\{client\.name\}/);
});
