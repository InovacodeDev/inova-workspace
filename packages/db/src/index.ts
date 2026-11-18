import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema.ts';

export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type AppDb = ReturnType<typeof createDb>;
export type InovaMailDb = AppDb;
export * from './schema.ts';
export * from './audit.ts';
export * from './features.ts';
export * from './connectors.ts';
export * from './github.ts';
