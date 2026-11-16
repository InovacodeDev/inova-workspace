import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/schema.ts',
  out: '../../apps/workspace/drizzle/migrations',
  dialect: 'sqlite',
});
