const DATABASE_KEYS = ["DATABASE_URL", "NEON_DATABASE_URL"] as const;

/**
 * Production has an explicit Railway override because Replit supplies DATABASE_URL.
 * A shared production secret must not silently redirect Preview into production.
 * A configured connection must fail on errors, never fall back to another dataset.
 */
export function databaseConfig(env: NodeJS.ProcessEnv = process.env) {
  const keys = env.NODE_ENV === "production"
    ? ["RAILWAY_DATABASE_URL", ...DATABASE_KEYS] as const
    : DATABASE_KEYS;
  for (const source of keys) {
    const connectionString = env[source]?.trim();
    if (!connectionString) continue;
    let url: URL;
    try {
      url = new URL(connectionString);
      if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) throw new Error();
    } catch {
      // Do not let URL/driver exceptions include credential-bearing input.
      throw new Error(`${source} must be a valid PostgreSQL connection URL (postgres:// or postgresql://).`);
    }
    const endpoint = source === "RAILWAY_DATABASE_URL" ? env.RAILWAY_DATABASE_PUBLIC_ENDPOINT?.trim() : undefined;
    if (endpoint) {
      const match = /^([a-zA-Z0-9.-]+):([0-9]{1,5})$/.exec(endpoint);
      if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) {
        throw new Error("RAILWAY_DATABASE_PUBLIC_ENDPOINT must be a public hostname:port.");
      }
      // A confirmed TCP proxy can expose the same database outside Railway.
      // Keep the supplied credentials, database name and TLS parameters intact.
      url.hostname = match[1];
      url.port = String(Number(match[2]));
      return { source, connectionString: url.toString() };
    }
    return { source, connectionString };
  }
  throw new Error("Set RAILWAY_DATABASE_URL, DATABASE_URL, or NEON_DATABASE_URL.");
}
