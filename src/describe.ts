// ============================================================
// Descrizione in linguaggio naturale delle previsioni di grandine
// ============================================================
// Genera stringhe concise (italiano) e icone per rischio: usate dall'API
// web (pannello + timeline), dalla CLI (output testuale) e dalle
// notifiche Telegram/Email. I valori citati provengono dai metadati
// radar reali (POH/VIL/ETM/VMI), non da testo generico.

import type {
  HailForecast,
  HailNowcast,
  HailStats,
  RiskLevel,
} from './types.js';
import {
  ETM_SEVERE_THRESHOLD,
  VIL_SEVERE_THRESHOLD,
} from './hail-metrics.js';

/** Icona per livello di rischio (usata da web e notifiche). */
export const RISK_ICONS: Record<RiskLevel, string> = {
  none: '☀️',
  low: '🌦️',
  medium: '⛈️',
  high: '🌩️',
  extreme: '🧊',
};

/** Etichetta breve per livello di rischio. */
export const RISK_SHORT: Record<RiskLevel, string> = {
  none: 'nessuno',
  low: 'debole',
  medium: 'moderato',
  high: 'alto',
  extreme: 'estremo',
};

/** Etichetta estesa per livello di rischio. */
export const RISK_LONG: Record<RiskLevel, string> = {
  none: 'nessun rischio',
  low: 'rischio debole',
  medium: 'rischio moderato',
  high: 'rischio alto',
  extreme: 'rischio estremo',
};

export const RISK_ORDER: Record<RiskLevel, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  extreme: 4,
};

function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function clockIt(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface DescribeInput {
  risk: RiskLevel;
  poH: number;
  vil: number;
  etm: number | null;
  vmi: number | null;
  warnings?: string[];
  nearestTimestamp?: number;
}

/**
 * Breve descrizione della situazione al punto/zona interrogata.
 * Con `stats` (previsione di zona) cita i massimi della zona, altrimenti
 * i valori del punto.
 */
export function describeHail(
  p: DescribeInput,
  opts: { comune?: string | null; stats?: HailStats | null } = {},
): string {
  const zone = !!opts.stats;
  const maxVil = zone && opts.stats ? opts.stats.vil.max : p.vil;
  const maxPoh = zone && opts.stats ? opts.stats.poH.max : p.poH;
  const maxEtm = zone && opts.stats && opts.stats.etm ? opts.stats.etm.max : p.etm;
  const where = opts.comune ? `A ${opts.comune}: ` : '';
  const vilTxt = maxVil >= 10 ? Math.round(maxVil) : maxVil.toFixed(1);
  const etmTxt = maxEtm !== null && maxEtm !== undefined ? `${maxEtm.toFixed(1)} km` : 'n.d.';

  let head: string;
  switch (p.risk) {
    case 'none':
      head = zone
        ? 'nessuna cella convettiva rilevante nei radar: condizioni sostanzialmente stabili, nessun indicatore di grandine.'
        : 'nessuna attività convettiva rilevante: nessun indicatore di grandine per questa posizione.';
      break;
    case 'low':
      head = `attività convettiva debole (VIL max ${vilTxt} kg/m²): probabili rovesci isolati, grandine improbabile.`;
      break;
    case 'medium':
      head = `celle in sviluppo (POH max ${pct(maxPoh)}, VIL max ${vilTxt} kg/m²): probabilità di grandine in aumento, monitorare l'evoluzione.`;
      break;
    case 'high':
      head = `temporale intenso (POH max ${pct(maxPoh)}, VIL max ${vilTxt} kg/m², top eco ${etmTxt}): possibile grandine di dimensione rilevante.`;
      break;
    case 'extreme':
      head = `temporale severo (POH max ${pct(maxPoh)}, VIL max ${vilTxt} kg/m², top eco ${etmTxt}): rischio grave di grandine, proteggere veicoli e colture.`;
      break;
  }

  const parts = [`${where}${head}`];

  // Note contestuali (solo quando aggiungono informazione)
  if (p.vmi !== null && p.vmi > 50 && p.poH < 0.2) {
    parts.push('Riflettività molto alta: attenzione anche a forti precipitazioni.');
  } else if (maxEtm !== null && maxEtm > ETM_SEVERE_THRESHOLD && maxVil < 20) {
    parts.push('Eco molto alto ma contenuto d’acqua basso: possibile temporale in dissipazione.');
  } else if (maxVil > VIL_SEVERE_THRESHOLD && p.risk === 'medium') {
    parts.push('Contenuto d’acqua elevato: la cella può essere organizzandosi.');
  } else if (maxPoh >= 0.8) {
    parts.push('Probabilità di grandine ai massimi della scala POH.');
  }

  return parts.join(' ');
}

/** Etichetta breve di un orizzonte della previsione: "moderato · POH 32%". */
export function horizonLabel(f: Pick<HailForecast, 'risk' | 'poH' | 'vil'>): string {
  const base = RISK_SHORT[f.risk];
  if (f.risk === 'none') return base;
  const poh = Math.round(f.poH * 100);
  if (poh > 0) return `${base} · POH ${poh}%`;
  return `${base} · VIL ${f.vil >= 10 ? Math.round(f.vil) : f.vil.toFixed(1)}`;
}

/**
 * Breve descrizione dell'evoluzione prevista (nowcast): quando tocca il
 * picco di rischio, in quale direzione si spostano le celle, e con quale
 * attendibilità.
 */
export function describeNowcast(
  nc: Pick<HailNowcast, 'forecasts' | 'displacement' | 'baseRisk'>,
  opts: { comune?: string | null } = {},
): string {
  const where = opts.comune ? `A ${opts.comune} ` : '';
  const fs = nc.forecasts;
  if (!fs || fs.length === 0) return 'Nessun dato per la previsione a breve.';

  // Picco di rischio entro l'orizzonte coperto
  let peak: HailForecast | null = null;
  for (const f of fs) {
    if (!peak || RISK_ORDER[f.risk] > RISK_ORDER[peak.risk]) peak = f;
  }

  const d = nc.displacement || ({} as HailNowcast['displacement']);
  const speed = d.kmPer30min || 0;
  const dir = d.degrees !== undefined && d.degrees !== null
    ? ` verso ${cardinalDeg(d.degrees)} (~${Math.round(speed * 2)} km/h)`
    : '';

  const peakRisk = peak ? peak.risk : nc.baseRisk;
  const trackNote = d.confidence !== undefined && d.confidence < 0.3
    ? ' (tracciamento incerto)'
    : '';

  if (!peak || peakRisk === 'none') {
    const baseTxt = nc.baseRisk === 'none'
      ? 'nessuna cella in avvicinamento: condizioni sostanzialmente stabili'
      : 'attività attuale in attenuazione, nessuna nuova cella in avvicinamento';
    return `${where}nelle prossime ore ${baseTxt}.`;
  }

  const at = clockIt(peak.forecastTime);
  const peakTxt =
    peakRisk === 'extreme' ? 'possibile grandine severa'
    : peakRisk === 'high' ? 'possibile grandine di dimensione rilevante'
    : `rischio ${RISK_LONG[peakRisk]}`;

  const rising = RISK_ORDER[peak.risk] > RISK_ORDER[nc.baseRisk];
  const trend = rising ? 'in aumento fino a' : 'con massimo';
  return `${where}nelle prossime ore ${trend} ${peakTxt} intorno alle ${at}; celle in spostamento${dir}${trackNote}.`;
}

/** Gradi (0=N, 90=E, 180=S, 270=W) → punto cardinale italiano. */
export function cardinalDeg(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}

export { clockIt as describeClock };
