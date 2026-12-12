// =============================================================================
// src/server.ts
// Point d'entrée : vérifie la base, démarre le serveur HTTP, gère l'arrêt propre.
// Le serveur HTTP est créé explicitement (et non via app.listen) pour pouvoir
// y attacher Socket.io plus tard sur le même port.
// =============================================================================
import { createServer } from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';

const httpServer = createServer(app);

let isShuttingDown = false;

/**
 * Arrêt propre : on cesse d'accepter de nouvelles connexions, on laisse
 * les requêtes en cours se terminer, puis on libère la base de données.
 * Un délai de sécurité de 10 s force l'arrêt si quelque chose reste bloqué.
 */
async function shutdown(reason: string, exitCode = 0): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info({ reason }, 'Arrêt du serveur en cours...');

  const forceExit = setTimeout(() => {
    logger.error('Arrêt forcé : délai dépassé');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  httpServer.close(async (closeError) => {
    try {
      await prisma.$disconnect();
    } catch (error) {
      logger.error({ err: error }, 'Erreur lors de la déconnexion de la base');
      exitCode = 1;
    }
    if (closeError) exitCode = 1;
    logger.info('Serveur arrêté');
    process.exit(exitCode);
  });

  // Ferme les connexions inactives (keep-alive) pour ne pas retarder l'arrêt
  httpServer.closeIdleConnections();
}

async function start(): Promise<void> {
  // Échec rapide : inutile de démarrer si la base est injoignable
  await prisma.$queryRaw`SELECT 1`;
  logger.info('Connexion à la base de données établie');

  httpServer.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      logger.error(`Le port ${env.PORT} est déjà utilisé`);
    } else {
      logger.error({ err: error }, 'Erreur du serveur HTTP');
    }
    void shutdown('server-error', 1);
  });

  httpServer.listen(env.PORT, () => {
    logger.info(`API CampusConnect démarrée sur le port ${env.PORT} (${env.NODE_ENV})`);
  });
}

// --- Signaux d'arrêt (Ctrl+C en local, SIGTERM chez l'hébergeur) ---------------
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

// --- Erreurs non interceptées : on journalise puis on s'arrête --------------
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Promesse rejetée non gérée');
  void shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Exception non interceptée');
  void shutdown('uncaughtException', 1);
});

start().catch((error) => {
  logger.fatal({ err: error }, 'Échec du démarrage du serveur');
  process.exit(1);
});