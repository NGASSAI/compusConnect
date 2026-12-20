// =============================================================================
// src/middlewares/rateLimiters.ts
// Limitation de débit (express-rate-limit) contre le brute force et le spam.
// Les étudiants partagent probablement l'IP publique du campus : les actions
// sensibles sont donc comptées par COUPLE (IP + e-mail), et les plafonds par IP
// seule restent larges (ils servent contre les attaques en masse).
// Les dépassements sont transmis à errorHandler via AppError (réponse 429).
// Le compteur est stocké en mémoire du processus : suffisant pour le MVP sur une
// seule instance ; en multi-instances, on passera à un store Redis.
// =============================================================================
import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import type { Options } from 'express-rate-limit';
import { AppError } from '../utils/AppError.js';

// --- Clés de comptage ----------------------------------------------------------

/** IP du client (les adresses IPv6 sont regroupées par sous-réseau, contre le contournement). */
function ipOf(req: Request): string {
  return ipKeyGenerator(req.ip ?? 'unknown');
}

/**
 * IP + e-mail du corps de la requête. À placer APRÈS le middleware "validate"
 * dans la chaîne : l'e-mail est alors déjà normalisé (minuscules, espaces retirés).
 */
function ipAndEmailOf(req: Request): string {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  const normalized = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : 'no-email';
  return `${ipOf(req)}|${normalized}`;
}

// --- Fabrique ------------------------------------------------------------------

/**
 * Limiteur avec des réglages communs :
 * - en-têtes standard RateLimit-* (draft-8), sans les anciens X-RateLimit-*
 * - dépassement transmis au gestionnaire d'erreurs global
 */
function createLimiter(options: Partial<Options>, message: string) {
  return rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(AppError.tooManyRequests(message));
    },
    ...options,
  });
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

// --- Limiteurs par IP (larges : protection contre les attaques en masse) ----------

/** Toute l'API : large, car de nombreux étudiants peuvent partager la même IP. */
export const globalLimiter = createLimiter(
  { windowMs: FIFTEEN_MINUTES, limit: 2000, keyGenerator: ipOf },
  'Trop de requêtes, réessayez dans quelques minutes',
);

/**
 * Routes d'authentification : plafond d'ÉCHECS par IP (une réponse réussie ne
 * compte pas). Protège contre l'essai d'un mot de passe sur de nombreux comptes.
 */
export const authFailureLimiter = createLimiter(
  { windowMs: FIFTEEN_MINUTES, limit: 100, skipSuccessfulRequests: true, keyGenerator: ipOf },
  'Trop de tentatives échouées, réessayez dans 15 minutes',
);

/** Inscription : évite la création de comptes en masse (et l'épuisement du quota d'e-mails). */
export const registerLimiter = createLimiter(
  { windowMs: ONE_HOUR, limit: 100, keyGenerator: ipOf },
  'Trop de créations de compte depuis cette connexion, réessayez plus tard',
);

/** Envoi de codes par e-mail, plafond par IP : protège le quota d'envois de l'ensemble de la plateforme. */
export const otpIpLimiter = createLimiter(
  { windowMs: ONE_HOUR, limit: 60, keyGenerator: ipOf },
  'Trop de demandes de code depuis cette connexion, réessayez plus tard',
);

// --- Limiteurs par IP + e-mail (stricts : un étudiant ne bloque que lui-même) -------

/** Connexion : 10 échecs maximum par 15 minutes pour un même couple IP + e-mail. */
export const loginLimiter = createLimiter(
  { windowMs: FIFTEEN_MINUTES, limit: 10, skipSuccessfulRequests: true, keyGenerator: ipAndEmailOf },
  'Trop de tentatives de connexion, réessayez dans 15 minutes',
);

