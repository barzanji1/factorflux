import { defineConfig } from "drizzle-kit";
import { databaseConfig } from "./server/databaseConfig";

const { connectionString } = databaseConfig();

export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: connectionString,
  },
});
