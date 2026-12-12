// =============================================================================
// src/utils/pagination.ts
// Pagination par curseur (keyset), réutilisable par toutes les listes.
// Principe : le client renvoie le "nextCursor" reçu pour obtenir la page suivante.
// Le curseur encode la position (date + identifiant) du dernier élément : il reste
// valide même si cet élément est supprimé, et les nouveaux éléments ne décalent
// jamais les pages (contrairement à une pagination par numéro de page).
// Usage dans un service :
//   1. lire `limit + 1` lignes (une de plus pour savoir s'il y a une suite)
//   2. appeler buildPage(rows, limit, (row) => ({ createdAt: ..., id: ... }))
// =============================================================================
import { z } from 'zod';
import { AppError } from './AppError.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

/** Paramètres de pagination acceptés dans l'URL : ?limit=20&cursor=... */
export const paginationQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: z.string().trim().min(1).max(200).optional(),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** Position d'un élément dans une liste triée par date décroissante. */
export interface CursorPosition {
  createdAt: Date;
  id: string;
}

/** Encode une position en jeton opaque (base64url). */
export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(`${position.createdAt.getTime()}.${position.id}`).toString('base64url');
}

/**
 * Décode et valide un curseur reçu du client. Un curseur falsifié ou mal formé
 * lève une erreur 400 : il n'est jamais transmis tel quel à la base de données.
 */
export function decodeCursor(cursor: string): CursorPosition {
  const invalid = () => AppError.badRequest('Curseur de pagination invalide', 'INVALID_CURSOR');

  const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  const separator = decoded.indexOf('.');
  if (separator < 1) throw invalid();

  const time = Number(decoded.slice(0, separator));
  const id = decoded.slice(separator + 1);

  if (!Number.isSafeInteger(time) || time < 0) throw invalid();
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(id)) throw invalid();

  return { createdAt: new Date(time), id };
}

export interface Page<T> {
  items: T[];
  /** À renvoyer dans ?cursor= pour la page suivante ; null s'il n'y en a plus. */
  nextCursor: string | null;
}

/**
 * Construit la page à partir de `limit + 1` lignes lues en base : la ligne en
 * trop indique qu'il existe une suite, elle n'est pas renvoyée.
 */
export function buildPage<T>(
  rows: T[],
  limit: number,
  position: (row: T) => CursorPosition,
): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);

  return { items, nextCursor: hasMore && last ? encodeCursor(position(last)) : null };
}