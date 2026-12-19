// =============================================================================
// src/middlewares/upload.ts
// Réception des images (multipart/form-data) avec Multer, en mémoire.
// Contrôles successifs :
//   1. type déclaré autorisé (JPEG, PNG, WebP) : tri immédiat, avant lecture
//   2. taille maximale, un seul fichier, aucun champ texte
//   3. CONTENU RÉEL vérifié par les premiers octets (signature du fichier) :
//      un .exe ou un texte renommé en .png est refusé. Le SVG est refusé exprès
//      (il peut contenir du code actif).
// Les erreurs de Multer sont converties en AppError (format JSON habituel).
// Après ce middleware, le contrôleur lit req.file.buffer (image déjà contrôlée).
// =============================================================================
import type { RequestHandler } from 'express';
import multer from 'multer';
import { AppError } from '../utils/AppError.js';

/** Taille maximale d'une photo de profil : 2 Mo. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/** Types déclarés acceptés (premier tri, avant la vérification du contenu). */
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type ImageKind = 'jpeg' | 'png' | 'webp';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Reconnaît le vrai format d'une image d'après ses premiers octets.
 * Retourne null si le contenu n'est ni un JPEG, ni un PNG, ni un WebP.
 */
export function detectImageKind(buffer: Buffer): ImageKind | null {
  // JPEG : FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }

  // PNG : 89 50 4E 47 0D 0A 1A 0A
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'png';
  }

  // WebP : "RIFF" + 4 octets de taille + "WEBP"
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

/** Convertit une erreur de Multer ou de lecture du formulaire en AppError. */
function toAppError(error: unknown, maxBytes: number): AppError {
  if (error instanceof AppError) return error;

  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    const megabytes = Math.round(maxBytes / (1024 * 1024));
    return new AppError(413, `L'image ne doit pas dépasser ${megabytes} Mo`, 'FILE_TOO_LARGE');
  }

  // Mauvais nom de champ, trop de fichiers, formulaire mal formé...
  return AppError.badRequest('Envoi de fichier invalide', 'INVALID_UPLOAD');
}

/**
 * Fabrique un middleware qui reçoit UNE image dans le champ `fieldName`.
 * En cas de succès, req.file contient l'image (en mémoire) dont le contenu
 * a été vérifié.
 */
export function createImageUpload(fieldName: string, maxBytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(), // pas d'écriture sur le disque du serveur
    limits: { fileSize: maxBytes, files: 1, fields: 5 },
    fileFilter: (_req, file, callback) => {
      if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
        callback(null, true);
        return;
      }
      callback(
        new AppError(
          415,
          'Format d\'image non pris en charge (JPEG, PNG ou WebP uniquement)',
          'UNSUPPORTED_FILE_TYPE',
        ),
      );
    },
  });

  const receive = upload.single(fieldName);

  return (req, res, next) => {
    receive(req, res, (error: unknown) => {
      if (error) {
        next(toAppError(error, maxBytes));
        return;
      }

      // Ce point d'entrée n'accepte que le fichier : tout champ texte est refusé
      if (req.body && Object.keys(req.body as object).length > 0) {
        next(AppError.badRequest('Envoi de fichier invalide', 'INVALID_UPLOAD'));
        return;
      }

      const file = req.file;
      if (!file) {
        next(AppError.badRequest('Aucun fichier reçu', 'FILE_REQUIRED'));
        return;
      }

      // Le CONTENU réel décide, pas le nom ni le type envoyés par le client
      if (detectImageKind(file.buffer) === null) {
        next(
          new AppError(
            415,
            'Le fichier n\'est pas une image valide (JPEG, PNG ou WebP)',
            'INVALID_IMAGE',
          ),
        );
        return;
      }

      next();
    });
  };
}

/** Photo de profil : champ "avatar", 2 Mo maximum. */
export const uploadAvatarImage = createImageUpload('avatar', AVATAR_MAX_BYTES);