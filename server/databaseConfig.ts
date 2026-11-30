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
    try {
      const url = new URL(connectionString);
      if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) throw new Error();
    } catch {
      // Do not let URL/driver exceptions include credential-bearing input.
      throw new Error(`${source} must be a valid PostgreSQL connection URL (postgres:// or postgresql://).`);
    }
    return { source, connectionString };
  }
  throw new Error("Set RAILWAY_DATABASE_URL, DATABASE_URL, or NEON_DATABASE_URL.");
}
