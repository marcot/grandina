// ============================================================
// Grandina — Library entry point
// ============================================================

export {
  getLatestPOH,
  getLatestVIL,
  getLatestETM,
  getLatestHRD,
  getLatestVMI,
  getLatestLightning,
  getLatestProduct,
  downloadProduct,
  downloadGeoTIFF,
  downloadProductGeoTIFF,
  geocodeComune,
} from './radar-api.js';

export {
  hailPredict,
  hailPredictZone,
  alertForComune,
  nowcastPredict,
  sampleFrameAt,
} from './predictor.js';

export { detectStorms } from './storms.js';
export type { StormCell, StormLevel, StormSnapshot } from './storms.js';

export {
  runNotify,
  buildNotification,
  sendTelegram,
  sendEmail,
  webAppLink,
  telegramConfigFromEnv,
  smtpConfigFromEnv,
} from './notify.js';
export type { NotificationContent, NotifyOptions, NotifyResult, SmtpConfig, TelegramConfig } from './notify.js';

export {
  RISK_ICONS,
  RISK_SHORT,
  RISK_LONG,
  RISK_ORDER,
  describeHail,
  describeNowcast,
  horizonLabel,
} from './describe.js';
export type { DescribeInput } from './describe.js';

export {
  pohRisk,
  combinedRisk,
  computeConfidence,
  generateWarnings,
  POH_CSI_THRESHOLD,
  POH_DAMAGE_THRESHOLD,
  VIL_UPDRAFT_THRESHOLD,
  VIL_HAIL_THRESHOLD,
  VIL_SEVERE_THRESHOLD,
  VIL_DENSITY_SEVERE_THRESHOLD,
  VIL_DENSITY_SLOW_THRESHOLD,
  ETM_HAIL_THRESHOLD,
  ETM_SEVERE_THRESHOLD,
  VMI_STORM_THRESHOLD,
  VMI_SEVERE_THRESHOLD,
} from './hail-metrics.js';

export type {
  ApiResponse,
  LastProduct,
  DownloadProductResponse,
  HailPrediction,
  HailZonePrediction,
  HailStats,
  AlertColor,
  AlertDetail,
  AlertDay,
  AlertComuneResponse,
  AlertApiResponse,
  WeatherAlert,
  RiskLevel,
  HailProductType,
  RadarProductType,
  HailForecast,
  HailNowcast,
} from './types.js';