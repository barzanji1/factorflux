import https from "node:https";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// A private, disposable S3 protocol fixture. Uses the real SDK and presigner,
// local TLS trust, and synthetic credentials; never contacts an AWS account.
export async function startIsolatedS3(directory) {
  const key = join(directory, "s3-test.key"), cert = join(directory, "s3-test.crt");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost"], { stdio: "ignore" });
  const objects = new Map();
  const identity = "isolated-s3-fixture";
  const server = https.createServer({
    key: await readFile(key), cert: await readFile(cert),
  }, async (req, res) => {
    try {
      const url = new URL(req.url, "https://127.0.0.1");
      const credential = url.searchParams.get("X-Amz-Credential");
      const signed = credential?.startsWith(`${identity}/`) && url.searchParams.has("X-Amz-Signature");
      const authorized = req.headers.authorization?.startsWith(`AWS4-HMAC-SHA256 Credential=${identity}/`);
      if ((!signed && !authorized) || req.headers["x-amz-acl"]?.startsWith("public")) {
        res.writeHead(403, { "Content-Type": "application/xml" });
        return res.end("<Error><Code>AccessDenied</Code></Error>");
      }
      const objectKey = decodeURIComponent(url.pathname);
      if (req.method === "PUT") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        objects.set(objectKey, { bytes: Buffer.concat(chunks), type: req.headers["content-type"] });
        res.writeHead(200, { ETag: '"isolated-fixture"' }); return res.end();
      }
      if (req.method === "DELETE") {
        objects.delete(objectKey); res.writeHead(204); return res.end();
      }
      const object = objects.get(objectKey);
      if (!object) {
        res.writeHead(404, { "Content-Type": "application/xml" });
        return res.end("<Error><Code>NoSuchKey</Code></Error>");
      }
      if (req.method === "GET" || req.method === "HEAD") {
        res.writeHead(200, { "Content-Type": object.type || "application/octet-stream",
          "Content-Length": object.bytes.length,
          ...(url.searchParams.has("response-content-disposition") ?
            { "Content-Disposition": url.searchParams.get("response-content-disposition") } : {}) });
        return res.end(req.method === "HEAD" ? undefined : object.bytes);
      }
      res.writeHead(405); res.end();
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const endpoint = `https://127.0.0.1:${server.address().port}`;
  return {
    endpoint,
    env: { AWS_ACCESS_KEY_ID: identity, AWS_SECRET_ACCESS_KEY: "isolated-fixture-not-a-credential",
      AWS_S3_BUCKET: "isolated-documents", AWS_REGION: "us-east-2",
      AWS_ENDPOINT_URL: endpoint, AWS_ENDPOINT_URL_S3: endpoint,
      AWS_EC2_METADATA_DISABLED: "true", NODE_EXTRA_CA_CERTS: cert },
    async close() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      objects.clear();
    },
  };
}
