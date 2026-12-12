// =============================================================================
// src/modules/auth/auth.routes.ts
// Routes d'authentification, montées sous /api/auth.
// Ordre des middlewares dans chaque route :
//   1. limiteur par IP     (compte aussi les requêtes invalides)
//   2. validate            (corps contrôlé et nettoyé, e-mail normalisé)
//   3. limiteur IP + e-mail (lit l'e-mail déjà normalisé)
//   4. contrôleur
// Toutes les routes sont en POST : elles modifient l'état d'une session ou d'un
// compte et ne doivent pas pouvoir être déclenchées par un simple lien ou une image.
// =============================================================================
import { Router } from 'express';
import {
  authFailureLimiter,
  codeLimiter,
  loginLimiter,
  otpIpLimiter,
  otpLimiter,
  registerLimiter,
} from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validate.js';
import {
  emailOnlySchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from './auth.schemas.js';
import {
  forgotPasswordHandler,
  loginHandler,
  logoutHandler,
  refreshHandler,
  registerHandler,
  resendOtpHandler,
  resetPasswordHandler,
  verifyEmailHandler,
} from './auth.controller.js';

export const authRouter = Router();

// --- Inscription et vérification de l'e-mail -----------------------------------
authRouter.post('/register', registerLimiter, validate({ body: registerSchema }), registerHandler);

authRouter.post(
  '/verify-email',
  authFailureLimiter,
  validate({ body: verifyEmailSchema }),
  codeLimiter,
  verifyEmailHandler,
);

authRouter.post(
  '/resend-otp',
  otpIpLimiter,
  validate({ body: emailOnlySchema }),
  otpLimiter,
  resendOtpHandler,
);

// --- Session -------------------------------------------------------------------
authRouter.post(
  '/login',
  authFailureLimiter,
  validate({ body: loginSchema }),
  loginLimiter,
  loginHandler,
);

authRouter.post('/refresh', authFailureLimiter, refreshHandler);

authRouter.post('/logout', logoutHandler);

// --- Mot de passe oublié -----------------------------------------------------
authRouter.post(
  '/forgot-password',
  otpIpLimiter,
  validate({ body: emailOnlySchema }),
  otpLimiter,
  forgotPasswordHandler,
);

authRouter.post(
  '/reset-password',
  authFailureLimiter,
  validate({ body: resetPasswordSchema }),
  codeLimiter,
  resetPasswordHandler,
);