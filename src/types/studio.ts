export type PatternMode = 'tile' | 'stagger' | 'crosshatch' | 'center_tile';
export type ContentMode = 'text' | 'logo' | 'both';
export type ExportFormat = 'image/jpeg' | 'image/webp' | 'image/png';
export type ActiveView = 'studio' | 'preview' | 'export' | 'manager';

export type WatermarkGridStyle = 'square' | 'diagonal' | 'lines';
export type FaceZonePreset = 'baby_seated' | 'portrait_upper' | 'center' | 'custom';

export interface WatermarkConfig {
  contentMode: ContentMode;
  text: string;
  subtext: string;
  pattern: PatternMode;
  angle: number; // -60 to 60 degrees
  opacity: number; // 0.05 to 0.90
  fontSize: number; // 14 to 72 (relative to 1000px base width)
  spacingX: number; // 1.0 to 3.5 multiplier
  spacingY: number; // 0.9 to 3.5 multiplier
  color: string; // hex color
  useShadow: boolean;
  useStroke: boolean;
  logoDataUrl: string | null;
  logoScale: number; // 0.5 to 2.2
  showCornerStamp: boolean;
  cornerText: string;
  showPhotoCode: boolean;
  uppercase: boolean;
  fontWeight: 'normal' | 'bold';
  letterSpacing: number; // 0 to 8
  gridEnabled: boolean;
  gridStyle: WatermarkGridStyle;
  gridSpacing: number; // 24 to 160 px relative to base scale
  gridOpacity: number; // 0.05 to 0.70
  gridLineWidth: number; // 0.5 to 4 px
  gridColor: string; // hex color
  avoidFaceEnabled: boolean;
  avoidFacePreset: FaceZonePreset;
  avoidFaceX: number; // 0.1 to 0.9 of image width
  avoidFaceY: number; // 0.1 to 0.9 of image height
  avoidFaceRadiusX: number; // 0.08 to 0.42 of image width
  avoidFaceRadiusY: number; // 0.08 to 0.42 of image height
  avoidFaceFeather: number; // 0 to 1 softness
  avoidFaceClearStrength: number; // 0.3 to 1.0 opacity reduction over face
  avoidFaceApplyToGrid: boolean; // also fade visible grid overlay over face
}

export type AntiAiLevel = 'off' | 'medium' | 'strong' | 'max';
export type ResizeMode = 'maxEdge' | 'width' | 'height' | 'percent' | 'exact';

export interface ProtectionConfig {
  resizeEnabled: boolean; // checkbox toggle for resizing before export
  compressEnabled: boolean; // checkbox toggle for custom image quality/format compression
  resizeMode: ResizeMode;
  maxEdge: number; // 0 means original size, else e.g. 800, 1200, 1400, 1600, 2048
  resizeWidth: number; // target width in px for 'width' or 'exact' modes
  resizeHeight: number; // target height in px for 'height' or 'exact' modes
  resizePercent: number; // 10 to 100 for 'percent' mode
  resizeAllowUpscale: boolean; // false prevents enlarging smaller photos
  quality: number; // 0.40 to 0.95
  format: ExportFormat;
  stripExif: boolean; // always true on canvas export
  antiAiLevel: AntiAiLevel;
  antiAiNoise: boolean; // adversarial pixel perturbation
  antiAiNoiseIntensity: number; // 1 to 18 RGB delta
  antiInpaintGrid: boolean; // harmonic diagonal cross mesh
  antiInpaintIntensity: number; // 0.02 to 0.16
  antiAiMicroDots: boolean; // high-frequency luminance dot matrix
  antiAiDualPolarity: boolean; // dual light/dark edge watermark text
  addProofBorder: boolean;
  clientTrackingEnabled: boolean;
  clientTrackingText: string; // e.g. "Gửi riêng: Chị Lan - 0987***210"
  blockRightClick: boolean;
  blockShortcuts: boolean;
  blurOnFocusLoss: boolean;
  pinCode: string; // empty or 4-6 digits
}

export interface AlbumMeta {
  title: string;
  studioName: string;
  contactInfo: string;
  noteForClient: string;
}

export interface PhotoItem {
  id: string;
  code: string;
  name: string;
  relativeFolder?: string; // e.g. "Le cuoi/Chup gia dinh" (no leading/trailing slash)
  src: string;
  width: number;
  height: number;
  originalSizeBytes?: number;
  selectedForExport: boolean;
  clientPicked: boolean;
  clientNote: string;
  isSample?: boolean;
}

export interface WatermarkPreset {
  id: string;
  name: string;
  description: string;
  isCustom?: boolean;
  watermark: WatermarkConfig;
  protection?: Partial<ProtectionConfig>;
}
