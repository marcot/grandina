// ============================================================
// Rilevamento celle convettive (nubi cumuliformi) per la mappa
// ============================================================
// Soglia il frame VIL più recente (VIL ≥ 20 kg/m² = updraft in grado di
// sostenere strutture convettive profonde), raggruppa i pixel in celle
// (flood fill 8-connesso) e restituisce per ciascuna: livello di
// intensità, VIL max/media, area, e un poligono semplificato (convex hull
// + RDP) in lat/lon pronto per il rendering Leaflet.
// I valori POH/VMI/ETM al centroide arricchiscono il tooltip: indicano
// quanta di quella convezione ha probabilità di produrre grandine.

import { loadRadarFrame, sampleFrameAt, type RadarFrame } from './predictor.js';
import { radarMetersToLonLat, RADAR_PIXEL_M, RADAR_TIE } from './web/projection.js';
import {
  VIL_HAIL_THRESHOLD,
  VIL_SEVERE_THRESHOLD,
  VIL_UPDRAFT_THRESHOLD,
} from './hail-metrics.js';

export type StormLevel = 'convective' | 'strong' | 'severe';

export interface StormCell {
  level: StormLevel;
  maxVil: number; // kg/m²
  meanVil: number; // kg/m²
  areaKm2: number; // ≈ numero di pixel
  centroid: { lat: number; lon: number };
  maxPoh: number | null; // POH (0-1) al centroide
  maxVmi: number | null; // dBZ al centroide
  etm: number | null; // km al centroide (raster in metri)
  polygon: [number, number][]; // [lat, lon] semplificato
}

export interface StormSnapshot {
  timestamp: number; // epoch ms del frame VIL
  count: number;
  cells: StormCell[]; // ordinate per maxVil decrescente
}

// ---- Geometria 2D: convex hull (monotone chain) + RDP ----