/** Saisie d'un code (vérification d'e-mail, reset) : 10 échecs par 15 minutes pour un couple IP + e-mail. */
export const codeLimiter = createLimiter(
  { windowMs: FIFTEEN_MINUTES, limit: 10, skipSuccessfulRequests: true, keyGenerator: ipAndEmailOf },
  'Trop de codes erronés, réessayez dans 15 minutes',
);

/** Demandes de code (renvoi, mot de passe oublié) : 5 par heure pour un couple IP + e-mail. */
export const otpLimiter = createLimiter(
  { windowMs: ONE_HOUR, limit: 5, keyGenerator: ipAndEmailOf },
  'Trop de demandes de code pour cette adresse, réessayez dans une heure',
);


// --- Écritures authentifiées ---------------------------------------------------------

/**
 * Écritures du profil (modification, matières) : comptées par UTILISATEUR connecté
 * (et non par IP, partagée sur le campus). À placer APRÈS "authenticate".
 * Empêche en particulier de remplir la table des matières en boucle.
 */
export const profileWriteLimiter = createLimiter(
  {
    windowMs: FIFTEEN_MINUTES,
    limit: 30,
    keyGenerator: (req) => req.user?.userId ?? ipOf(req),
  },
  'Trop de modifications de profil, réessayez dans quelques minutes',
);


/**
 * Abonnements (suivre / ne plus suivre) : comptés par UTILISATEUR connecté.
 * Empêche de répéter suivre / ne plus suivre en boucle pour spammer de
 * notifications « nouvel abonné ». À placer APRÈS "authenticate".
 */
export const followLimiter = createLimiter(
  {
    windowMs: FIFTEEN_MINUTES,
    limit: 60,
    keyGenerator: (req) => req.user?.userId ?? ipOf(req),
  },
  'Trop d\'abonnements en peu de temps, réessayez dans quelques minutes',
);


/**
 * Annuaire / recherche d'étudiants : comptée par UTILISATEUR connecté.
 * C'est la requête la plus coûteuse de l'API (recherche par texte). La limite est
 * large car une recherche instantanée envoie une requête à chaque pause de frappe.
 * À placer APRÈS "authenticate".
 */
export const searchLimiter = createLimiter(
  {
    windowMs: FIFTEEN_MINUTES,
    limit: 200,
    keyGenerator: (req) => req.user?.userId ?? ipOf(req),
  },
  'Trop de recherches en peu de temps, réessayez dans quelques minutes',
);


/**
 * Envoi de la photo de profil : comptée par UTILISATEUR connecté, 10 par heure.
 * Chaque envoi consomme du quota chez Cloudinary. À placer APRÈS "authenticate" et
 * AVANT la réception du fichier : une requête refusée ne lit pas le fichier en mémoire.
 * Les publications (pièces jointes) auront leur propre limiteur, plus large.
 */
export const avatarLimiter = createLimiter(
  {
    windowMs: ONE_HOUR,
    limit: 10,
    keyGenerator: (req) => req.user?.userId ?? ipOf(req),
  },
  'Trop de changements de photo de profil, réessayez dans une heure',
);


// --- Publications ----------------------------------------------------------------------

/**
 * Création de publications : 10 par heure et par UTILISATEUR connecté.
 * Empêche de noyer le fil d'actualité. À placer APRÈS "authenticate".
 */
export const postCreateLimiter = createLimiter(
  {
    windowMs: ONE_HOUR,
    limit: 10,
    keyGenerator: (req) => req.user?.userId ?? ipOf(req),
  },
  'Trop de publications en peu de temps, réessayez dans une heure',
);

/**
 * Modification et suppression de publications : 60 par 15 minutes et par utilisateur.
 * À placer APRÈS "authenticate".
 */
export const postWriteLimiter = createLimiter(
  {
    windowMs: FIFTEEN_MINUTES,
    limit: 60,
    keyGenerator: (req) => req.user?.userId ?? ipOf(req),
  },
  'Trop de modifications de publications, réessayez dans quelques minutes',
);