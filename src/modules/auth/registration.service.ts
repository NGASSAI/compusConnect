// =============================================================================
// src/modules/auth/registration.service.ts
// Inscription, vérification d'e-mail et renvoi du code.
// Principe anti-énumération : register et resendVerificationOtp répondent de
// façon IDENTIQUE que l'adresse existe ou non (rien n'est révélé au client).
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { sendVerificationEmail } from '../../lib/mailer.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword } from '../../utils/password.js';
import { consumeOtp, issueOtp } from './otp.service.js';
import type { EmailOnlyInput, RegisterInput, VerifyEmailInput } from './auth.schemas.js';

// --- Aides -------------------------------------------------------------------

/**
 * Lance l'envoi d'un e-mail sans l'attendre : le temps de réponse de l'API
 * ne dépend ainsi pas de l'envoi, ce qui évite de révéler si une adresse existe.
 * Le mailer journalise lui-même ses échecs ; l'étudiant peut redemander un code.
 */
function sendInBackground(task: Promise<void>): void {
  task.catch((error: unknown) => {
    logger.debug({ err: error }, 'Envoi d\'e-mail en arrière-plan échoué');
  });
}

/** Violation de contrainte d'unicité Prisma (code P2002). */
function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'PrismaClientKnownRequestError' &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

// --- Inscription -------------------------------------------------------------

/**
 * Crée un compte en attente de vérification et envoie le code par e-mail.
 * Ne retourne rien : le contrôleur répond toujours le même message.
 */
export async function register(input: RegisterInput): Promise<void> {
  // 1. La filière détermine l'établissement : le client ne le choisit jamais
  const filiere = await prisma.filiere.findUnique({
    where: { id: input.filiereId },
    select: {
      id: true,
      institutionId: true,
      isActive: true,
      institution: { select: { isActive: true } },
    },
  });
  if (!filiere || !filiere.isActive || !filiere.institution.isActive) {
    throw AppError.badRequest('Filière invalide', 'INVALID_FILIERE');
  }

  // 2. Hachage AVANT de savoir si l'e-mail existe : même durée dans les deux cas
  const passwordHash = await hashPassword(input.password);

  // 3. E-mail déjà utilisé ?
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, firstName: true, status: true },
  });

  if (existing) {
    // Compte jamais confirmé : on renvoie un nouveau code (sans toucher au compte).
    // Compte actif, suspendu ou banni : silence total.
    if (existing.status === 'PENDING') {
      const code = await issueOtp(existing.id, 'EMAIL_VERIFICATION');
      if (code) {
        sendInBackground(
          sendVerificationEmail({ to: input.email, firstName: existing.firstName, code }),
        );
      }
    }
    return;
  }

  // 4. Création du compte. Rôle et statut ne viennent JAMAIS du client.
  let user: { id: string };
  try {
    user = await prisma.user.create({
      data: {
        institutionId: filiere.institutionId,
        email: input.email,
        passwordHash,
        firstName: input.firstName,
        lastName: input.lastName,
        filiereId: filiere.id,
        level: input.level,
        role: 'STUDENT',
        status: 'PENDING',
      },
      select: { id: true },
    });
  } catch (error) {
    // Inscription simultanée avec la même adresse : l'autre requête a gagné
    if (isUniqueViolation(error)) return;
    throw error;
  }

  // 5. Code de confirmation par e-mail
  const code = await issueOtp(user.id, 'EMAIL_VERIFICATION');
  if (code) {
    sendInBackground(sendVerificationEmail({ to: input.email, firstName: input.firstName, code }));
  }
}

// --- Vérification de l'e-mail ------------------------------------------------

/**
 * Active le compte si le code est correct. Toute situation d'échec (e-mail
 * inconnu, compte déjà actif, code faux ou expiré) donne la même erreur.
 */
export async function verifyEmail(input: VerifyEmailInput): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, status: true },
  });

  if (!user || user.status !== 'PENDING') {
    throw AppError.badRequest('Code invalide ou expiré', 'INVALID_OTP');
  }

  // Vérifie et consomme le code (5 essais maximum, usage unique)
  await consumeOtp(user.id, 'EMAIL_VERIFICATION', input.code);

  await prisma.user.update({
    where: { id: user.id },
    data: { status: 'ACTIVE', emailVerifiedAt: new Date() },
  });
}

// --- Renvoi du code ----------------------------------------------------------

/** Renvoie un code aux comptes en attente. Réponse identique dans tous les cas. */
export async function resendVerificationOtp(input: EmailOnlyInput): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, firstName: true, status: true },
  });

  if (!user || user.status !== 'PENDING') return;

  const code = await issueOtp(user.id, 'EMAIL_VERIFICATION');
  if (code) {
    sendInBackground(sendVerificationEmail({ to: input.email, firstName: user.firstName, code }));
  }
}