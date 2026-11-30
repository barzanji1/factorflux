import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from "@shared/schema";
import { databaseConfig } from "./databaseConfig";

const { Pool } = pg;
const { connectionString } = databaseConfig();

export const pool = new Pool({ connectionString });
export const db = drizzle({ client: pool, schema });