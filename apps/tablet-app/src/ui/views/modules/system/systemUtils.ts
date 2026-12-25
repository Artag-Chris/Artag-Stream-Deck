export type SystemTab = 'controls' | 'captures' | 'files' | 'status' | 'hud';

export function formatShotTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatUptime(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function tempClass(temp: number | null): string {
  if (temp == null) return '';
  if (temp >= 82) return 'hot';
  if (temp >= 68) return 'warm';
  return 'cool';
}

export function buildSparkline(values: number[], color: string): string {
  if (values.length < 2) {
    return `<svg viewBox="0 0 300 70" preserveAspectRatio="none"><line x1="0" y1="68" x2="300" y2="68" stroke="${color}" stroke-opacity="0.35" stroke-width="2"/></svg>`;
  }
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 300;
      const clamped = Math.max(0, Math.min(100, v));
      const y = 66 - (clamped / 100) * 60;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `
    <svg viewBox="0 0 300 70" preserveAspectRatio="none">
      <polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${pts}" />
    </svg>
  `;
}
