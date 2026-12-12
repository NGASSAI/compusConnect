// =============================================================================
// src/lib/prisma.ts
// Client Prisma unique (singleton) pour toute l'application.
// Prisma 7 se connecte via un "driver adapter" : ici l'adaptateur PostgreSQL (pg).
// =============================================================================
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { env, isProd } from '../config/env.js';

// Adaptateur : gère le pool de connexions vers Neon (URL poolée DATABASE_URL)
const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

/**
 * En développement, tsx recharge les modules à chaud : sans ce garde-fou,
 * chaque rechargement créerait un nouveau client et épuiserait les connexions.
 * On conserve donc l'instance sur globalThis.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter,
    // En production on ne journalise que les erreurs (pas de requêtes, pas de données)
    log: isProd ? ['error'] : ['warn', 'error'],
  });

if (!isProd) globalForPrisma.prisma = prisma;