// =============================================================================
// prisma/seed.ts
// Initialisation de la base : établissement ECES + premier administrateur.
// Lancé avec : npm run prisma:seed (ou automatiquement après un migrate reset).
// - Idempotent : peut être relancé sans créer de doublons
// - N'écrase JAMAIS un compte existant (pas de réinitialisation silencieuse)
// - Les identifiants de l'admin viennent de .env, jamais du code
// - Aucune filière métier n'est créée : l'administrateur les ajoute via l'interface
// =============================================================================
import { z } from 'zod';
import { prisma } from '../src/lib/prisma.js';
import { hashPassword, passwordSchema } from '../src/utils/password.js';

// --- Variables du seed (validées ici, pas dans env.ts : l'API n'en a pas besoin) ---

const seedEnvSchema = z.object({
  SEED_INSTITUTION_CODE: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .transform((value) => value.toUpperCase()),
  SEED_INSTITUTION_NAME: z.string().trim().min(2).max(100),
  // Même normalisation que l'API : minuscules, espaces retirés
  SEED_ADMIN_EMAIL: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  // Même règle de robustesse que pour les étudiants
  SEED_ADMIN_PASSWORD: passwordSchema,
  SEED_ADMIN_FIRST_NAME: z.string().trim().min(1).max(50),
  SEED_ADMIN_LAST_NAME: z.string().trim().min(1).max(50),
});

async function main(): Promise<void> {
  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('❌ Variables du seed invalides (voir .env) :');
    // Uniquement les messages d'erreur par variable, jamais les valeurs saisies
    console.error(z.flattenError(parsed.error).fieldErrors);
    process.exit(1);
  }
  const seed = parsed.data;

  // 1. Établissement (update vide : un établissement existant n'est pas modifié)
  const institution = await prisma.institution.upsert({
    where: { code: seed.SEED_INSTITUTION_CODE },
    update: {},
    create: { code: seed.SEED_INSTITUTION_CODE, name: seed.SEED_INSTITUTION_NAME },
    select: { id: true, code: true },
  });
  console.log(`✔ Établissement : ${institution.code}`);

  // 2. Filière technique réservée à l'administrateur (un utilisateur doit avoir une
  //    filière). Désactivée : l'inscription refuse les filières inactives.
  const adminFiliere = await prisma.filiere.upsert({
    where: { institutionId_code: { institutionId: institution.id, code: 'ADMIN' } },
    update: {},
    create: {
      institutionId: institution.id,
      code: 'ADMIN',
      name: 'Administration',
      isActive: false,
    },
    select: { id: true },
  });
  console.log('✔ Filière technique « Administration » (désactivée)');

  // 3. Compte administrateur
  const existing = await prisma.user.findUnique({
    where: { email: seed.SEED_ADMIN_EMAIL },
    select: { role: true },
  });

  if (existing) {
    if (existing.role !== 'ADMIN') {
      throw new Error(
        'Un compte non administrateur utilise déjà SEED_ADMIN_EMAIL. ' +
          'Choisissez une autre adresse : le seed ne modifie jamais un compte existant.',
      );
    }
    console.log('✔ Administrateur déjà présent : aucun changement');
    return;
  }

  await prisma.user.create({
    data: {
      institutionId: institution.id,
      email: seed.SEED_ADMIN_EMAIL,
      passwordHash: await hashPassword(seed.SEED_ADMIN_PASSWORD),
      firstName: seed.SEED_ADMIN_FIRST_NAME,
      lastName: seed.SEED_ADMIN_LAST_NAME,
      filiereId: adminFiliere.id,
      level: 'M2', // champ obligatoire : valeur sans signification pour un administrateur
      role: 'ADMIN',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
  });
  console.log('✔ Administrateur créé (mot de passe non affiché)');
}

main()
  .catch((error: unknown) => {
    console.error('❌ Échec du seed :', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });