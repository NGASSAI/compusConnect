// =============================================================================
// Configuration de la CLI Prisma (Prisma 7)
// Utilisée par : prisma migrate / generate / studio / db seed
// =============================================================================
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const { env } = (globalThis as typeof globalThis & {
  process: { env: Record<string, string | undefined> };
}).process;

export default defineConfig({
  schema: 'prisma/schema.prisma',

  migrations: {
    path: 'prisma/migrations',
    // Commande exécutée par "prisma db seed" et après "prisma migrate reset"
    seed: 'tsx prisma/seed.ts',
  },

  datasource: {
    // La CLI (migrations) doit passer par la connexion DIRECTE à Neon :
    // le pooler (pgbouncer) ne supporte pas bien les migrations.
    // Repli sur DATABASE_URL tant que DIRECT_URL n'est pas définie.
    url: env['DIRECT_URL'] ?? env['DATABASE_URL'],
  },
});