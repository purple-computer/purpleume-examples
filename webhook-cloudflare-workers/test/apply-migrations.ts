// Creates the tables of migrations/ in the test database before each test file.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

await applyD1Migrations((env as any).DB, (env as any).MIGRATIONS);
