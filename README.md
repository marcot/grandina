# Grandina

Previsione di grandine dai dati radar della Protezione Civile italiana.

Interroga gli endpoint REST della piattaforma [Radar-DPC](https://dpc-radar.protezionecivile.it/), scarica i prodotti radar rilevanti per la grandine (POH, VIL, ETM, VMI), ne estrae i valori alle coordinate fornite e restituisce una valutazione del rischio basata sulla letteratura scientifica. Integra [AllertaMeteo.app](https://allertameteo.app/) per le allerte ufficiali della Protezione Civile e, con il comando `forecast`, traccia le celle convettive sui frame VIL storici per un nowcasting fino a 4 ore.

## Installazione

```bash
npm install
npm run build
```

## CLI

### Previsione grandine

Query per coordinate geografiche:

```bash
node dist/cli.js hail --lat 45.4642 --lon 9.1900 --radius 10
```

Query per comune (usa le coordinate del comune):

```bash
node dist/cli.js hail --comune Milano --radius 10
```

Il nome viene geocodificato con Nominatim (OSM). Con `--comune` il comando
stampa anche su stderr l'allerta meteo ufficiale corrente del comune
(`Weather alert: verde`); il risultato (JSON o `--format text`) va su stdout.

Il risultato JSON include ora anche un campo `description` con una breve descrizione in italiano del rischio e un campo `label` per le scadenze del nowcasting.

### Stato allerta meteo

```bash
node dist/cli.js alert --comune Milano
node dist/cli.js alert --comune Torri di Quartesolo
```

Riporta l'allerta odierna e di domani per categoria (idraulico, temporali,
idrogeologico) più `worstColor`. Supporta nomi di comune multi-parola senza
virgolette:

```bash
node dist/cli.js alert --comune Torri di Quartesolo
```

### Output

JSON strutturato su stdout (default) o testo leggibile con `--format text`.
I messaggi di avanzamento e di stato vanno su stderr, quindi
`node dist/cli.js hail … 2>/dev/null` restituisce solo il risultato pulito:

- **hail**: rischio, confidenza, valori POH/VIL/ETM/VMI (null quando il
  prodotto non copre la zona), statistiche della zona (min/max/mean sui
  campioni nel raggio), descrizione in italiano del rischio
- **alert**: allerta odierna e domani per categoria (idraulico, temporali,
  idrogeologico)
- **forecast**: rischio di base, spostamento della cella e previsioni a
  scadenze di 10 min da 0 a 240 min

```bash
node dist/cli.js hail --lat 45.46 --lon 9.19 --radius 5 --format text
```

### Nowcasting (previsione 0-240 min)

Traccia le celle convettive dai frame VIL storici (a 30 min di distanza) e
ne estrapola la posizione negli orizzonti futuri; l'output include lo
spostamento della cella (`kmPer30min`, direzione, confidenza) e per ogni
scadenza il rischio previsto, il valore VIL e una descrizione. Default:
`--radius 50`, `--hours 1` (max 4).

```bash
node dist/cli.js forecast --lat 45.46 --lon 9.19 --radius 20 --hours 4
```

### Notifiche (Telegram + Email)

Invia un messaggio di allerta grandine tramite i canali configurati, con
descrizione in italiano, icone di rischio e link deep-link alla web app.

```bash
# Notifica per un comune
node dist/cli.js notify --comune Milano --min-risk high --channels telegram,email

# Notifica per coordinate
node dist/cli.js notify --lat 45.46 --lon 9.19 --radius 10 --min-risk medium

# Dry-run: stampa il messaggio senza inviarlo
node dist/cli.js notify --comune Milano --dry-run --base-url https://grandina.example.com
```

Opzioni `notify`:

- `--lat` / `--lon`: coordinate del punto da controllare
- `--comune`: nome del comune (geocodifica automatica)
- `--radius`: raggio in km (default: 10)
- `--min-risk`: soglia minima per l'invio (low, medium, high, extreme — default: medium)
- `--channels`: canali da usare (`telegram`, `email`; se omesso, tutti quelli configurati)
- `--no-nowcast`: non allegare la previsione a breve termine (0-4h)
- `--dry-run`: stampa il messaggio senza inviarlo
- `--base-url`: URL base della web app per il link deep-link (default: `https://grandina.dotmark.it`)

**Variabili d'ambiente richieste:**

| Variabile | Descrizione |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Token del bot Telegram |
| `TELEGRAM_CHAT_ID` | ID chat/gruppo Telegram |
| `SMTP_HOST` | Host del server SMTP |
| `SMTP_PORT` | Porta SMTP (default: 587) |
| `SMTP_USER` | Utente SMTP |
| `SMTP_PASS` | Password SMTP |
| `EMAIL_FROM` | Mittente (default: valore di SMTP_USER) |
| `EMAIL_TO` | Destinatari, separati da virgola |
| `GRANDINA_BASE_URL` | URL base della web app nel link (default: `https://grandina.dotmark.it`) |

Esempio di esecuzione come cron job (es. ogni 30 min su Coolify):

```bash
node dist/cli.js notify --comune Milano --min-risk high --channels telegram --dry-run
```

## Libreria

