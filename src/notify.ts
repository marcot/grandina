// ============================================================
// Notifiche: Telegram + Email
// ============================================================
// Costruisce un messaggio di allerta grandine (descrizione, metriche,
// link deep-link alla web app) e lo invia via Telegram Bot API e/o SMTP.
// La configurazione è via variabili d'ambiente (niente segreti nel repo):
//
//   Telegram:  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
//   Email:     SMTP_HOST, SMTP_PORT (def. 587), SMTP_USER, SMTP_PASS,
//              EMAIL_FROM (def. SMTP_USER), EMAIL_TO (separato da virgole)
//   Web app:   GRANDINA_BASE_URL (def. https://grandina.dotmark.it)

import nodemailer from 'nodemailer';
import type {
  HailNowcast,
  HailZonePrediction,
  RiskLevel,
  WeatherAlert,
} from './types.js';
import { RISK_ICONS, RISK_LONG, RISK_ORDER, describeClock } from './describe.js';

export const DEFAULT_BASE_URL = 'https://grandina.dotmark.it';

/** Deep-link alla web app centrato sul punto (app.js legge lat/lon/radius). */
export function webAppLink(lat: number, lon: number, radiusKm: number, baseUrl: string = process.env.GRANDINA_BASE_URL || DEFAULT_BASE_URL): string {
  return `${baseUrl}/?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&radius=${radiusKm}`;
}

// ---- Configurazioni dall'ambiente ----

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  to: string[];
  secure: boolean;
}

export function telegramConfigFromEnv(): TelegramConfig | null {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) return null;
  return { botToken, chatId };
}

export function smtpConfigFromEnv(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS ?? '';
  const to = (process.env.EMAIL_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!host || !user || to.length === 0) return null;
  const port = Number(process.env.SMTP_PORT ?? 587);
  return {
    host,
    port,
    user,
    pass,
    from: process.env.EMAIL_FROM?.trim() || user,
    to,
    secure: port === 465 || process.env.SMTP_SECURE === 'true',
  };
}

// ---- Costruzione del messaggio ----

export interface NotificationContent {
  subject: string;
  text: string; // plain text (email + fallback)
  html: string; // Telegram HTML
  link: string;
  risk: RiskLevel;
}

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function fmtEtm(v: number | null): string {
  return v === null ? 'n.d.' : `${v.toFixed(1)} km`;
}

/** Assembla il contenuto della notifica (soglia già valutata dall'chiamante). */
export function buildNotification(
  zone: HailZonePrediction,
  comune: string | null | undefined,
  opts: {
    baseUrl?: string;
    alert?: WeatherAlert | null;
    nowcast?: HailNowcast | null;
  } = {},
): NotificationContent {
  const base = opts.baseUrl || process.env.GRANDINA_BASE_URL || DEFAULT_BASE_URL;
  const link = webAppLink(zone.centerLat, zone.centerLon, zone.radiusKm, base);
  const icon = RISK_ICONS[zone.risk];
  const place = comune || `${zone.centerLat.toFixed(2)}°, ${zone.centerLon.toFixed(2)}°`;

  const radarTs = zone.nearestTimestamp
    ? `Radar ${describeClock(zone.nearestTimestamp)}`
    : 'Radar n.d.';
  const alertLine = opts.alert?.worstColor
    ? `Allerta meteo: ${opts.alert.worstColor}`
    : null;

  const metrics = [
    `POH ${Math.round(zone.poH * 100)}%`,
    `VIL ${zone.vil >= 10 ? Math.round(zone.vil) : zone.vil.toFixed(1)} kg/m²`,
    `ETM ${fmtEtm(zone.etm)}`,
    `VMI ${zone.vmi === null ? 'n.d.' : `${Math.round(zone.vmi)} dBZ`}`,
  ].join(' · ');

  const lines = [
    `${icon} GRANDINA · ${RISK_LONG[zone.risk].toUpperCase()} — ${place}`,
    [radarTs, alertLine].filter(Boolean).join(' · '),
    '',
    zone.description,
    '',
    metrics,
  ];
  if (opts.nowcast && opts.nowcast.description) {
    lines.push('', opts.nowcast.description);
  }
  lines.push('', `Apri la mappa: ${link}`);

  const subject = `${icon} Grandina — ${RISK_LONG[zone.risk]}: ${place} (POH ${Math.round(zone.poH * 100)}%)`;

  // Telegram HTML: grassetti su titolo e metriche
  const html = [
    `<b>${escHtml(`${icon} GRANDINA · ${RISK_LONG[zone.risk].toUpperCase()} — ${place}`)}</b>`,
    escHtml([radarTs, alertLine].filter(Boolean).join(' · ')),
    '<br>',
    escHtml(zone.description),
    '<br>',
    `<b>${escHtml(metrics)}</b>`,
    ...(opts.nowcast?.description ? ['<br>', escHtml(opts.nowcast.description)] : []),
    '<br>',
    `<a href="${link}">📍 Apri la mappa su Grandina</a>`,
  ].filter((l) => l !== '').join('\n');

  return { subject, text: lines.join('\n'), html, link, risk: zone.risk };
}

