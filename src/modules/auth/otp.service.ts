// =============================================================================
// src/modules/auth/otp.service.ts
// Émission et consommation des codes OTP (vérification d'e-mail, reset du mot
// de passe). Sécurité :
//  - seul le hash HMAC du code est stocké en base
//  - 5 essais maximum par code (compteur incrémenté AVANT la comparaison)
//  - usage unique : le code est marqué "utilisé" de façon atomique
//  - un seul code valide à la fois : l'émission invalide les précédents
//  - délai minimal entre deux émissions (anti-spam d'e-mails)
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { generateOtp, hashOtp, otpExpiry, safeEqualHex } from '../../utils/tokens.js';

export type OtpPurposeName = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

/** Nombre maximal de saisies par code avant blocage. */
const OTP_MAX_ATTEMPTS = 5;

/** Délai minimal entre deux émissions de code pour un même utilisateur et usage. */
const OTP_COOLDOWN_MS = 60 * 1000;

/**
 * Génère et enregistre un nouveau code, puis le retourne EN CLAIR (pour l'e-mail).
 * Retourne null si un code a été émis il y a moins de 60 secondes : l'appelant
 * ignore alors silencieusement la demande (réponse identique côté client).
 */
export async function issueOtp(userId: string, purpose: OtpPurposeName): Promise<string | null> {
  const now = new Date();

  const recent = await prisma.otpCode.findFirst({
    where: { userId, purpose, createdAt: { gt: new Date(now.getTime() - OTP_COOLDOWN_MS) } },
    select: { id: true },
  });
  if (recent) return null;

  const code = generateOtp();

  // Transaction : on invalide les anciens codes ET on crée le nouveau, ou rien
  await prisma.$transaction([
    prisma.otpCode.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.otpCode.create({
      data: { userId, purpose, codeHash: hashOtp(userId, code), expiresAt: otpExpiry() },
    }),
  ]);

  return code;
}

/**
 * Vérifie un code saisi et le consomme. Lève AppError 400 INVALID_OTP dans tous
 * les cas d'échec, avec un message volontairement identique.
 */
export async function consumeOtp(userId: string, purpose: OtpPurposeName, code: string): Promise<void> {
  const invalid = () => AppError.badRequest('Code invalide ou expiré', 'INVALID_OTP');
  const now = new Date();

  // Dernier code émis, non utilisé et non expiré
  const otp = await prisma.otpCode.findFirst({
    where: { userId, purpose, usedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, codeHash: true },
  });
  if (!otp) throw invalid();

  // Chaque essai est compté AVANT la comparaison. Le filtre "attempts < max" est
  // évalué par la base elle-même : des requêtes simultanées ne peuvent pas
  // dépasser la limite.
  const counted = await prisma.otpCode.updateMany({
    where: { id: otp.id, usedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count === 0) throw invalid();

  if (!safeEqualHex(otp.codeHash, hashOtp(userId, code))) throw invalid();

  // Usage unique : si une autre requête l'a déjà consommé entre-temps, count vaut 0
  const used = await prisma.otpCode.updateMany({
    where: { id: otp.id, usedAt: null },
    data: { usedAt: now },
  });
  if (used.count === 0) throw invalid();
}