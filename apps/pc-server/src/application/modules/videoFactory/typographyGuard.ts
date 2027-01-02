import type { BrandTypographySpec } from '@artag/contracts';

export interface TypographyAuditResult {
  ok: boolean;
  subtitleContrast: number;
  thumbnailContrast: number;
  criticalFailures: string[];
  actionableFeedback: string[];
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function wcagContrastRatio(hexA: string, hexB: string): number {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 0;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

/**
 * Valida reglas duras de tipografía y contraste WCAG antes de aprobar
 * cualquier entregable de diseño, subtítulos o miniatura.
 */
export function auditTypography(
  spec: BrandTypographySpec,
  usedFonts: string[],
  options?: {
    subtitleTextHex?: string;
    subtitleBgHex?: string;
    thumbnailTextHex?: string;
    thumbnailBgHex?: string;
  }
): TypographyAuditResult {
  const criticalFailures: string[] = [];
  const actionableFeedback: string[] = [];

  const forbiddenSet = new Set(spec.forbiddenFonts.map((f) => f.trim().toLowerCase()));
  const uniqueFonts = Array.from(
    new Set(usedFonts.map((f) => f.trim()).filter(Boolean))
  );

  for (const font of uniqueFonts) {
    if (forbiddenSet.has(font.toLowerCase())) {
      criticalFailures.push(`Tipografía prohibida/genérica detectada: "${font}".`);
      actionableFeedback.push(
        `Reemplaza "${font}" por "${spec.displayFont}" (titulares) o "${spec.bodyFont}" (cuerpo/subtítulos).`
      );
    }
  }

  if (uniqueFonts.length > spec.maxFontsPerVideo) {
    criticalFailures.push(
      `Demasiadas familias tipográficas (${uniqueFonts.length} > máximo ${spec.maxFontsPerVideo}).`
    );
    actionableFeedback.push(
      `Reduce a máximo ${spec.maxFontsPerVideo} fuentes: "${spec.displayFont}" y "${spec.bodyFont}".`
    );
  }

  const subtitleContrast = wcagContrastRatio(
    options?.subtitleTextHex ?? spec.textColor,
    options?.subtitleBgHex ?? spec.backgroundColor
  );
  if (subtitleContrast < spec.minSubtitleContrast) {
    criticalFailures.push(
      `Contraste insuficiente en subtítulos (${subtitleContrast}:1 < ${spec.minSubtitleContrast}:1).`
    );
    actionableFeedback.push(
      `Ajusta el color del texto o agrega sombra/pill oscura detrás de los subtítulos para superar ${spec.minSubtitleContrast}:1.`
    );
  }

  const thumbnailContrast = wcagContrastRatio(
    options?.thumbnailTextHex ?? spec.textColor,
    options?.thumbnailBgHex ?? spec.backgroundColor
  );
  if (thumbnailContrast < spec.minThumbnailContrast) {
    criticalFailures.push(
      `Contraste insuficiente en miniatura (${thumbnailContrast}:1 < ${spec.minThumbnailContrast}:1).`
    );
    actionableFeedback.push(
      `Sube el contraste de la miniatura a mínimo ${spec.minThumbnailContrast}:1 (viñeta sutil o cambio de color del titular).`
    );
  }

  return {
    ok: criticalFailures.length === 0,
    subtitleContrast,
    thumbnailContrast,
    criticalFailures,
    actionableFeedback,
  };
}