// ---- Invio ----

export async function sendTelegram(cfg: TelegramConfig, html: string): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: cfg.chatId,
      text: html,
      parse_mode: 'HTML',
      disable_web_page_preview: false,
    }),
  });
  const body = (await res.json()) as { ok: boolean; description?: string };
  if (!res.ok || !body.ok) {
    throw new Error(`Telegram: ${res.status} ${body.description ?? 'invio fallito'}`);
  }
}

export async function sendEmail(cfg: SmtpConfig, subject: string, text: string): Promise<void> {
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
  });
  await transporter.sendMail({ from: cfg.from, to: cfg.to.join(','), subject, text });
}

// ---- Orchestrazione ----

export interface NotifyOptions {
  zone: HailZonePrediction;
  comune?: string | null;
  alert?: WeatherAlert | null;
  nowcast?: HailNowcast | null;
  baseUrl?: string;
  minRisk?: RiskLevel;
  channels?: Array<'telegram' | 'email'>;
  dryRun?: boolean;
}

export interface NotifyResult {
  thresholdHit: boolean;
  content: NotificationContent;
  sent: Array<'telegram' | 'email'>;
  skipped: string[]; // motivazioni (sotto soglia, non configurato, ...)
  errors: string[];
}

const RISK_NAMES: Record<RiskLevel, RiskLevel> = {
  none: 'none', low: 'low', medium: 'medium', high: 'high', extreme: 'extreme',
};

/**
 * Valuta la soglia, costruisce il messaggio e invia ai canali richiesti
 * (o a tutti quelli configurati). Con dryRun non invia nulla.
 */
export async function runNotify(opts: NotifyOptions): Promise<NotifyResult> {
  const minRisk = opts.minRisk ?? 'medium';
  const thresholdHit = RISK_ORDER[opts.zone.risk] >= RISK_ORDER[RISK_NAMES[minRisk]];
  const content = buildNotification(opts.zone, opts.comune, {
    baseUrl: opts.baseUrl,
    alert: opts.alert,
    nowcast: opts.nowcast,
  });

  const result: NotifyResult = {
    thresholdHit,
    content,
    sent: [],
    skipped: [],
    errors: [],
  };
  if (!thresholdHit) {
    result.skipped.push(`sotto soglia: rischio ${opts.zone.risk} < ${minRisk}`);
    return result;
  }

  const tg = telegramConfigFromEnv();
  const smtp = smtpConfigFromEnv();
  const wantTelegram = !opts.channels || opts.channels.includes('telegram');
  const wantEmail = !opts.channels || opts.channels.includes('email');

  if (wantTelegram) {
    if (!tg) {
      result.skipped.push('telegram non configurato (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID)');
    } else if (opts.dryRun) {
      result.skipped.push('telegram: dry-run, non inviato');
    } else {
      try {
        await sendTelegram(tg, content.html);
        result.sent.push('telegram');
      } catch (err) {
        result.errors.push(`telegram: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  if (wantEmail) {
    if (!smtp) {
      result.skipped.push('email non configurata (SMTP_HOST/SMTP_USER/EMAIL_TO)');
    } else if (opts.dryRun) {
      result.skipped.push('email: dry-run, non inviata');
    } else {
      try {
        await sendEmail(smtp, content.subject, content.text);
        result.sent.push('email');
      } catch (err) {
        result.errors.push(`email: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return result;
}
