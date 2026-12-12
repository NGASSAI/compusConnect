// =============================================================================
// src/utils/password.ts
// Hachage des mots de passe avec Argon2id (@node-rs/argon2) et règles de robustesse.
// Argon2id est l'algorithme par défaut de la bibliothèque : on ne le précise pas.
// Paramètres : minimum recommandé par l'OWASP (m=19 Mio, t=2, p=1).
// =============================================================================
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';

const ARGON2_OPTIONS = {
  memoryCost: 19_456, // en Kio, soit 19 Mio
  timeCost: 2,
  parallelism: 1,
} as const;

// --- Règle de robustesse (réutilisée par l'inscription et le reset) -----------

export const passwordSchema = z
  .string()
  .min(10, 'Le mot de passe doit contenir au moins 10 caractères')
  .max(128, 'Le mot de passe ne doit pas dépasser 128 caractères')
  .regex(/[a-z]/, 'Le mot de passe doit contenir au moins une minuscule')
  .regex(/[A-Z]/, 'Le mot de passe doit contenir au moins une majuscule')
  .regex(/[0-9]/, 'Le mot de passe doit contenir au moins un chiffre');

// --- Hachage et vérification -------------------------------------------------

/** Produit le hash Argon2id (sel aléatoire inclus) à stocker dans User.passwordHash. */
export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/**
 * Compare un mot de passe à un hash. Ne lève jamais d'erreur :
 * un hash invalide ou corrompu donne simplement "false".
 */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// --- Protection contre l'énumération de comptes par chronométrage ---------------

// Hash factice calculé une seule fois, à la première utilisation
let dummyHashPromise: Promise<string> | undefined;

function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword('mot-de-passe-factice-campusconnect');
  return dummyHashPromise;
}

/**
 * À appeler quand l'e-mail n'existe pas (ou que le compte est inutilisable) :
 * effectue un calcul Argon2 pour que la réponse prenne le même temps que
 * pour un vrai compte. Le résultat est volontairement ignoré.
 */
export async function burnPasswordCheck(password: string): Promise<void> {
  await verifyPassword(await getDummyHash(), password);
}