// =============================================================================
// src/lib/cloudinary.ts
// Stockage des images chez Cloudinary (photos de profil, pièces jointes).
// - Configuré au premier envoi : sans clés, l'API répond 503 sans planter
// - Image redimensionnée à l'envoi : l'original lourd n'est jamais conservé
// - Formats autorisés côté Cloudinary : JPEG, PNG, WebP (2e barrière, après le
//   contrôle du contenu réel du fichier fait avant l'envoi)
// - Les erreurs techniques sont journalisées, jamais renvoyées au client
// =============================================================================
import { v2 as cloudinary } from 'cloudinary';
import { env, isCloudinaryConfigured } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from './logger.js';

let configured = false;

/** Configure le client au premier usage ; lève 503 si les clés sont absentes. */
function getClient(): typeof cloudinary {
  if (!isCloudinaryConfigured) {
    throw new AppError(
      503,
      'Le stockage d\'images n\'est pas disponible pour le moment',
      'STORAGE_UNAVAILABLE',
    );
  }

  if (!configured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true, // URLs en HTTPS uniquement
    });
    configured = true;
  }

  return cloudinary;
}

const storageError = () =>
  new AppError(502, 'Impossible d\'enregistrer l\'image pour le moment', 'STORAGE_ERROR');

// --- Envoi -------------------------------------------------------------------

export interface ImageUploadOptions {
  /** Dossier Cloudinary, ex. "campusconnect/avatars" */
  folder: string;
  /** Identifiant fixe : un nouvel envoi remplace l'image existante. Sinon, identifiant aléatoire. */
  publicId?: string;
  /** Dimensions maximales de l'image conservée, en pixels */
  maxWidth: number;
  maxHeight: number;
  /**
   * "fill"  : recadre au format exact (ex. photo de profil carrée)
   * "limit" : réduit seulement si l'image dépasse, sans déformer ni agrandir (pièces jointes)
   */
  crop: 'fill' | 'limit';
}

export interface StoredImage {
  /** URL HTTPS de l'image, à enregistrer en base */
  url: string;
  /** Identifiant Cloudinary, nécessaire pour supprimer l'image plus tard */
  publicId: string;
}

/** Envoie une image (contenu déjà contrôlé) vers Cloudinary. */
export async function uploadImage(buffer: Buffer, options: ImageUploadOptions): Promise<StoredImage> {
  const client = getClient();

  try {
    const result = await new Promise<{ secure_url: string; public_id: string }>(
      (resolve, reject) => {
        const stream = client.uploader.upload_stream(
          {
            folder: options.folder,
            ...(options.publicId ? { public_id: options.publicId, overwrite: true } : {}),
            invalidate: true, // purge l'ancienne version du cache CDN lors d'un remplacement
            resource_type: 'image',
            allowed_formats: ['jpg', 'png', 'webp'],
            timeout: 20_000,
            // Transformation appliquée À L'ENVOI : l'image conservée est déjà réduite
            transformation: [
              {
                width: options.maxWidth,
                height: options.maxHeight,
                crop: options.crop,
                ...(options.crop === 'fill' ? { gravity: 'auto' } : {}),
              },
              { quality: 'auto' },
            ],
          },
          (error, uploaded) => {
            if (error || !uploaded) {
              reject(error ?? new Error('Réponse Cloudinary vide'));
              return;
            }
            resolve(uploaded);
          },
        );
        stream.end(buffer);
      },
    );

    return { url: result.secure_url, publicId: result.public_id };
  } catch (error) {
    logger.error({ err: error }, 'Échec de l\'envoi d\'une image vers Cloudinary');
    throw storageError();
  }
}

// --- Suppression ---------------------------------------------------------------

/**
 * Supprime une image. Retourne true si elle a été supprimée, false si elle
 * n'existait déjà plus. Lève 502 en cas de problème de communication.
 */
export async function deleteImage(publicId: string): Promise<boolean> {
  const client = getClient();

  try {
    const result = await client.uploader.destroy(publicId, {
      resource_type: 'image',
      invalidate: true,
    });
    return result.result === 'ok';
  } catch (error) {
    logger.error({ err: error }, 'Échec de la suppression d\'une image sur Cloudinary');
    throw storageError();
  }
}

// --- Photo de profil -------------------------------------------------------------

const AVATAR_FOLDER = 'campusconnect/avatars';

/** Identifiant Cloudinary de la photo d'un étudiant : un seul fichier par étudiant. */
export function avatarPublicId(userId: string): string {
  return `${AVATAR_FOLDER}/${userId}`;
}

/** Envoie la photo de profil (carrée, 512 x 512) et remplace la précédente. */
export function uploadAvatar(userId: string, buffer: Buffer): Promise<StoredImage> {
  return uploadImage(buffer, {
    folder: AVATAR_FOLDER,
    publicId: userId,
    maxWidth: 512,
    maxHeight: 512,
    crop: 'fill',
  });
}

/** Supprime la photo de profil d'un étudiant. */
export function deleteAvatar(userId: string): Promise<boolean> {
  return deleteImage(avatarPublicId(userId));
}