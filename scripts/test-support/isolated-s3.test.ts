import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import https from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { startIsolatedS3 } from "./isolated-s3.mjs";

test("isolated S3 preserves exact bytes, MIME, private access, signed downloads and deletion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "private-s3-test-"));
  const fixture = await startIsolatedS3(dir);
  const ca = await readFile(fixture.env.NODE_EXTRA_CA_CERTS);
  const auth = `AWS4-HMAC-SHA256 Credential=${fixture.env.AWS_ACCESS_KEY_ID}/fixture`;
  const request = (url: string, method = "GET", headers = {}, body?: Buffer) =>
    new Promise<{ status: number; bytes: Buffer; headers: IncomingHttpHeaders }>((resolve, reject) => {
      const req = https.request(url, { method, headers, ca }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode!, bytes: Buffer.concat(chunks), headers: res.headers }));
        res.on("error", reject);
      });
      req.on("error", reject); req.end(body);
    });
  try {
    const url = `${fixture.endpoint}/isolated-documents/private/invoice.pdf`;
    assert.equal((await request(url)).status, 403);
    assert.equal((await request(url, "PUT", {}, Buffer.from("forbidden"))).status, 403);
    const bytes = Buffer.from("%PDF-1.4\nFictional private document\n");
    assert.equal((await request(url, "PUT", { Authorization: auth, "Content-Type": "application/pdf" }, bytes)).status, 200);
    assert.equal((await request(url)).status, 403, "Stored objects must never become publicly readable");
    assert.equal((await request(url, "PUT", { Authorization: auth, "x-amz-acl": "public-read" }, bytes)).status, 403);
    const client = new S3Client({
      region: fixture.env.AWS_REGION, endpoint: fixture.endpoint, forcePathStyle: true,
      credentials: { accessKeyId: fixture.env.AWS_ACCESS_KEY_ID, secretAccessKey: fixture.env.AWS_SECRET_ACCESS_KEY },
    });
    const signed = await getSignedUrl(client, new GetObjectCommand({ Bucket: "isolated-documents",
      Key: "private/invoice.pdf", ResponseContentDisposition: "attachment" }), { expiresIn: 60 });
    const result = await request(signed);
    assert.equal(result.status, 200);
    assert.deepEqual(result.bytes, bytes);
    assert.equal(result.headers["content-type"], "application/pdf");
    assert.equal(result.headers["content-disposition"], "attachment");
    assert.equal((await request(url, "DELETE", { Authorization: auth })).status, 204);
    assert.equal((await request(signed)).status, 404);
    client.destroy();
  } finally {
    await fixture.close();
    await rm(dir, { recursive: true, force: true });
  }
});
