import path from 'node:path';
import type { EditPlan, EditPlanSegment } from '@artag/contracts';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toFileUrl(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalized)) {
    return `file://localhost/${encodeURI(normalized)}`;
  }
  return `file://localhost${encodeURI(normalized.startsWith('/') ? normalized : `/${normalized}`)}`;
}

function toFcpxmlTime(seconds: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps));
  const frames = Math.max(0, Math.round(seconds * safeFps));
  if (frames === 0) return '0s';
  return `${frames}/${safeFps}s`;
}

export function parseTimecodeToSec(tc: string): number {
  const clean = tc.trim();
  if (/^\d+(\.\d+)?$/.test(clean)) return Number(clean);
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) {
    throw new Error(`Timecode inválido: "${tc}"`);
  }
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  throw new Error(`Formato de timecode no soportado: "${tc}"`);
}

export function validateEditPlan(plan: EditPlan): string[] {
  const errors: string[] = [];
  if (!plan.sourcePath.trim()) errors.push('El EditPlan requiere sourcePath.');
  if (plan.segments.length === 0) errors.push('El EditPlan requiere al menos un segmento.');

  for (const seg of plan.segments) {
    if (seg.outSec <= seg.inSec) {
      errors.push(`Segmento "${seg.id}": outSec (${seg.outSec}) debe ser mayor que inSec (${seg.inSec}).`);
    }
    if (seg.speed <= 0) {
      errors.push(`Segmento "${seg.id}": speed debe ser > 0.`);
    }
    if (seg.speed > 1.25 && !seg.muteSourceAudio) {
      errors.push(
        `Segmento "${seg.id}": velocidad ${seg.speed}x requiere muteSourceAudio=true (NO_SPED_UP_AUDIO).`
      );
    }
    if (seg.zooms) {
      for (const z of seg.zooms) {
        if (z.scale < 1 || z.scale > 3) {
          errors.push(`Segmento "${seg.id}": escala de zoom inválida (${z.scale}); usa 1.0–3.0.`);
        }
      }
    }
  }
  return errors;
}

function buildSegmentMarkers(seg: EditPlanSegment, fps: number): string[] {
  const lines: string[] = [];
  const noteParts = [
    `Acto ${seg.actNumber}: ${seg.actTitle}`,
    seg.storyNote,
    seg.overlayText ? `Texto: "${seg.overlayText}"` : '',
    seg.transitionOut !== 'cut' ? `Transición salida: ${seg.transitionOut}` : '',
    seg.speed !== 1 ? `Velocidad: ${seg.speed}x (audio ${seg.muteSourceAudio ? 'silenciado' : 'activo'})` : '',
  ].filter(Boolean);

  lines.push(
    `            <marker start="${toFcpxmlTime(seg.inSec, fps)}" duration="1/${Math.round(fps)}s" value="${escapeXml(
      `A${seg.actNumber} • ${seg.actTitle}`
    )}" note="${escapeXml(noteParts.join(' | '))}"/>`
  );

  for (const z of seg.zooms ?? []) {
    const absTime = z.atSec >= seg.inSec && z.atSec <= seg.outSec ? z.atSec : seg.inSec + z.atSec;
    lines.push(
      `            <marker start="${toFcpxmlTime(absTime, fps)}" duration="1/${Math.round(fps)}s" value="${escapeXml(
        `ZOOM ${z.scale}x -> ${z.target}`
      )}" note="${escapeXml(z.note || `Zoom ${z.scale}x hacia ${z.target}`)}"/>`
    );
  }
  return lines;
}

/**
 * Exporta un EditPlan a FCPXML v1.9 listo para importar en DaVinci Resolve Free
 * (File -> Import -> Timeline...). Cada acto/corte queda editable apuntando al archivo original.
 */
export function exportEditPlanToFcpxml(plan: EditPlan): string {
  const errors = validateEditPlan(plan);
  if (errors.length > 0) {
    throw new Error(`EditPlan inválido:\n- ${errors.join('\n- ')}`);
  }

  const fps = Math.max(1, Math.round(plan.fps));
  const frameDuration = `1/${fps}s`;
  const srcUrl = toFileUrl(plan.sourcePath);
  const srcName = path.basename(plan.sourcePath);
  const srcDur = toFcpxmlTime(Math.max(plan.sourceDurationSec, 1), fps);

  let cursorSec = 0;
  const clipsXml: string[] = [];

  for (const seg of plan.segments) {
    const sourceSliceSec = seg.outSec - seg.inSec;
    const timelineDurSec = sourceSliceSec / seg.speed;
    const offsetStr = toFcpxmlTime(cursorSec, fps);
    const startStr = toFcpxmlTime(seg.inSec, fps);
    const durStr = toFcpxmlTime(timelineDurSec, fps);
    const markers = buildSegmentMarkers(seg, fps);

    clipsXml.push(
      [
        `          <asset-clip name="${escapeXml(`Acto ${seg.actNumber} - ${seg.actTitle}`)}" offset="${offsetStr}" ref="r2" start="${startStr}" duration="${durStr}" format="r1" audioRole="dialogue">`,
        seg.muteSourceAudio
          ? `            <adjust-volume amount="-96dB"/>`
          : '',
        ...markers,
        `          </asset-clip>`,
      ]
        .filter(Boolean)
        .join('\n')
    );

    cursorSec += timelineDurSec;
  }

  const totalDurStr = toFcpxmlTime(cursorSec, fps);

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE fcpxml>`,
    `<fcpxml version="1.9">`,
    `  <resources>`,
    `    <format id="r1" name="FFVideoFormat${plan.height}p${fps}" frameDuration="${frameDuration}" width="${plan.width}" height="${plan.height}"/>`,
    `    <asset id="r2" name="${escapeXml(srcName)}" src="${escapeXml(srcUrl)}" start="0s" duration="${srcDur}" hasVideo="1" hasAudio="1" format="r1"/>`,
    `  </resources>`,
    `  <library>`,
    `    <event name="${escapeXml(plan.title)}">`,
    `      <project name="${escapeXml(plan.title)}">`,
    `        <sequence format="r1" duration="${totalDurStr}" tcStart="0s" tcFormat="NDF">`,
    `          <spine>`,
    ...clipsXml,
    `          </spine>`,
    `        </sequence>`,
    `      </project>`,
    `    </event>`,
    `  </library>`,
    `</fcpxml>`,
    ``,
  ].join('\n');
}
