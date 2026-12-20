// =============================================================================
// src/app.ts
// Construction de l'application Express (sans démarrage du serveur).
// L'ordre des middlewares est important : sécurité d'abord, routes ensuite,
// gestion des erreurs en tout dernier.
// =============================================================================
import { randomUUID } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env, isProd } from './config/env.js';
import { logger } from './lib/logger.js';
import { globalLimiter } from './middlewares/rateLimiters.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { filieresRouter } from './modules/filieres/filieres.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { postsRouter } from './modules/posts/posts.routes.js';

export const app = express();

// --- Proxy -------------------------------------------------------------------
// En production (Render, Railway...), l'API est derrière un reverse proxy.
// Sans ce réglage, req.ip serait l'IP du proxy et tous les utilisateurs
// partageraient le même quota de rate limiting.
if (isProd) {
  app.set('trust proxy', 1);
}

// --- Journalisation HTTP -----------------------------------------------------
app.use(
  pinoHttp({
    logger,
    genReqId: () => randomUUID(),
    // Le health check est appelé en boucle par l'hébergeur : on ne le journalise pas
    autoLogging: { ignore: (req) => req.url === '/api/health' },
    // On ne journalise que la méthode et le chemin, jamais la query string
    // (elle peut contenir des jetons) ni les en-têtes.
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, path: String(req.url).split('?')[0] }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  }),
);

// --- Sécurité des en-têtes HTTP ----------------------------------------------
app.use(helmet());

// --- CORS strict : uniquement le domaine du frontend officiel -----------------
// new URL(...).origin retire un éventuel "/" final et garde schéma + domaine + port.
const allowedOrigin = new URL(env.FRONTEND_URL).origin;

app.use(
  cors({
    origin: allowedOrigin,
    credentials: true, // nécessaire pour les cookies HttpOnly (JWT)
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600, // met en cache la réponse "preflight" pendant 10 minutes
  }),
);

// --- Limitation de débit globale ---------------------------------------------
app.use(globalLimiter);

// --- Lecture du corps des requêtes et des cookies ----------------------------
// Limite basse : les fichiers passeront par multer, pas par le JSON.
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// --- Routes ------------------------------------------------------------------
// Vérification de disponibilité (utilisée par l'hébergeur et le monitoring)
app.get('/api/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok' } });
});

// Modules de l'API (chacun monté sous /api/<module>)
app.use('/api/auth', authRouter);
app.use('/api/filieres', filieresRouter);
app.use('/api/users', usersRouter);
app.use('/api/posts', postsRouter);

// Les autres modules (users, posts, groups...) seront montés ici

// --- Gestion des erreurs (toujours en dernier) --------------------------------
app.use(notFoundHandler);
app.use(errorHandler);