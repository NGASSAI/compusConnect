// =============================================================================
// src/config/env.ts
// Validation stricte des variables d'environnement au démarrage ("fail fast").
// Si une variable est manquante ou invalide, le serveur refuse de démarrer
// plutôt que de planter plus tard avec une erreur obscure.
// =============================================================================
import 'dotenv/config';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),

    // URL du frontend : utilisée pour la configuration CORS stricte
    FRONTEND_URL: z.url(),

    // Connexion poolée Neon : utilisée par l'application au runtime
    DATABASE_URL: z.string().min(1, 'DATABASE_URL est requise'),

    // --- Authentification (JWT) ---
    // Secrets : 32 caractères minimum. Deux secrets distincts : un jeton d'accès
    // ne doit jamais pouvoir être accepté à la place d'un jeton de rafraîchissement.
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET : 32 caractères minimum'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET : 32 caractères minimum'),
    // Durée de vie du jeton d'accès (court : limite l'impact d'un vol)
    JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().positive().default(15),
    // Durée de vie du jeton de rafraîchissement (session persistante)
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),

    // --- Codes OTP (vérification e-mail, mot de passe oublié) ---
    OTP_TTL_MINUTES: z.coerce.number().int().positive().default(15),

    // --- Cookies d'authentification ---
    // strict : frontend et API sur le même site (cas par défaut, et en local)
    // none   : frontend et API sur des domaines différents (impose HTTPS)
    COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),

    // --- E-mails ---
    // console : le contenu des e-mails (donc les codes OTP) s'affiche dans le
    //           terminal. Réservé au développement, interdit en production.
    // smtp    : envoi réel via un serveur SMTP (ex. Brevo).
    MAIL_DRIVER: z.enum(['console', 'smtp']).default('console'),
    MAIL_FROM: z.string().min(1).default('CampusConnect ECES <no-reply@localhost>'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),

    // --- Stockage des images (Cloudinary) : photos de profil, pièces jointes ---
    // Les trois variables vont ensemble. Facultatives en développement (l'envoi
    // de fichiers est alors indisponible), obligatoires en production.
    CLOUDINARY_CLOUD_NAME: z.string().optional(),
    CLOUDINARY_API_KEY: z.string().optional(),
    CLOUDINARY_API_SECRET: z.string().optional(),
  })
  .superRefine((e, ctx) => {
    // Les deux secrets JWT doivent être différents
    if (e.JWT_ACCESS_SECRET === e.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_ACCESS_SECRET et JWT_REFRESH_SECRET doivent être différents',
      });
    }

    // Garde-fou : jamais de codes OTP affichés dans les logs d'un vrai serveur
    if (e.NODE_ENV === 'production' && e.MAIL_DRIVER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_DRIVER'],
        message: 'MAIL_DRIVER=console est interdit en production : utilisez smtp',
      });
    }

    // Le mode smtp exige ses identifiants
    if (e.MAIL_DRIVER === 'smtp') {
      for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'] as const) {
        if (!e[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} est requise quand MAIL_DRIVER=smtp`,
          });
        }
      }
    }

    // Cloudinary : les trois variables ensemble, et obligatoires en production
    const cloudinaryKeys = [
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ] as const;
    const providedCount = cloudinaryKeys.filter((key) => e[key]).length;
    const mustBeComplete = providedCount > 0 || e.NODE_ENV === 'production';

    if (mustBeComplete && providedCount < cloudinaryKeys.length) {
      for (const key of cloudinaryKeys) {
        if (!e[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} est requise (les trois variables Cloudinary vont ensemble)`,
          });
        }
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // On affiche uniquement les noms des variables en erreur, jamais leurs valeurs
  console.error('❌ Variables d\'environnement invalides :');
  console.error(z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';

/** Vrai si Cloudinary est configuré (sinon, les routes d'envoi de fichiers sont indisponibles). */
export const isCloudinaryConfigured = Boolean(
  env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET,
);