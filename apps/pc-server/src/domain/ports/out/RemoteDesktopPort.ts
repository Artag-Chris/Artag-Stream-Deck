export interface DesktopFrame {
  data: Uint8Array;
  contentType: 'image/jpeg';
  /** Dimensiones de la imagen entregada (puede estar escalada respecto a la pantalla real). */
  width: number;
  height: number;
  capturedAt: number;
}

export type DesktopMouseButton = 'left' | 'right';

/**
 * Escritorio remoto del PC: vista en vivo del escritorio + inyección de ratón y teclado.
 * Todas las coordenadas son normalizadas (0..1) respecto a la pantalla principal.
 */
export interface RemoteDesktopPort {
  /** Devuelve el último fotograma disponible del escritorio (inicia el stream si hace falta). */
  getFrame(): Promise<DesktopFrame>;
  movePointer(nx: number, ny: number): Promise<void>;
  pointerButton(button: DesktopMouseButton, down: boolean, nx: number, ny: number): Promise<void>;
  click(button: DesktopMouseButton, nx: number, ny: number): Promise<void>;
  doubleClick(nx: number, ny: number): Promise<void>;
  scroll(nx: number, ny: number, delta: number): Promise<void>;
  typeText(text: string): Promise<void>;
  pressKey(key: string): Promise<void>;
  dispose(): void;
}
