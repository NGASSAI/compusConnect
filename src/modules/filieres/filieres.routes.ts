// =============================================================================
// src/modules/filieres/filieres.routes.ts
// Routes des filières, montées sous /api/filieres.
// La lecture est PUBLIQUE (nécessaire avant l'inscription). Les routes de
// gestion (création, modification, désactivation) seront dans le module "admin".
// =============================================================================
import { Router } from 'express';
import { listFilieresHandler } from './filieres.controller.js';

export const filieresRouter = Router();

// GET /api/filieres : liste des filières actives
filieresRouter.get('/', listFilieresHandler);