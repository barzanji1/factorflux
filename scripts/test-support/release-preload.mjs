// Release rehearsal only: capture outgoing email and block every other remote call.
import { appendFileSync } from "node:fs";
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.hostname === "api.resend.com") {
    appendFileSync(process.env.REHEARSAL_MAIL_LOG, `${init.body}\n`);
    return new Response(JSON.stringify({ id: `rehearsal-${Date.now()}-${Math.random()}` }), { status: 200 });
  }
  if (["127.0.0.1", "localhost"].includes(url.hostname)) return real(input, init);
  throw new Error("Remote calls are blocked in the release rehearsal.");
};
