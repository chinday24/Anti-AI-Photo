import type {
  ExportFormat,
  PhotoItem,
  ProtectionConfig,
  WatermarkConfig,
} from '../types/studio';

const staticImageCache = new Map<string, HTMLImageElement>();
const exportCanvasPool: HTMLCanvasElement[] = [];
const microDotPatternCache = new Map<string, HTMLCanvasElement>();

function acquireExportCanvas(): HTMLCanvasElement {
  return exportCanvasPool.pop() ?? document.createElement('canvas');
}

function releaseExportCanvas(canvas: HTMLCanvasElement): void {
  if (exportCanvasPool.length < 8) {
    exportCanvasPool.push(canvas);
  } else {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function clearImageCaches(): void {
  staticImageCache.clear();
  microDotPatternCache.clear();
  while (exportCanvasPool.length > 0) {
    const c = exportCanvasPool.pop()!;
    c.width = 0;
    c.height = 0;
  }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  // Never pin blob: URLs in RAM — prevents gigabyte leaks during 500-1200 photo batches
  const isCacheable = !src.startsWith('blob:');
  if (isCacheable) {
    const cached = staticImageCache.get(src);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      return Promise.resolve(cached);
    }
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => {
      if (isCacheable) {
        // Keep logo/sample cache bounded
        if (staticImageCache.size > 24) {
          const firstKey = staticImageCache.keys().next().value;
          if (firstKey) staticImageCache.delete(firstKey);
        }
        staticImageCache.set(src, img);
      }
      resolve(img);
    };
    img.onerror = () => reject(new Error('Không thể tải ảnh: ' + src));
    img.src = src;
  });
}

async function loadDrawableImage(
  src: string,
  targetFn: (natW: number, natH: number) => {
    width: number;
    height: number;
    crop: boolean;
  }
): Promise<{
  source: HTMLImageElement | ImageBitmap;
  width: number;
  height: number;
  close: () => void;
}> {
  if (src.startsWith('blob:') && typeof createImageBitmap === 'function') {
    try {
      const res = await fetch(src);
      const rawBlob = await res.blob();
      const firstBitmap = await createImageBitmap(rawBlob);
      const natW = firstBitmap.width;
      const natH = firstBitmap.height;
      const target = targetFn(natW, natH);
      if (
        !target.crop &&
        target.width < natW &&
        target.height < natH
      ) {
        firstBitmap.close();
        const scaled = await createImageBitmap(rawBlob, {
          resizeWidth: target.width,
          resizeHeight: target.height,
          resizeQuality: 'medium',
        });
        return {
          source: scaled,
          width: scaled.width,
          height: scaled.height,
          close: () => scaled.close(),
        };
      }
      return {
        source: firstBitmap,
        width: natW,
        height: natH,
        close: () => firstBitmap.close(),
      };
    } catch {
      // Fall back to standard Image element
    }
  }

  const img = await loadImage(src);
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    close: () => {},
  };
}

function getMicroDotTile(dotStep: number, dotAlpha: number): HTMLCanvasElement {
  const key = `${dotStep}_${Math.round(dotAlpha * 1000)}`;
  const existing = microDotPatternCache.get(key);
  if (existing) return existing;

  const tile = document.createElement('canvas');
  const size = dotStep * 2;
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (tctx) {
    const dotSize = Math.max(1.2, (dotStep / 14) * 1.4);
    const half = dotStep >> 1;
    tctx.fillStyle = `rgba(255,255,255,${dotAlpha})`;
    tctx.fillRect(half, half, dotSize, dotSize);
    tctx.fillRect(dotStep + half, dotStep + half, dotSize, dotSize);
    tctx.fillStyle = `rgba(0,0,0,${dotAlpha})`;
    tctx.fillRect(dotStep + half, half, dotSize, dotSize);
    tctx.fillRect(half, dotStep + half, dotSize, dotSize);
  }
  if (microDotPatternCache.size > 16) {
    const first = microDotPatternCache.keys().next().value;
    if (first) microDotPatternCache.delete(first);
  }
  microDotPatternCache.set(key, tile);
  return tile;
}

function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
  stroke: boolean
) {
  if (!text) return;
  if (letterSpacing <= 0) {
    if (stroke) ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
    return;
  }

  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth =
    widths.reduce((sum, w) => sum + w, 0) + letterSpacing * (chars.length - 1);

  let cursor = x - totalWidth / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    if (stroke) ctx.strokeText(chars[i], cursor, y);
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + letterSpacing;
  }
  ctx.textAlign = prevAlign;
}

function measureSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  letterSpacing: number
): number {
  if (!text) return 0;
  if (letterSpacing <= 0) return ctx.measureText(text).width;
  const chars = Array.from(text);
  return (
    chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0) +
    letterSpacing * (chars.length - 1)
  );
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(normalized, 16);
  if (Number.isNaN(num)) return `rgba(255, 255, 255, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isDarkColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(normalized, 16);
  if (Number.isNaN(num)) return false;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance < 128;
}

export function getOutputDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxEdge: number
): { width: number; height: number } {
  if (!maxEdge || maxEdge <= 0) {
    return { width: naturalWidth, height: naturalHeight };
  }
  const longest = Math.max(naturalWidth, naturalHeight);
  if (longest <= maxEdge) {
    return { width: naturalWidth, height: naturalHeight };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

export function computeResizeDimensions(
  naturalWidth: number,
  naturalHeight: number,
  protection: ProtectionConfig,
  overrideMaxEdge?: number
): { width: number; height: number; crop: boolean } {
  if (!naturalWidth || !naturalHeight) {
    return { width: 0, height: 0, crop: false };
  }

  if (overrideMaxEdge !== undefined) {
    const out = getOutputDimensions(naturalWidth, naturalHeight, overrideMaxEdge);
    return { ...out, crop: false };
  }

  if (protection.resizeEnabled === false) {
    return { width: naturalWidth, height: naturalHeight, crop: false };
  }

  const mode = protection.resizeMode || 'maxEdge';
  const allowUpscale = Boolean(protection.resizeAllowUpscale);

  if (mode === 'width') {
    const targetW = Math.max(16, Math.round(protection.resizeWidth || 0));
    if (!protection.resizeWidth || protection.resizeWidth <= 0) {
      return { width: naturalWidth, height: naturalHeight, crop: false };
    }
    const rawScale = targetW / naturalWidth;
    const scale = allowUpscale ? rawScale : Math.min(1, rawScale);
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      crop: false,
    };
  }

  if (mode === 'height') {
    const targetH = Math.max(16, Math.round(protection.resizeHeight || 0));
    if (!protection.resizeHeight || protection.resizeHeight <= 0) {
      return { width: naturalWidth, height: naturalHeight, crop: false };
    }
    const rawScale = targetH / naturalHeight;
    const scale = allowUpscale ? rawScale : Math.min(1, rawScale);
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      crop: false,
    };
  }

  if (mode === 'percent') {
    const pct = Math.max(1, Math.min(200, protection.resizePercent || 100));
    const scale = allowUpscale ? pct / 100 : Math.min(1, pct / 100);
    return {
      width: Math.max(1, Math.round(naturalWidth * scale)),
      height: Math.max(1, Math.round(naturalHeight * scale)),
      crop: false,
    };
  }

  if (mode === 'exact') {
    const w = Math.max(16, Math.round(protection.resizeWidth || naturalWidth));
    const h = Math.max(16, Math.round(protection.resizeHeight || naturalHeight));
    return { width: w, height: h, crop: true };
  }

  // Default: maxEdge
  const maxEdge = protection.maxEdge || 0;
  if (maxEdge <= 0) {
    return { width: naturalWidth, height: naturalHeight, crop: false };
  }
  const longest = Math.max(naturalWidth, naturalHeight);
  const rawScale = maxEdge / longest;
  const scale = allowUpscale ? rawScale : Math.min(1, rawScale);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
    crop: false,
  };
}

export function formatResizeSummary(protection: ProtectionConfig): string {
  if (protection.resizeEnabled === false) {
    return 'Kích thước gốc';
  }
  const mode = protection.resizeMode || 'maxEdge';
  if (mode === 'width') {
    return protection.resizeWidth > 0
      ? `Rộng ${Math.round(protection.resizeWidth)}px`
      : 'Kích thước gốc';
  }
  if (mode === 'height') {
    return protection.resizeHeight > 0
      ? `Cao ${Math.round(protection.resizeHeight)}px`
      : 'Kích thước gốc';
  }
  if (mode === 'percent') {
    return `Tỉ lệ ${Math.round(protection.resizePercent || 100)}%`;
  }
  if (mode === 'exact') {
    return `Cố định ${Math.round(protection.resizeWidth || 0)}×${Math.round(protection.resizeHeight || 0)}px`;
  }
  return protection.maxEdge > 0 ? `Max ${protection.maxEdge}px` : 'Kích thước gốc';
}

export function formatQualitySummary(protection: ProtectionConfig): string {
  const fmt =
    protection.format === 'image/webp'
      ? 'WebP'
      : protection.format === 'image/png'
        ? 'PNG'
        : 'JPEG';
  if (protection.format === 'image/png') return `${fmt} (không nén)`;
  if (protection.compressEnabled === false) return `${fmt} gốc (95%)`;
  return `${fmt} ${Math.round((protection.quality || 0.78) * 100)}%`;
}

export interface RenderOptions {
  watermark: WatermarkConfig;
  protection: ProtectionConfig;
  photoCode: string;
  targetMaxEdge?: number; // override for preview vs export
  skipWatermark?: boolean; // used for Before side of comparison slider
}

export async function renderProtectedCanvas(
  canvas: HTMLCanvasElement,
  photoSrc: string,
  options: RenderOptions
): Promise<{ width: number; height: number }> {
  const drawable = await loadDrawableImage(photoSrc, (natW, natH) =>
    computeResizeDimensions(natW, natH, options.protection, options.targetMaxEdge)
  );
  try {
    const logoImg =
      options.watermark.logoDataUrl &&
      (options.watermark.contentMode === 'logo' ||
        options.watermark.contentMode === 'both')
        ? await loadImage(options.watermark.logoDataUrl).catch(() => null)
        : null;

    const { width: imgW, height: imgH, crop } = computeResizeDimensions(
      drawable.width,
      drawable.height,
      options.protection,
      options.targetMaxEdge
    );

    const borderPad = options.protection.addProofBorder
      ? Math.max(18, Math.round(Math.min(imgW, imgH) * 0.032))
      : 0;
    const footerExtra = options.protection.addProofBorder
      ? Math.max(30, Math.round(borderPad * 1.15))
      : 0;

    const outW = imgW + borderPad * 2;
    const outH = imgH + borderPad * 2 + footerExtra;

    canvas.width = outW;
    canvas.height = outH;

    const needsPixelRead =
      !options.skipWatermark &&
      options.protection.antiAiNoise &&
      options.protection.antiAiNoiseIntensity > 0;
    const ctx = canvas.getContext('2d', {
      willReadFrequently: needsPixelRead,
    });
    if (!ctx) return { width: outW, height: outH };

    ctx.clearRect(0, 0, outW, outH);

    // Proof border background
    if (borderPad > 0) {
      ctx.fillStyle = options.skipWatermark ? '#18181b' : '#0f0f11';
      ctx.fillRect(0, 0, outW, outH);
    }

    // Draw base image (EXIF stripped implicitly by canvas re-encoding)
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (crop) {
      // Center-crop cover so exact W×H photos never stretch or distort faces
      const srcRatio = drawable.width / drawable.height;
      const dstRatio = imgW / imgH;
      let sx = 0;
      let sy = 0;
      let sw = drawable.width;
      let sh = drawable.height;
      if (srcRatio > dstRatio) {
        sw = Math.round(drawable.height * dstRatio);
        sx = Math.round((drawable.width - sw) / 2);
      } else if (srcRatio < dstRatio) {
        sh = Math.round(drawable.width / dstRatio);
        sy = Math.round((drawable.height - sh) / 2);
      }
      ctx.drawImage(drawable.source, sx, sy, sw, sh, borderPad, borderPad, imgW, imgH);
    } else {
      ctx.drawImage(drawable.source, borderPad, borderPad, imgW, imgH);
    }

    if (options.skipWatermark) {
      return { width: outW, height: outH };
    }

    const wm = options.watermark;
    const prot = options.protection;
    const baseScale = Math.min(imgW, imgH) / 900;
    const fontSize = Math.max(11, Math.round(wm.fontSize * baseScale));
    const subFontSize = Math.max(8, Math.round(fontSize * 0.44));
    const letterSpacing = wm.letterSpacing * baseScale;
    const subLetterSpacing = Math.max(1, letterSpacing * 0.65);

    const mainText = wm.uppercase ? wm.text.toUpperCase() : wm.text;
    const subText = wm.uppercase ? wm.subtext.toUpperCase() : wm.subtext;
    const trackingLine =
      prot.clientTrackingEnabled && prot.clientTrackingText.trim()
        ? wm.uppercase
          ? prot.clientTrackingText.trim().toUpperCase()
          : prot.clientTrackingText.trim()
        : '';

    const showText =
      (wm.contentMode === 'text' || wm.contentMode === 'both') &&
      (mainText.trim().length > 0 || subText.trim().length > 0);
    const showLogo =
      Boolean(logoImg) &&
      (wm.contentMode === 'logo' || wm.contentMode === 'both');

    // Clip watermark layers strictly inside image area
    ctx.save();
    ctx.beginPath();
    ctx.rect(borderPad, borderPad, imgW, imgH);
    ctx.clip();

    // 0. Fast Anti-AI adversarial RGB micro-perturbation (no per-pixel div/mod!)
    if (needsPixelRead) {
      try {
        const imageData = ctx.getImageData(borderPad, borderPad, imgW, imgH);
        const data = imageData.data;
        const amp = Math.max(1, Math.min(20, prot.antiAiNoiseIntensity));
        const scaleR = amp * 1.45 * (1 / 255);
        const waveBias = amp * 0.25;
        let seed = 2166136261;
        for (let i = 0; i < options.photoCode.length; i++) {
          seed ^= options.photoCode.charCodeAt(i);
          seed = Math.imul(seed, 16777619);
        }
        if (seed === 0) seed = 2463534242;

        let idx = 0;
        for (let y = 0; y < imgH; y++) {
          const yMod = y & 3;
          for (let x = 0; x < imgW; x++, idx += 4) {
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            const n = ((seed & 255) - 127.5) * scaleR;
            const wave = ((x + yMod) & 3) === 0 ? waveBias : -waveBias;

            const r = data[idx] + n + wave;
            const g = data[idx + 1] - n * 0.6;
            const b = data[idx + 2] + n * 0.85 - wave;

            data[idx] = r < 0 ? 0 : r > 255 ? 255 : r;
            data[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
            data[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
          }
        }
        ctx.putImageData(imageData, borderPad, borderPad);
      } catch {
        // Ignore if canvas is tainted by cross-origin image
      }
    }

    // 1. Fast cached Anti-AI high-frequency micro-dot pattern (1 draw call!)
    if (prot.antiAiMicroDots) {
      const dotStep = Math.max(10, Math.round(14 * baseScale));
      const dotAlpha = Math.max(0.035, Math.min(0.16, prot.antiInpaintIntensity * 1.25));
      const tile = getMicroDotTile(dotStep, dotAlpha);
      const pattern = ctx.createPattern(tile, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.translate(borderPad, borderPad);
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, imgW, imgH);
        ctx.restore();
      }
    }

  // 2. Optional subtle anti-AI-inpaint harmonic diagonal security mesh
  if (prot.antiInpaintGrid) {
    const gridAlpha = Math.max(0.018, Math.min(0.18, prot.antiInpaintIntensity));
    const step = Math.max(18, Math.round(28 * baseScale));
    ctx.save();
    ctx.strokeStyle = isDarkColor(wm.color)
      ? `rgba(0,0,0,${gridAlpha})`
      : `rgba(255,255,255,${gridAlpha})`;
    ctx.lineWidth = Math.max(0.75, 0.9 * baseScale);
    const diag = Math.hypot(imgW, imgH);
    ctx.translate(borderPad + imgW / 2, borderPad + imgH / 2);
    ctx.rotate((wm.angle * Math.PI) / 180);
    ctx.beginPath();
    for (let x = -diag; x <= diag; x += step) {
      ctx.moveTo(x, -diag);
      ctx.lineTo(x, diag);
    }
    ctx.stroke();

    // Faint counter lines for harder inpainting removal
    ctx.strokeStyle = isDarkColor(wm.color)
      ? `rgba(255,255,255,${gridAlpha * 0.7})`
      : `rgba(0,0,0,${gridAlpha * 0.7})`;
    ctx.beginPath();
    for (let y = -diag; y <= diag; y += step * 2) {
      ctx.moveTo(-diag, y);
      ctx.lineTo(diag, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Helper that paints visible grid + diagonal watermark onto any target context
  const paintOverlayOnContext = (
    oCtx: CanvasRenderingContext2D,
    offX: number,
    offY: number,
    includeGrid: boolean
  ) => {
    if (includeGrid && wm.gridEnabled) {
      const gStep = Math.max(16, Math.round((wm.gridSpacing || 64) * baseScale));
      const gAlpha = Math.max(0.04, Math.min(0.85, wm.gridOpacity ?? 0.2));
      const gWidth = Math.max(0.5, (wm.gridLineWidth || 1) * baseScale);
      const hex = wm.gridColor || wm.color || '#FFFFFF';
      const cleanHex = hex.replace('#', '');
      const parsedNum = parseInt(
        cleanHex.length === 3
          ? cleanHex
              .split('')
              .map((c) => c + c)
              .join('')
          : cleanHex,
        16
      );
      const gr = Number.isFinite(parsedNum) ? (parsedNum >> 16) & 255 : 255;
      const gg = Number.isFinite(parsedNum) ? (parsedNum >> 8) & 255 : 255;
      const gb = Number.isFinite(parsedNum) ? parsedNum & 255 : 255;

      oCtx.save();
      oCtx.strokeStyle = `rgba(${gr},${gg},${gb},${gAlpha})`;
      oCtx.lineWidth = gWidth;
      oCtx.beginPath();

      if (wm.gridStyle === 'square') {
        const endX = offX + imgW;
        const endY = offY + imgH;
        for (let x = offX + gStep; x < endX; x += gStep) {
          oCtx.moveTo(x, offY);
          oCtx.lineTo(x, endY);
        }
        for (let y = offY + gStep; y < endY; y += gStep) {
          oCtx.moveTo(offX, y);
          oCtx.lineTo(endX, y);
        }
      } else {
        const diag = Math.hypot(imgW, imgH);
        oCtx.translate(offX + imgW / 2, offY + imgH / 2);
        oCtx.rotate((wm.angle * Math.PI) / 180);
        for (let x = -diag; x <= diag; x += gStep) {
          oCtx.moveTo(x, -diag);
          oCtx.lineTo(x, diag);
        }
        if (wm.gridStyle !== 'lines') {
          for (let y = -diag; y <= diag; y += gStep) {
            oCtx.moveTo(-diag, y);
            oCtx.lineTo(diag, y);
          }
        }
      }

      oCtx.stroke();
      oCtx.restore();
    }
  };

  // Draw visible grid directly when not masking face or when grid shouldn't be masked
  const maskGrid = Boolean(wm.avoidFaceEnabled && wm.avoidFaceApplyToGrid !== false);
  if (!maskGrid) {
    paintOverlayOnContext(ctx, borderPad, borderPad, true);
  }

  // Helper to stamp one watermark unit at (0, 0) in local coords
  const drawStampUnit = (
    scaleMultiplier: number,
    opacityValue: number,
    isAlternateRow: boolean
  ) => {
    ctx.save();
    ctx.scale(scaleMultiplier, scaleMultiplier);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const contrastIsLightText = !isDarkColor(wm.color);
    const fill = hexToRgba(wm.color, opacityValue);
    const useOutline = wm.useStroke || prot.antiAiDualPolarity;
    const strokeColor = contrastIsLightText
      ? `rgba(0, 0, 0, ${Math.min(0.7, opacityValue * (prot.antiAiDualPolarity ? 0.9 : 0.8))})`
      : `rgba(255, 255, 255, ${Math.min(0.7, opacityValue * (prot.antiAiDualPolarity ? 0.9 : 0.8))})`;

    if (wm.useShadow || prot.antiAiDualPolarity) {
      ctx.shadowColor = contrastIsLightText
        ? `rgba(0, 0, 0, ${Math.min(0.78, opacityValue * 1.2)})`
        : `rgba(255, 255, 255, ${Math.min(0.72, opacityValue * 0.95)})`;
      ctx.shadowBlur = Math.max(3, 6 * baseScale);
      ctx.shadowOffsetX = prot.antiAiDualPolarity ? Math.max(0.8, baseScale) : 0;
      ctx.shadowOffsetY = Math.max(1, 1.5 * baseScale);
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
    }

    ctx.fillStyle = fill;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(1, fontSize * (prot.antiAiDualPolarity ? 0.055 : 0.045));

    const activeLogoW = showLogo && logoImg ? fontSize * 2.2 * wm.logoScale : 0;
    const activeLogoH =
      showLogo && logoImg
        ? (logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth)) *
          activeLogoW
        : 0;

    let totalBlockH = 0;
    if (showLogo) totalBlockH += activeLogoH + (showText ? fontSize * 0.28 : 0);
    if (showText) {
      if (mainText.trim()) totalBlockH += fontSize;
      const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
      if (line2.trim()) totalBlockH += subFontSize * 1.45;
    }

    let curY = -totalBlockH / 2;

    if (showLogo && logoImg) {
      ctx.save();
      ctx.globalAlpha = opacityValue;
      ctx.drawImage(
        logoImg,
        -activeLogoW / 2,
        curY,
        activeLogoW,
        activeLogoH
      );
      ctx.restore();
      curY += activeLogoH + (showText ? fontSize * 0.28 : 0);
    }

    if (showText) {
      const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
      if (mainText.trim()) {
        ctx.font = `${wm.fontWeight === 'bold' ? '700' : '500'} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        drawSpacedText(
          ctx,
          mainText,
          0,
          curY + fontSize / 2,
          letterSpacing,
          useOutline
        );
        curY += fontSize * 1.12;
      }
      if (line2.trim()) {
        ctx.font = `500 ${subFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.lineWidth = Math.max(0.75, subFontSize * 0.05);
        drawSpacedText(
          ctx,
          line2,
          0,
          curY + subFontSize * 0.55,
          subLetterSpacing,
          useOutline
        );
      }
    }

    ctx.restore();
  };

  // Compute stamp bounding metrics for spacing
  ctx.font = `${wm.fontWeight === 'bold' ? '700' : '500'} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const mainW = showText ? measureSpacedText(ctx, mainText || 'WATERMARK', letterSpacing) : 0;
  ctx.font = `500 ${subFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const subW = showText
    ? measureSpacedText(
        ctx,
        trackingLine.length > subText.length ? trackingLine : subText,
        subLetterSpacing
      )
    : 0;
  const logoW = showLogo && logoImg ? fontSize * 2.2 * wm.logoScale : 0;
  const logoH =
    showLogo && logoImg
      ? (logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth)) * logoW
      : 0;

  const stampW = Math.max(fontSize * 4.5, mainW, subW, logoW);
  const stampH = Math.max(fontSize * 2.2, logoH + fontSize * 1.6);

  const stepX = Math.max(stampW * 1.05, stampW * wm.spacingX);
  const stepY = Math.max(stampH * 1.15, stampH * wm.spacingY * 1.15);

  const renderDiagonalLayer = (
    angleDeg: number,
    opacityMult: number,
    staggered: boolean,
    scaleMult: number
  ) => {
    ctx.save();
    ctx.translate(borderPad + imgW / 2, borderPad + imgH / 2);
    ctx.rotate((angleDeg * Math.PI) / 180);

    const diag = Math.hypot(imgW, imgH) * 0.72;
    const cols = Math.ceil((diag * 2) / stepX) + 2;
    const rows = Math.ceil((diag * 2) / stepY) + 2;

    for (let r = -rows; r <= rows; r++) {
      const y = r * stepY;
      const offsetX = staggered && Math.abs(r) % 2 === 1 ? stepX * 0.5 : 0;
      const isAlt = Math.abs(r) % 2 === 1;
      for (let c = -cols; c <= cols; c++) {
        const x = c * stepX + offsetX;
        if (Math.abs(x) > diag + stepX || Math.abs(y) > diag + stepY) continue;
        ctx.save();
        ctx.translate(x, y);
        drawStampUnit(scaleMult, wm.opacity * opacityMult, isAlt);
        ctx.restore();
      }
    }
    ctx.restore();
  };

  const drawStampsOnto = (
    targetCtx: CanvasRenderingContext2D,
    offX: number,
    offY: number
  ) => {
    const prevDraw = (
      scaleMultiplier: number,
      opacityValue: number,
      isAlternateRow: boolean
    ) => {
      targetCtx.save();
      targetCtx.scale(scaleMultiplier, scaleMultiplier);
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';

      const contrastIsLightText = !isDarkColor(wm.color);
      const fill = hexToRgba(wm.color, opacityValue);
      const useOutline = wm.useStroke || prot.antiAiDualPolarity;
      const strokeColor = contrastIsLightText
        ? `rgba(0, 0, 0, ${Math.min(0.7, opacityValue * (prot.antiAiDualPolarity ? 0.9 : 0.8))})`
        : `rgba(255, 255, 255, ${Math.min(0.7, opacityValue * (prot.antiAiDualPolarity ? 0.9 : 0.8))})`;

      if (wm.useShadow || prot.antiAiDualPolarity) {
        targetCtx.shadowColor = contrastIsLightText
          ? `rgba(0, 0, 0, ${Math.min(0.78, opacityValue * 1.2)})`
          : `rgba(255, 255, 255, ${Math.min(0.72, opacityValue * 0.95)})`;
        targetCtx.shadowBlur = Math.max(3, 6 * baseScale);
        targetCtx.shadowOffsetX = prot.antiAiDualPolarity ? Math.max(0.8, baseScale) : 0;
        targetCtx.shadowOffsetY = Math.max(1, 1.5 * baseScale);
      } else {
        targetCtx.shadowColor = 'transparent';
        targetCtx.shadowBlur = 0;
      }

      targetCtx.fillStyle = fill;
      targetCtx.strokeStyle = strokeColor;
      targetCtx.lineWidth = Math.max(1, fontSize * (prot.antiAiDualPolarity ? 0.055 : 0.045));

      const activeLogoW = showLogo && logoImg ? fontSize * 2.2 * wm.logoScale : 0;
      const activeLogoH =
        showLogo && logoImg
          ? (logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth)) * activeLogoW
          : 0;

      let totalBlockH = 0;
      if (showLogo) totalBlockH += activeLogoH + (showText ? fontSize * 0.28 : 0);
      if (showText) {
        if (mainText.trim()) totalBlockH += fontSize;
        const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
        if (line2.trim()) totalBlockH += subFontSize * 1.45;
      }

      let curY = -totalBlockH / 2;

      if (showLogo && logoImg) {
        targetCtx.save();
        targetCtx.globalAlpha = opacityValue;
        targetCtx.drawImage(logoImg, -activeLogoW / 2, curY, activeLogoW, activeLogoH);
        targetCtx.restore();
        curY += activeLogoH + (showText ? fontSize * 0.28 : 0);
      }

      if (showText) {
        const line2 = isAlternateRow && trackingLine ? trackingLine : subText;
        if (mainText.trim()) {
          targetCtx.font = `${wm.fontWeight === 'bold' ? '700' : '500'} ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
          drawSpacedText(targetCtx, mainText, 0, curY + fontSize / 2, letterSpacing, useOutline);
          curY += fontSize * 1.12;
        }
        if (line2.trim()) {
          targetCtx.font = `500 ${subFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
          targetCtx.lineWidth = Math.max(0.75, subFontSize * 0.05);
          drawSpacedText(targetCtx, line2, 0, curY + subFontSize * 0.55, subLetterSpacing, useOutline);
        }
      }

      targetCtx.restore();
    };

    const layer = (
      angleDeg: number,
      opacityMult: number,
      staggered: boolean,
      scaleMult: number
    ) => {
      targetCtx.save();
      targetCtx.translate(offX + imgW / 2, offY + imgH / 2);
      targetCtx.rotate((angleDeg * Math.PI) / 180);

      const diag = Math.hypot(imgW, imgH) * 0.72;
      const cols = Math.ceil((diag * 2) / stepX) + 2;
      const rows = Math.ceil((diag * 2) / stepY) + 2;

      for (let r = -rows; r <= rows; r++) {
        const y = r * stepY;
        const offsetX = staggered && Math.abs(r) % 2 === 1 ? stepX * 0.5 : 0;
        const isAlt = Math.abs(r) % 2 === 1;
        for (let c = -cols; c <= cols; c++) {
          const x = c * stepX + offsetX;
          if (Math.abs(x) > diag + stepX || Math.abs(y) > diag + stepY) continue;
          targetCtx.save();
          targetCtx.translate(x, y);
          prevDraw(scaleMult, wm.opacity * opacityMult, isAlt);
          targetCtx.restore();
        }
      }
      targetCtx.restore();
    };

    if (showText || showLogo) {
      if (wm.pattern === 'tile') {
        layer(wm.angle, 1, false, 1);
      } else if (wm.pattern === 'stagger') {
        layer(wm.angle, 1, true, 1);
      } else if (wm.pattern === 'crosshatch') {
        layer(wm.angle, 0.85, true, 0.92);
        layer(-wm.angle, 0.55, false, 0.82);
      } else if (wm.pattern === 'center_tile') {
        layer(wm.angle, 0.58, true, 0.82);
        targetCtx.save();
        targetCtx.translate(offX + imgW / 2, offY + imgH / 2);
        targetCtx.rotate((wm.angle * Math.PI) / 180);
        prevDraw(1.72, Math.min(0.92, wm.opacity * 1.4), false);
        targetCtx.restore();
      }
    }
  };

  if (wm.avoidFaceEnabled && (showText || showLogo || maskGrid)) {
    const overlayCanvas = acquireExportCanvas();
    try {
      overlayCanvas.width = imgW;
      overlayCanvas.height = imgH;
      const oCtx = overlayCanvas.getContext('2d');
      if (oCtx) {
        oCtx.clearRect(0, 0, imgW, imgH);
        if (maskGrid) {
          paintOverlayOnContext(oCtx, 0, 0, true);
        }
        drawStampsOnto(oCtx, 0, 0);

        // Soft elliptical cutout centered over the portrait face safe zone
        const cx = Math.max(0, Math.min(1, wm.avoidFaceX ?? 0.5)) * imgW;
        const cy = Math.max(0, Math.min(1, wm.avoidFaceY ?? 0.42)) * imgH;
        const rx = Math.max(12, Math.max(0.06, Math.min(0.48, wm.avoidFaceRadiusX ?? 0.19)) * imgW);
        const ry = Math.max(12, Math.max(0.06, Math.min(0.48, wm.avoidFaceRadiusY ?? 0.14)) * imgH);
        const strength = Math.max(0.2, Math.min(1, wm.avoidFaceClearStrength ?? 0.96));
        const feather = Math.max(0.08, Math.min(0.92, wm.avoidFaceFeather ?? 0.55));
        const innerStop = Math.max(0.05, 1 - feather);

        oCtx.save();
        oCtx.globalCompositeOperation = 'destination-out';
        oCtx.translate(cx, cy);
        oCtx.scale(rx, ry);
        const maskGrad = oCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
        maskGrad.addColorStop(0, `rgba(0,0,0,${strength})`);
        maskGrad.addColorStop(innerStop, `rgba(0,0,0,${strength})`);
        maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
        oCtx.fillStyle = maskGrad;
        oCtx.beginPath();
        oCtx.arc(0, 0, 1, 0, Math.PI * 2);
        oCtx.fill();
        oCtx.restore();

        ctx.drawImage(overlayCanvas, borderPad, borderPad);
      }
    } finally {
      releaseExportCanvas(overlayCanvas);
    }
  } else {
    void drawStampUnit;
    void renderDiagonalLayer;
    drawStampsOnto(ctx, borderPad, borderPad);
  }

  // 2. Subtle inner corner stamps (when proof border is off)
  if (borderPad === 0 && (wm.showCornerStamp || wm.showPhotoCode)) {
    const stripH = Math.max(24, Math.round(32 * baseScale));
    const grad = ctx.createLinearGradient(0, imgH - stripH * 1.9, 0, imgH);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.56)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, imgH - stripH * 1.9, imgW, stripH * 1.9);

    const padX = Math.max(12, Math.round(18 * baseScale));
    const padY = Math.max(10, Math.round(14 * baseScale));
    const stampFont = Math.max(10, Math.round(13 * baseScale));

    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = 'rgba(244, 243, 239, 0.92)';
    ctx.textBaseline = 'bottom';

    if (wm.showCornerStamp && wm.cornerText.trim()) {
      ctx.font = `500 ${stampFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(wm.cornerText.trim(), padX, imgH - padY);
    }
    if (wm.showPhotoCode && options.photoCode) {
      ctx.font = `600 ${stampFont}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ctx.fillText(options.photoCode, imgW - padX, imgH - padY);
    }
  }

  ctx.restore();

  // 3. Proof border footer metadata
  if (borderPad > 0) {
    const footerFont = Math.max(10, Math.round(13 * baseScale));
    const footerY = imgH + borderPad + footerExtra * 0.55;
    ctx.fillStyle = 'rgba(244, 243, 239, 0.78)';
    ctx.textBaseline = 'middle';

    if (wm.showCornerStamp && wm.cornerText.trim()) {
      ctx.font = `500 ${footerFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(wm.cornerText.trim(), borderPad, footerY);
    }
    if (wm.showPhotoCode && options.photoCode) {
      ctx.font = `600 ${footerFont}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#E5A93B';
      ctx.fillText(options.photoCode, outW - borderPad, footerY);
    }
  }

    return { width: outW, height: outH };
  } finally {
    drawable.close();
  }
}

export async function exportPhotoBlob(
  photo: PhotoItem,
  watermark: WatermarkConfig,
  protection: ProtectionConfig
): Promise<{ blob: Blob; width: number; height: number; ext: string }> {
  const canvas = acquireExportCanvas();
  try {
    const { width, height } = await renderProtectedCanvas(canvas, photo.src, {
      watermark,
      protection,
      photoCode: photo.code,
    });

    const format: ExportFormat = protection.format;
    const quality =
      format === 'image/png'
        ? undefined
        : protection.compressEnabled === false
          ? 0.95
          : protection.quality;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Không thể xuất ảnh từ canvas'));
        },
        format,
        quality
      );
    });

    const ext =
      format === 'image/webp' ? 'webp' : format === 'image/png' ? 'png' : 'jpg';
    return { blob, width, height, ext };
  } finally {
    releaseExportCanvas(canvas);
  }
}

export async function exportPhotoDataUrl(
  photo: PhotoItem,
  watermark: WatermarkConfig,
  protection: ProtectionConfig,
  overrideMaxEdge?: number
): Promise<string> {
  const canvas = document.createElement('canvas');
  await renderProtectedCanvas(canvas, photo.src, {
    watermark,
    protection,
    photoCode: photo.code,
    targetMaxEdge: overrideMaxEdge ?? protection.maxEdge,
  });
  const format: ExportFormat =
    protection.format === 'image/png' ? 'image/jpeg' : protection.format;
  return canvas.toDataURL(format, Math.min(0.84, protection.quality));
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildExportFileName(photo: PhotoItem, ext: string): string {
  const base = photo.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${photo.code}_${base || 'anh'}.${ext}`;
}
