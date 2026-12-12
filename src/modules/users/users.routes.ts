// =============================================================================
// src/modules/users/users.routes.ts
// Routes des profils étudiants, montées sous /api/users.
// "authenticate" est appliqué à TOUT le module : une route ajoutée plus tard ne
// peut pas être publique par oubli.
// Attention à l'ordre : les routes fixes (/me, /search...) doivent être déclarées
// AVANT les routes à paramètre (/:id), sinon "me" serait pris pour un identifiant.
// =============================================================================
import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { getMeHandler } from './users.controller.js';

export const usersRouter = Router();

// Toutes les routes de ce module exigent une session valide
usersRouter.use(authenticate);

// GET /api/users/me : profil de l'utilisateur connecté
usersRouter.get('/me', getMeHandler);