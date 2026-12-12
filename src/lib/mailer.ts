// =============================================================================
// src/lib/mailer.ts
// Envoi d'e-mails transactionnels (codes OTP). Deux modes (MAIL_DRIVER) :
//  - console : affiche l'e-mail dans le terminal (développement uniquement,
//              refusé en production par la validation de env.ts)
//  - smtp    : envoi réel via un serveur SMTP (ex. Brevo)
// Les codes OTP ne sont jamais écrits dans les logs en mode smtp.
// =============================================================================
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { logger } from './logger.js';

interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// --- Transport SMTP (créé à la première utilisation) ---------------------------

let transporter: Transporter | undefined;

function getTransporter(): Transporter {
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465, // 465 = TLS direct ; 587 = STARTTLS
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    // Délais courts : une requête HTTP ne doit pas rester bloquée sur le SMTP
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transporter;
}

// --- Envoi -------------------------------------------------------------------

async function deliver(message: MailMessage): Promise<void> {
  if (env.MAIL_DRIVER === 'console') {
    // console.log (et non le logger) : le logger masque les champs "code".
    console.log(
      [
        '',
        '┌──────────── E-MAIL (mode console, développement) ────────────',
        `│ À      : ${message.to}`,
        `│ Objet  : ${message.subject}`,
        '│',
        ...message.text.split('\n').map((line) => `│ ${line}`),
        '└────────────────────────────────────────────────────────────────',
        '',
      ].join('\n'),
    );
    return;
  }

  try {
    await getTransporter().sendMail({
      from: env.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  } catch (error) {
    // On journalise l'erreur technique, jamais le contenu de l'e-mail
    logger.error({ err: error }, 'Échec de l\'envoi d\'un e-mail');
    throw new AppError(502, 'Impossible d\'envoyer l\'e-mail pour le moment', 'MAIL_SEND_FAILED');
  }
}

// --- Modèles -----------------------------------------------------------------

/** Neutralise le HTML dans les valeurs venant des utilisateurs (ex. le prénom). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Gabarit commun (palette du cahier des charges : bleu nuit, cyan, ardoise). */
function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="fr">
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#334155;">
    <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">
      <div style="background:#0b1f3a;padding:20px 24px;">
        <span style="color:#22d3ee;font-size:20px;font-weight:bold;">CampusConnect</span>
        <span style="color:#ffffff;font-size:14px;"> &middot; ECES</span>
      </div>
      <div style="padding:24px;line-height:1.5;">
        <h1 style="margin:0 0 16px;font-size:20px;color:#0b1f3a;">${title}</h1>
        ${bodyHtml}
      </div>
    </div>
    <p style="text-align:center;font-size:12px;color:#94a3b8;">
      Cet e-mail est automatique, merci de ne pas y répondre.
    </p>
  </body>
</html>`;
}

function codeBlock(code: string): string {
  return `<p style="margin:24px 0;text-align:center;">
    <span style="display:inline-block;padding:12px 24px;background:#e0f7fb;border-radius:8px;
      font-size:32px;letter-spacing:8px;font-weight:bold;color:#0b1f3a;">${escapeHtml(code)}</span>
  </p>`;
}

// --- E-mails de l'application --------------------------------------------------

interface CodeEmailParams {
  to: string;
  firstName: string;
  code: string;
}

/** Code de confirmation de l'adresse e-mail (inscription). */
export async function sendVerificationEmail({ to, firstName, code }: CodeEmailParams): Promise<void> {
  const minutes = env.OTP_TTL_MINUTES;
  const safeName = escapeHtml(firstName);

  await deliver({
    to,
    subject: 'Votre code de vérification CampusConnect',
    text: [
      `Bonjour ${firstName},`,
      '',
      'Bienvenue sur CampusConnect ECES. Voici votre code de vérification :',
      '',
      `    ${code}`,
      '',
      `Il est valable ${minutes} minutes. Si vous n'êtes pas à l'origine de cette inscription, ignorez cet e-mail.`,
    ].join('\n'),
    html: layout(
      'Confirmez votre adresse e-mail',
      `<p>Bonjour ${safeName},</p>
       <p>Bienvenue sur CampusConnect ECES. Saisissez ce code pour activer votre compte :</p>
       ${codeBlock(code)}
       <p>Il est valable ${minutes} minutes. Si vous n'êtes pas à l'origine de cette inscription, ignorez cet e-mail.</p>`,
    ),
  });
}

/** Code de réinitialisation du mot de passe. */
export async function sendPasswordResetEmail({ to, firstName, code }: CodeEmailParams): Promise<void> {
  const minutes = env.OTP_TTL_MINUTES;
  const safeName = escapeHtml(firstName);

  await deliver({
    to,
    subject: 'Réinitialisation de votre mot de passe CampusConnect',
    text: [
      `Bonjour ${firstName},`,
      '',
      'Vous avez demandé à réinitialiser votre mot de passe. Voici votre code :',
      '',
      `    ${code}`,
      '',
      `Il est valable ${minutes} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe reste inchangé.`,
    ].join('\n'),
    html: layout(
      'Réinitialisation du mot de passe',
      `<p>Bonjour ${safeName},</p>
       <p>Vous avez demandé à réinitialiser votre mot de passe. Saisissez ce code :</p>
       ${codeBlock(code)}
       <p>Il est valable ${minutes} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe reste inchangé.</p>`,
    ),
  });
}