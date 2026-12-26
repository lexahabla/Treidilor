import nodemailer from 'nodemailer';
import type { ResultadoEnvio } from './envioAvisos';

export interface EmailPayload {
  to: string;
  name: string;
  verifyUrl: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

export function getSmtpConfig(): SmtpConfig | null {
  const host = (process.env.SMTP_HOST ?? import.meta.env.SMTP_HOST ?? '').trim();
  const user = (process.env.SMTP_USER ?? import.meta.env.SMTP_USER ?? '').trim();
  const pass = (process.env.SMTP_PASS ?? import.meta.env.SMTP_PASS ?? '').trim();
  const from = (process.env.SMTP_FROM ?? import.meta.env.SMTP_FROM ?? 'Treidilor <no-reply@treidilor.com>').trim();
  const port = Number(process.env.SMTP_PORT ?? import.meta.env.SMTP_PORT ?? 587);
  if (!host || !user || !pass) return null;
  return { host, port, user, pass, from };
}

export async function sendVerificationEmailSmtp(payload: EmailPayload): Promise<boolean> {
  const config = getSmtpConfig();
  if (!config) return false;

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.pass },
  });

  const html = `
    <div style="max-width:560px;margin:0 auto;font-family:Inter,Arial,sans-serif;background:#0d1422;color:#f3f4f6;padding:2rem;border-radius:16px">
      <h1 style="font-size:1.4rem;margin:0 0 .5rem">Bienvenido a Treidilor, ${payload.name.replace(/[<>&"]/g, "")}</h1>
      <p style="color:#9ca3af;font-size:.9rem;line-height:1.6;margin:0 0 1.25rem">
        Gracias por crear tu cuenta de <strong>Mi Radar</strong>. Con ella puedes guardar productos,
        organizar listas de compra y retomar salidas desde cualquier dispositivo.
      </p>
      <p style="color:#9ca3af;font-size:.9rem;line-height:1.6;margin:0 0 1.5rem">
        Para activar tu cuenta y empezar a usarla, pulsa el botón siguiente:
      </p>
      <a href="${payload.verifyUrl}" style="display:inline-block;background:#3b82f6;color:#fff;text-decoration:none;font-weight:700;padding:.85rem 1.5rem;border-radius:11px;font-size:.9rem">
        Activar mi cuenta
      </a>
      <p style="color:#6b7280;font-size:.75rem;margin-top:1.5rem">
        Si no te registraste en Treidilor, ignora este email.
      </p>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: config.from,
      to: payload.to,
      subject: 'Activa tu cuenta de Mi Radar en Treidilor',
      html,
    });
    return true;
  } catch (error) {
    console.error('[SMTP] Error enviando email de verificación:', error);
    return false;
  }
}

export interface GenericMailPayload {
  to: string;
  subject: string;
  html: string;
  text?: string;
  /** Clave estable del aviso: fija el Message-ID para que una repetición se pueda reconocer. */
  clave?: string;
}

/**
 * Clasifica un fallo de SMTP (ver lib/envioAvisos.ts). «Temporal» exige que conste que el mensaje no se entregó: no se llegó a conectar, el
 * servidor respondió 4xx o rechazó la clave. Un corte sin respuesta puede haber ocurrido después de entregarlo: es «incierto».
 */
export function clasificarFalloSmtp(error: unknown): ResultadoEnvio {
  const e = (error ?? {}) as { code?: string; responseCode?: number; syscall?: string; message?: string };
  const n = Number(e.responseCode) || 0, detalle = `smtp ${n || e.code || 'error'}`;
  if (e.code === 'EAUTH' || e.code === 'EDNS' || e.code === 'ETLS' || n === 530 || n === 535) return { ok: false, tipo: 'temporal', detalle };
  if (n >= 400 && n < 500) return { ok: false, tipo: 'temporal', detalle };
  if (n >= 500 || e.code === 'EENVELOPE' || e.code === 'EMESSAGE') return { ok: false, tipo: 'permanente', detalle };
  const sinConectar = e.syscall === 'connect' || e.syscall === 'getaddrinfo' || /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|Connection timeout|Greeting never received|certificate|self.signed|CERT_|ERR_TLS|ERR_SSL/i.test(`${e.code ?? ''} ${e.message ?? ''}`);
  return { ok: false, tipo: sinConectar ? 'temporal' : 'incierto', detalle };
}

/** Envío genérico (asunto + HTML a medida). Devuelve false si no hay SMTP. */
export async function sendGenericMailSmtp(payload: GenericMailPayload): Promise<boolean> {
  return (await enviarCorreo(payload)).ok;
}

/** Igual, indicando si el fallo se puede reintentar. */
export async function enviarCorreo(payload: GenericMailPayload): Promise<ResultadoEnvio> {
  const config = getSmtpConfig();
  if (!config) return { ok: false, tipo: 'temporal', detalle: 'smtp sin configurar' };

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.pass },
    // El dispatcher es asíncrono; un SMTP lento no debe frenar el tick.
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
  });

  try {
    await transporter.sendMail({
      from: config.from,
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      ...(payload.clave ? { messageId: `<${payload.clave}@treidilor.com>` } : {}),
    });
    return { ok: true };
  } catch (error) {
    const r = clasificarFalloSmtp(error);
    console.error(`[SMTP] Error enviando email genérico: ${r.detalle} (${r.tipo}).`);
    return r;
  }
}
