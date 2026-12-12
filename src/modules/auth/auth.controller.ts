// =============================================================================
// src/modules/auth/auth.controller.ts
// Couche HTTP du module Auth : lit la requête, appelle les services, dépose
// les cookies, formate la réponse. Aucune logique métier ici.
// Les données (req.body) ont déjà été validées par le middleware "validate".
// Format de réponse : { success: true, data: { ... } }
// =============================================================================
import type { Request, RequestHandler, Response } from 'express';
import { AppError } from '../../utils/AppError.js';
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from '../../utils/cookies.js';
import type {
  EmailOnlyInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput,
} from './auth.schemas.js';
import { forgotPassword, resetPassword } from './password.service.js';
import { register, resendVerificationOtp, verifyEmail } from './registration.service.js';
import { login, logout, refreshSession } from './session.service.js';
import type { SessionMeta } from './session.service.js';

// --- Aides -------------------------------------------------------------------

/** Appareil et adresse IP, enregistrés avec la session. */
function sessionMeta(req: Request): SessionMeta {
  return { userAgent: req.get('user-agent'), ipAddress: req.ip };
}

/** Les réponses liées aux sessions ne doivent jamais être mises en cache. */
function noStore(res: Response): void {
  res.set('Cache-Control', 'no-store');
}

/** Jeton de rafraîchissement lu dans le cookie (undefined s'il est absent). */
function readRefreshCookie(req: Request): string | undefined {
  const value: unknown = req.cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

// --- Inscription et vérification de l'e-mail -----------------------------------

/** POST /api/auth/register : réponse identique que l'adresse existe ou non. */
export const registerHandler: RequestHandler = async (req, res) => {
  await register(req.body as RegisterInput);

  res.status(202).json({
    success: true,
    data: {
      message:
        'Si cette adresse peut être utilisée, un code de confirmation vient de lui être envoyé.',
    },
  });
};

/** POST /api/auth/verify-email */
export const verifyEmailHandler: RequestHandler = async (req, res) => {
  await verifyEmail(req.body as VerifyEmailInput);

  res.json({
    success: true,
    data: { message: 'Adresse e-mail confirmée. Vous pouvez vous connecter.' },
  });
};

/** POST /api/auth/resend-otp : réponse identique dans tous les cas. */
export const resendOtpHandler: RequestHandler = async (req, res) => {
  await resendVerificationOtp(req.body as EmailOnlyInput);

  res.json({
    success: true,
    data: { message: 'Si un compte est en attente de confirmation, un nouveau code a été envoyé.' },
  });
};

// --- Session -----------------------------------------------------------------

/** POST /api/auth/login : les jetons partent en cookies HttpOnly, pas dans le corps. */
export const loginHandler: RequestHandler = async (req, res) => {
  const { user, accessToken, refreshToken } = await login(req.body as LoginInput, sessionMeta(req));

  setAuthCookies(res, accessToken, refreshToken);
  noStore(res);
  res.json({ success: true, data: { user } });
};

/**
 * POST /api/auth/refresh : renouvelle les deux jetons (rotation).
 * Le cookie de rafraîchissement n'est envoyé par le navigateur que sur /api/auth.
 */
export const refreshHandler: RequestHandler = async (req, res) => {
  const rawToken = readRefreshCookie(req);
  if (!rawToken) {
    throw AppError.unauthorized('Session invalide, veuillez vous reconnecter', 'INVALID_REFRESH_TOKEN');
  }

  try {
    const { accessToken, refreshToken } = await refreshSession(rawToken, sessionMeta(req));
    setAuthCookies(res, accessToken, refreshToken);
    noStore(res);
    res.json({ success: true, data: { message: 'Session renouvelée' } });
  } catch (error) {
    // REFRESH_CONFLICT : une requête simultanée vient de déposer de nouveaux
    // cookies, on ne doit surtout pas les effacer. Autres erreurs : on nettoie.
    if (error instanceof AppError && error.code !== 'REFRESH_CONFLICT') {
      clearAuthCookies(res);
    }
    throw error;
  }
};

/** POST /api/auth/logout : idempotent, répond toujours 200. */
export const logoutHandler: RequestHandler = async (req, res) => {
  await logout(readRefreshCookie(req));

  clearAuthCookies(res);
  noStore(res);
  res.json({ success: true, data: { message: 'Déconnexion effectuée' } });
};

// --- Mot de passe oublié -----------------------------------------------------

/** POST /api/auth/forgot-password : réponse identique dans tous les cas. */
export const forgotPasswordHandler: RequestHandler = async (req, res) => {
  await forgotPassword(req.body as EmailOnlyInput);

  res.json({
    success: true,
    data: { message: 'Si un compte correspond à cette adresse, un code de réinitialisation a été envoyé.' },
  });
};

/** POST /api/auth/reset-password : toutes les sessions sont révoquées. */
export const resetPasswordHandler: RequestHandler = async (req, res) => {
  await resetPassword(req.body as ResetPasswordInput);

  res.json({
    success: true,
    data: { message: 'Mot de passe modifié. Vous pouvez vous reconnecter.' },
  });
};