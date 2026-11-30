import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseConfig } from "./databaseConfig";

test("explicit Railway connection takes precedence over ambient managed and legacy connections", () => {
  assert.deepEqual(databaseConfig({
    NODE_ENV: "production",
    RAILWAY_DATABASE_URL: "postgresql://railway.example.test/app",
    DATABASE_URL: "postgresql://managed.example.test/app",
    NEON_DATABASE_URL: "postgresql://legacy.example.test/app",
  }), {
    source: "RAILWAY_DATABASE_URL",
    connectionString: "postgresql://railway.example.test/app",
  });
});

test("a shared Railway production secret does not redirect the development preview", () => {
  assert.equal(databaseConfig({
    NODE_ENV: "development",
    RAILWAY_DATABASE_URL: "postgresql://railway.example.test/production",
    DATABASE_URL: "postgresql://managed.example.test/development",
  }).source, "DATABASE_URL");
});

test("a confirmed public proxy changes only the Railway host/port, not credentials or database", () => {
  const config = databaseConfig({
    NODE_ENV: "production",
    RAILWAY_DATABASE_URL: "postgresql://fixture:fixture-password@postgres.railway.internal:5432/app?sslmode=require",
    RAILWAY_DATABASE_PUBLIC_ENDPOINT: "public.proxy.example.test:32037",
  });
  const url = new URL(config.connectionString);
  assert.equal(url.host, "public.proxy.example.test:32037");
  assert.equal(url.username, "fixture");
  assert.equal(url.password, "fixture-password");
  assert.equal(url.pathname, "/app");
  assert.equal(url.searchParams.get("sslmode"), "require");
  assert.throws(() => databaseConfig({
    NODE_ENV: "production",
    RAILWAY_DATABASE_URL: "postgresql://fixture.example.test/app",
    RAILWAY_DATABASE_PUBLIC_ENDPOINT: "https://not-an-endpoint.example.test",
  }), /PUBLIC_ENDPOINT must be a public hostname:port/);
});

test("the public endpoint override does not alter the normal Railway-hosted DATABASE_URL", () => {
  const url = "postgresql://postgres.railway.internal/app";
  assert.equal(databaseConfig({
    NODE_ENV: "production", DATABASE_URL: url,
    RAILWAY_DATABASE_PUBLIC_ENDPOINT: "public.proxy.example.test:32037",
  }).connectionString, url);
});

test("Railway-hosted services can use their regular DATABASE_URL without a Neon variable", () => {
  assert.equal(databaseConfig({ DATABASE_URL: "postgresql://postgres.railway.internal/app" }).source, "DATABASE_URL");
});

test("legacy configuration still works only when no explicit or default connection is configured", () => {
  assert.equal(databaseConfig({ NODE_ENV: "production", RAILWAY_DATABASE_URL: " ", DATABASE_URL: "", NEON_DATABASE_URL: " postgresql://legacy.example.test/app " }).connectionString, "postgresql://legacy.example.test/app");
});

test("invalid Railway secrets fail without revealing their contents or falling back to managed data", () => {
  for (const invalidValue of ["not-a-postgres-url", "https://railway.example.test/dashboard"]) {
    assert.throws(() => databaseConfig({
      NODE_ENV: "production",
      RAILWAY_DATABASE_URL: invalidValue,
      DATABASE_URL: "postgresql://managed.example.test/app",
    }), error => error instanceof Error
      && error.message.includes("RAILWAY_DATABASE_URL must be a valid PostgreSQL")
      && !error.message.includes(invalidValue));
  }
});

test("missing configuration fails without credentials or automatic database substitution", () => {
  assert.throws(() => databaseConfig({}), /Set RAILWAY_DATABASE_URL/);
});