```ts
import { hailPredict, hailPredictZone, alertForComune, detectStorms, runNotify, sampleFrameAt } from 'grandina';
import { describeHail, describeNowcast, horizonLabel, RISK_ICONS, RISK_SHORT } from 'grandina';

// Previsione per coordinate (punto singolo)
const pred = await hailPredict(45.4642, 9.1900);
console.log(pred.description); // "A … nelle prossime ore …"

// Previsione su una zona circolare di raggio km
const zone = await hailPredictZone(45.4642, 9.1900, 10);
console.log(zone.description); // Descrizione italiana con metriche

// Allerta per comune
const alert = await alertForComune('Milano');

// Celle convettive (poligoni VIL ≥ 20)
const storms = await detectStorms(); // → { timestamp, count, cells: [{ level, maxVil, polygon: [[lat,lon], …] }] }

// Nowcasting a 4 ore
const nc = await nowcastPredict(lat, lon, 10, [10,20,30,40,50,60,70,80,90,100,110,120], 4, 'Milano');

// Notifica via Telegram + Email
const res = await runNotify({ zone, alert, nowcast: nc, minRisk: 'high', dryRun: false });

// Campiona un valore radar da un frame in memoria
const val = sampleFrameAt(frame, 45.46, 9.19);
```

## Web server

Serve la mappa interattiva (mappa Leaflet con overlay radar POH/VIL/ETM/VMI, celle convettive e pannello di rischio grandine) e l'API JSON:

```bash
npm run build
PORT=3000 node dist/server.js     # oppure: npm run serve
```

Sito: `https://grandina.dotmark.it` (deploy Coolify, repo `marcot/grandina`).

| Endpoint | Descrizione |
|---|---|
| `GET /health` | Stato server + versione |
| `GET /api/meta` | Geografia radar + configurazione display prodotti, **icone/label rischi** (`risk: { icons, labels }`) |
| `GET /api/products` | Timestamp degli ultimi prodotti (POH/VIL/ETM/VMI) |
| `GET /api/radar/:type` | Overlay PNG (1 km/px, EPSG:3857) dell'ultimo prodotto |
| `GET /api/zone?lat&lon&radius&comune` | Previsione su zona (`hailPredictZone`, raggio 1-200 km, `comune` opzionale per descrizione) |
| `GET /api/hail?lat&lon&comune` | Previsione punto singolo (`hailPredict`) |
| `GET /api/nowcast?lat&lon&radius&hours&comune` | Nowcasting 0-240 min (hours: 1, 2, 3 o 4; radius def. 50; `comune` opzionale) |
| `GET /api/storms` | Celle convettive sul frame VIL più recente (`detectStorms`, cache 5 min) — poligoni lat/lon con livello, VIL, POH, ETM al centroide |
| `GET /api/alert?comune` | AllertaMeteo per comune (cache 60 s) |
| `GET /api/geocode?q` | Geocodifica comune → lat/lon |
| `GET /api/geocode/reverse?lat&lon` | Inverso: lat/lon → comune (Nominatim) |

### Deep linking da notifiche

L'URL deep-link per reindirizzare l'utente direttamente alla zona di interesse:

```
https://grandina.dotmark.it/?lat=45.4642&lon=9.1900&radius=10
```

Il parametro `radius` è opzionale (default 10 km). La mappa centra il punto e attiva automaticamente il pannello con la previsione.

Note:

- Cache dei frame: i raster scaricati vengono tenuti in memoria 10 min (prodotti recenti) e 40 min (storia VIL per il nowcast); un nuovo download avviene solo quando cambia il timestamp del prodotto (ciclo ~5 min).
- L'overlay è un PNG in proiezione Web Mercator (righe a y costante): l'allineamento con le tile OSM è esatto, il warp dall'elica radar (TM custom) è fatto lato server su griglia di controllo a 8 px.
- L'opacità dell'overlay cresce con l'intensità (alpha ∝ valore^0.75): gli echi deboli restano quasi trasparenti, quelli forti pieni. La legenda riflette la stessa rampa.
- I valori ETM nei raster sono in **metri**: l'overlay e l'interfaccia li mostrano in km.
- **Celle convettive**: il layer "⛈ Celle" (toggle nella barra dei prodotti) mostra i poligoni delle celle con VIL ≥ 20 kg/m², colorati per intensità: giallo (convettivo), arancione (forte), rosso (severo). Tooltip al passaggio del mouse: VIL, POH, ETM, area.
- Geolocalizzazione: al caricamento il sito chiede la posizione (bottone GPS nella riga di ricerca); una volta autorizzata, centra la mappa sull'utente, segna la posizione con un marker pulsante e apre il pannello del comune corrispondente. Il GPS è opzionale: se rifiutato o assente, la mappa parte sull'Italia e la ricerca per comune funziona come da sempre.

## API Radar-DPC

- Base: `https://radar-api.protezionecivile.it/`
- Richiede header `Origin: https://radar.protezionecivile.it`
- Prodotti per grandine: POH, VIL, ETM, HRD, VMI, LTG
- Documentazione: https://dpc-radar.readthedocs.io/

## Soglie scientifiche

| Metrica | Soglia | Significato |
|---|---|---|
| POH ≥ 0.60 | CSI massimo | Morel & Joss 2004 |
| POH ≥ 0.80 | Match danni assicurativi | |
| VIL > 40 kg/m² | Forte rischio grandine | |
| VIL > 50 kg/m² | Grandine severa | |
| ETM > 10 km | Indicatore grandine | |
| ETM > 12 km | Grandine severa | |
| VMI > 45 dBZ | Forti temporali | |
| VMI > 50 dBZ | Possibile grandine severa | |

## Risorse

Stato dello sviluppo, architettura e note di deploy: [DEVLOG.md](./DEVLOG.md).