type Pt = { x: number; y: number };

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Andrew monotone chain. Input: punti grezzi della cella (m). */
function convexHull(pts: Pt[]): Pt[] {
  if (pts.length < 3) return pts.slice();
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointSegDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ramer–Douglas–Peucker: riduce il hull a tolleranza (m). */
function rdp(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const first = pts[0];
  const last = pts[pts.length - 1];
  let maxD = -1;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointSegDist(pts[i], first, last);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > tol) {
    const left = rdp(pts.slice(0, idx + 1), tol);
    const right = rdp(pts.slice(idx), tol);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/** Uniforme thinning se il punto resta oltre il cap. */
function capPoints(pts: Pt[], max: number): Pt[] {
  if (pts.length <= max) return pts;
  const out: Pt[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < max; i++) {
    const p = pts[Math.floor((i * (pts.length - 1)) / (max - 1))];
    const key = `${p.x.toFixed(0)}:${p.y.toFixed(0)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}

// ---- Rilevamento ----

const MIN_AREA_PX = 5; // sotto: rumore, non una cella
const MAX_CELLS = 60; // payload bounded
const HULL_RDP_TOL_M = 400;
const MAX_HULL_POINTS = 48;
const CACHE_TTL_MS = 5 * 60 * 1000;

const stormCache = new Map<string, { at: number; snap: StormSnapshot }>();

/** Center pixel (col,row) → radar projected meters. */
function pixelCenterMeters(col: number, row: number): [number, number] {
  return [
    RADAR_TIE.eastingM + (col + 0.5) * RADAR_PIXEL_M,
    RADAR_TIE.northingM - (row + 0.5) * RADAR_PIXEL_M,
  ];
}

function levelFor(maxVil: number): StormLevel {
  if (maxVil >= VIL_SEVERE_THRESHOLD) return 'severe';
  if (maxVil >= VIL_HAIL_THRESHOLD) return 'strong';
  return 'convective';
}

const round5 = (v: number) => Math.round(v * 100000) / 100000;

/**
 * Rileva le celle convettive sul frame VIL più recente.
 * Cache: un snapshot per timestamp VIL (TTL 5 min, come i prodotti).
 */
export async function detectStorms(): Promise<StormSnapshot | null> {
  const vilFrame = await loadRadarFrame('VIL');
  if (!vilFrame) return null;

  const cached = stormCache.get(String(vilFrame.timestamp));
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.snap;

  // Frame accessori per il centroide (già in cache se il web li ha usati)
  const [pohFrame, vmiFrame, etmFrame] = await Promise.all([
    loadRadarFrame('POH'),
    loadRadarFrame('VMI'),
    loadRadarFrame('ETM'),
  ]);

  const data = vilFrame.data;
  const rows = vilFrame.height;
  const cols = vilFrame.width;
  const visited = new Uint8Array(rows * cols);
  const cells: StormCell[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const idx = row * cols + col;
      if (visited[idx]) continue;
      const seed = data[idx];
      if (!(seed >= VIL_UPDRAFT_THRESHOLD) || seed <= -9000) continue;

      // Flood fill 8-connesso
      const stack: number[] = [idx];
      visited[idx] = 1;
      const pixels: number[] = [];
      let sumVil = 0;
      let maxVil = 0;

      while (stack.length > 0) {
        const i = stack.pop()!;
        const r = (i / cols) | 0;
        const c = i - r * cols;
        const val = data[i];
        if (val >= VIL_UPDRAFT_THRESHOLD && val > -9000) {
          pixels.push(i);
          sumVil += val;
          if (val > maxVil) maxVil = val;
        }
        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr;
          if (nr < 0 || nr >= rows) continue;
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nc = c + dc;
            if (nc < 0 || nc >= cols) continue;
            const ni = nr * cols + nc;
            if (!visited[ni]) {
              visited[ni] = 1;
              stack.push(ni);
            }
          }
        }
      }

      if (pixels.length < MIN_AREA_PX) continue;

      // Centroide (m) e hull
      let sumX = 0;
      let sumY = 0;
      for (const i of pixels) {
        const r = (i / cols) | 0;
        const c = i - r * cols;
        const [x, y] = pixelCenterMeters(c, r);
        sumX += x;
        sumY += y;
      }
      const cx = sumX / pixels.length;
      const cy = sumY / pixels.length;
      const { lat: centLat, lon: centLon } = radarMetersToLonLat(cx, cy);

      const hullPts: Pt[] = pixels.map((i) => {
        const r = (i / cols) | 0;
        const c = i - r * cols;
        const [x, y] = pixelCenterMeters(c, r);
        return { x, y };
      });
      let outline = convexHull(hullPts);
      outline = rdp(outline, HULL_RDP_TOL_M);
      outline = capPoints(outline, MAX_HULL_POINTS);
      const polygon: [number, number][] = outline.map((p) => {
        const { lat, lon } = radarMetersToLonLat(p.x, p.y);
        return [round5(lat), round5(lon)];
      });

      const maxPoh = sampleFrameAt(pohFrame, centLat, centLon);
      const maxVmi = sampleFrameAt(vmiFrame, centLat, centLon);
      const etmM = sampleFrameAt(etmFrame as RadarFrame | null, centLat, centLon);

      cells.push({
        level: levelFor(maxVil),
        maxVil: Math.round(maxVil * 10) / 10,
        meanVil: Math.round((sumVil / pixels.length) * 10) / 10,
        areaKm2: pixels.length,
        centroid: { lat: round5(centLat), lon: round5(centLon) },
        maxPoh: maxPoh !== null ? Math.round(maxPoh * 1000) / 1000 : null,
        maxVmi: maxVmi !== null ? Math.round(maxVmi * 10) / 10 : null,
        etm: etmM !== null ? Math.round((etmM / 1000) * 10) / 10 : null,
        polygon,
      });
    }
  }

  cells.sort((a, b) => b.maxVil - a.maxVil);
  const kept = cells.slice(0, MAX_CELLS);
  const snap: StormSnapshot = {
    timestamp: vilFrame.timestamp,
    count: kept.length,
    cells: kept,
  };
  stormCache.set(String(vilFrame.timestamp), { at: Date.now(), snap });
  for (const [k, v] of stormCache) {
    if (Date.now() - v.at > CACHE_TTL_MS) stormCache.delete(k);
  }
  return snap;
}
