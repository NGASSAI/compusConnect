// =============================================================================
// src/utils/tokens.ts
// Primitives de sécurité pour l'authentification :
//  - JWT d'accès (courte durée, signé HS256)
//  - jetons de rafraîchissement opaques (aléatoires, stockés HASHÉS en base)
//  - codes OTP à 6 chiffres (générés de façon cryptographiquement sûre)
//  - hash HMAC-SHA256 avec un secret serveur ("pepper") pour refresh et OTP
// =============================================================================
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError } from './AppError.js';

// --- Types -------------------------------------------------------------------

export type UserRole = 'STUDENT' | 'ADMIN';

/** Informations portées par le jeton d'accès (et donc disponibles dans req.user). */
export interface AccessTokenPayload {
  userId: string;
  institutionId: string; // sert à l'isolation multi-tenant : jamais lu depuis le body
  role: UserRole;
}

// Revendications attendues dans le JWT (sub = identifiant utilisateur)
const accessClaimsSchema = z.object({
  sub: z.string().min(1),
  inst: z.string().min(1),
  role: z.enum(['STUDENT', 'ADMIN']),
});

const ISSUER = 'campusconnect-api';
const AUDIENCE = 'campusconnect-access';

// --- Jeton d'accès (JWT) -----------------------------------------------------

/** Signe un jeton d'accès de courte durée. */
export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign({ inst: payload.institutionId, role: payload.role }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: payload.userId,
    issuer: ISSUER,
    audience: AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL_MINUTES * 60, // en secondes
  });
}

/**
 * Vérifie un jeton d'accès et retourne son contenu.
 * - algorithme imposé (HS256) : empêche l'attaque "alg: none"
 * - émetteur et audience contrôlés
 * Lève AppError 401 : TOKEN_EXPIRED (à rafraîchir) ou INVALID_TOKEN.
 */
export function verifyAccessToken(token: string): AccessTokenPayload {
  let decoded: unknown;

  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw AppError.unauthorized('Session expirée', 'TOKEN_EXPIRED');
    }
    throw AppError.unauthorized('Jeton invalide', 'INVALID_TOKEN');
  }

  // Le contenu doit avoir exactement la forme attendue
  const claims = accessClaimsSchema.safeParse(decoded);
  if (!claims.success) {
    throw AppError.unauthorized('Jeton invalide', 'INVALID_TOKEN');
  }

  return { userId: claims.data.sub, institutionId: claims.data.inst, role: claims.data.role };
}

// --- Hash avec secret serveur (HMAC) ----------------------------------------

/**
 * HMAC-SHA256 avec JWT_REFRESH_SECRET comme clé. Le préfixe de domaine empêche
 * qu'un hash calculé pour un usage soit réutilisable pour un autre.
 */
function hmac(domain: 'refresh' | 'otp', value: string): string {
  return createHmac('sha256', env.JWT_REFRESH_SECRET).update(`${domain}:${value}`).digest('hex');
}

/** Compare deux hash hexadécimaux en temps constant (anti attaque par chronométrage). */
export function safeEqualHex(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, 'hex');
  const bufferB = Buffer.from(b, 'hex');
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
}

// --- Jeton de rafraîchissement (opaque) -------------------------------------

/** Jeton aléatoire de 48 octets (64 caractères). C'est ce qui part dans le cookie. */
export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

/** Hash du refresh token : seule cette valeur est stockée en base. */
export function hashRefreshToken(token: string): string {
  return hmac('refresh', token);
}

/** Identifiant de "famille" : relie les jetons issus d'une même session (rotation). */
export function generateTokenFamilyId(): string {
  return randomUUID();
}

/** Date d'expiration d'un nouveau refresh token. */
export function refreshTokenExpiry(): Date {
  return new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
}

// --- Codes OTP ---------------------------------------------------------------

/** Code à 6 chiffres, zéros initiaux conservés (ex. "004217"). */
export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Hash d'un OTP, lié à l'utilisateur : un code valable pour A ne l'est pas pour B. */
export function hashOtp(userId: string, code: string): string {
  return hmac('otp', `${userId}:${code}`);
}

/** Date d'expiration d'un nouvel OTP. */
export function otpExpiry(): Date {
  return new Date(Date.now() + env.OTP_TTL_MINUTES * 60 * 1000);
}