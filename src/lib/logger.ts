// =============================================================================
// src/lib/logger.ts
// Journalisation structurée avec Pino.
// - Développement : sortie lisible et colorée (pino-pretty)
// - Production    : JSON compact, exploitable par les outils de supervision
// Les champs sensibles sont masqués automatiquement ("redaction").
// =============================================================================
import pino from 'pino';
import { isProd } from '../config/env.js';

export const logger = pino({
  level: isProd ? 'info' : 'debug',

  // Ces chemins sont remplacés par [REDACTED] dans tous les logs
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      'password',
      'passwordHash',
      'token',
      'refreshToken',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.refreshToken',
      '*.code',
    ],
    censor: '[REDACTED]',
  },

  // Sortie lisible uniquement en développement
  transport: isProd
    ? undefined
    : {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
      },
});