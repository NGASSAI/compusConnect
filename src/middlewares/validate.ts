// =============================================================================
// src/middlewares/validate.ts
// Validation stricte des entrées (body, params, query) avec Zod.
// Usage dans une route :
//   router.post('/register', validate({ body: registerSchema }), controller.register)
// En cas d'échec, une ZodError est transmise à errorHandler (réponse 400).
// En cas de succès, req.body / req.params / req.query contiennent les valeurs
// VALIDÉES et NETTOYÉES (types convertis, champs inconnus retirés).
// =============================================================================
import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

interface RequestSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export const validate =
  (schemas: RequestSchemas): RequestHandler =>
  async (req, _res, next) => {
    try {
      if (schemas.params) {
        req.params = (await schemas.params.parseAsync(req.params)) as typeof req.params;
      }

      if (schemas.query) {
        const parsedQuery = await schemas.query.parseAsync(req.query);
        // Express 5 : req.query est un accesseur en lecture seule, on le redéfinit
        Object.defineProperty(req, 'query', {
          value: parsedQuery,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      }

      if (schemas.body) {
        req.body = await schemas.body.parseAsync(req.body);
      }

      next();
    } catch (error) {
      next(error);
    }
  };