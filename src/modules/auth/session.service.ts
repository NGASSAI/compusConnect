// =============================================================================
// src/modules/auth/session.service.ts
// Connexion, rafraîchissement de session (avec rotation), déconnexion.
// Jetons de rafraîchissement : opaques, stockés HASHÉS, regroupés par "famille".
// Un jeton déjà utilisé qui est rejoué révoque toute la famille (vol présumé).
// =============================================================================
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/AppError.js';
import { burnPasswordCheck, verifyPassword } from '../../utils/password.js';
import {
  generateRefreshToken,
  generateTokenFamilyId,
  hashRefreshToken,
  refreshTokenExpiry,
  signAccessToken,
} from '../../utils/tokens.js';
import type { UserRole } from '../../utils/tokens.js';
import type { LoginInput } from './auth.schemas.js';

// --- Types et constantes -------------------------------------------------------

/** Informations sur l'appareil, enregistrées avec chaque session. */
export interface SessionMeta {
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

/**
 * Délai de grâce après une rotation : deux requêtes de rafraîchissement
 * simultanées (deux onglets) ne doivent pas être prises pour un vol.
 */
const REUSE_GRACE_MS = 10_000;

/** Champs du profil renvoyés au client après connexion (jamais de secret). */
export const publicUserSelect = {
  id: true,
  institutionId: true,
  email: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  bio: true,
  level: true,
  isMentor: true,
  role: true,
  filiere: { select: { id: true, name: true, code: true } },
} as const;

// --- Erreurs communes ----------------------------------------------------------

const invalidCredentials = () =>
  AppError.unauthorized('E-mail ou mot de passe incorrect', 'INVALID_CREDENTIALS');

const invalidRefresh = () =>
  AppError.unauthorized('Session invalide, veuillez vous reconnecter', 'INVALID_REFRESH_TOKEN');

// --- Aides ---------------------------------------------------------------------

/**
 * Vérifie que le compte a le droit d'ouvrir une session.
 * Une suspension arrivée à échéance est levée automatiquement.
 */
async function assertCanSignIn(user: {
  id: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'BANNED';
  suspendedUntil: Date | null;
}): Promise<void> {
  switch (user.status) {
    case 'ACTIVE':
      return;

    case 'PENDING':
      throw AppError.forbidden('Veuillez confirmer votre adresse e-mail', 'EMAIL_NOT_VERIFIED');

    case 'BANNED':
      throw AppError.forbidden('Ce compte a été banni', 'ACCOUNT_BANNED');

    case 'SUSPENDED': {
      if (user.suspendedUntil !== null && user.suspendedUntil <= new Date()) {
        await prisma.user.update({
          where: { id: user.id },
          data: { status: 'ACTIVE', suspendedUntil: null },
        });
        return;
      }
      throw AppError.forbidden('Ce compte est temporairement suspendu', 'ACCOUNT_SUSPENDED');
    }
  }
}

/** Révoque tous les jetons encore valides d'une famille de session. */
async function revokeFamily(familyId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Révoque toutes les sessions d'un utilisateur (ex. après changement de mot de passe). */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

// --- Connexion -----------------------------------------------------------------

export async function login(input: LoginInput, meta: SessionMeta) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...publicUserSelect, passwordHash: true, status: true, suspendedUntil: true },
  });

  // E-mail inconnu : on fait quand même un calcul Argon2 pour que la réponse
  // prenne le même temps (sinon on pourrait deviner quels e-mails existent)
  if (!user) {
    await burnPasswordCheck(input.password);
    throw invalidCredentials();
  }

  if (!(await verifyPassword(user.passwordHash, input.password))) {
    throw invalidCredentials();
  }

  // Le statut du compte n'est révélé qu'APRÈS un mot de passe correct
  await assertCanSignIn(user);

  // Retire les champs sensibles avant de renvoyer le profil
  const { passwordHash, status, suspendedUntil, ...profile } = user;

  const accessToken = signAccessToken({
    userId: user.id,
    institutionId: user.institutionId,
    role: user.role as UserRole,
  });

  // Nouvelle famille de session pour chaque connexion
  const refreshToken = generateRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      familyId: generateTokenFamilyId(),
      expiresAt: refreshTokenExpiry(),
      userAgent: meta.userAgent?.slice(0, 255) ?? null,
      ipAddress: meta.ipAddress ?? null,
    },
  });

  await prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date() } });

  return { user: profile, accessToken, refreshToken };
}

// --- Rafraîchissement avec rotation ---------------------------------------------

export async function refreshSession(rawToken: string, meta: SessionMeta): Promise<AuthTokens> {
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: {
      id: true,
      familyId: true,
      expiresAt: true,
      revokedAt: true,
      user: {
        select: { id: true, institutionId: true, role: true, status: true, suspendedUntil: true },
      },
    },
  });

  if (!stored) throw invalidRefresh();

  const now = new Date();

  // Jeton déjà utilisé ou révoqué
  if (stored.revokedAt !== null) {
    if (now.getTime() - stored.revokedAt.getTime() <= REUSE_GRACE_MS) {
      // Requêtes simultanées : on refuse sans détruire la session
      throw AppError.unauthorized('Rafraîchissement déjà effectué', 'REFRESH_CONFLICT');
    }
    // Rejeu tardif : vol présumé, toute la famille de session est révoquée
    await revokeFamily(stored.familyId);
    throw invalidRefresh();
  }

  if (stored.expiresAt <= now) throw invalidRefresh();

  // Compte suspendu ou banni depuis la dernière fois : la session est terminée
  try {
    await assertCanSignIn(stored.user);
  } catch (error) {
    await revokeFamily(stored.familyId);
    throw error;
  }

  // Rotation atomique : révocation de l'ancien jeton ET création du nouveau.
  // Si une autre requête a déjà consommé l'ancien jeton, count vaut 0.
  const newRefreshToken = generateRefreshToken();
  const rotated = await prisma.$transaction(async (tx) => {
    const revoked = await tx.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (revoked.count === 0) return false;

    await tx.refreshToken.create({
      data: {
        userId: stored.user.id,
        tokenHash: hashRefreshToken(newRefreshToken),
        familyId: stored.familyId, // même famille : la chaîne de rotation reste traçable
        expiresAt: refreshTokenExpiry(),
        userAgent: meta.userAgent?.slice(0, 255) ?? null,
        ipAddress: meta.ipAddress ?? null,
      },
    });
    return true;
  });

  if (!rotated) {
    throw AppError.unauthorized('Rafraîchissement déjà effectué', 'REFRESH_CONFLICT');
  }

  // Le rôle est relu en base : une rétrogradation d'admin est prise en compte immédiatement
  const accessToken = signAccessToken({
    userId: stored.user.id,
    institutionId: stored.user.institutionId,
    role: stored.user.role as UserRole,
  });

  return { accessToken, refreshToken: newRefreshToken };
}

// --- Déconnexion -----------------------------------------------------------------

/**
 * Termine la session de l'appareil : révoque toute la famille du jeton fourni.
 * Idempotent : ne lève jamais d'erreur (jeton absent, inconnu ou déjà révoqué).
 */
export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: { familyId: true },
  });

  if (stored) await revokeFamily(stored.familyId);
}