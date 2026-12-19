import type { ScreenshotInfo } from '@artag/contracts';

export interface ScreenshotFile {
  data: Uint8Array;
  contentType: 'image/png' | 'image/jpeg';
}

export interface ScreenshotPort {
  /** Captura la pantalla actual del PC, guarda PNG + miniatura y devuelve su metadata. */
  capture(): Promise<ScreenshotInfo>;
  /** Lista las capturas más recientes (de la más nueva a la más antigua). */
  list(limit?: number): Promise<ScreenshotInfo[]>;
  /** Lee una captura o miniatura por id seguro (nombre de archivo generado). */
  read(id: string): Promise<ScreenshotFile | null>;
  /** Abre la carpeta de capturas en el Explorador de Windows. */
  openFolder(): Promise<void>;
}
