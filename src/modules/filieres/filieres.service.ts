// =============================================================================
// src/modules/filieres/filieres.service.ts
// Lecture des filières. La création, la modification et la désactivation sont
// réservées à l'administrateur et vivront dans le module "admin".
// =============================================================================
import { prisma } from '../../lib/prisma.js';

/**
 * Liste publique des filières ACTIVES d'établissements actifs, triées par nom.
 * Utilisée par le formulaire d'inscription (l'étudiant n'est pas encore connecté).
 * La filière technique « Administration » est désactivée : elle n'apparaît jamais.
 *
 * V1 : l'ECES est le seul établissement. Pour la V2 (multi-établissements), cette
 * fonction recevra le code de l'établissement choisi par le visiteur.
 */
export async function listActiveFilieres() {
  return prisma.filiere.findMany({
    where: { isActive: true, institution: { isActive: true } },
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });
}