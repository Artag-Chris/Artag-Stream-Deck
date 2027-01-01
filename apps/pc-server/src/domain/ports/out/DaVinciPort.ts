import type {
  DaVinciEditOp,
  DaVinciMarkerColor,
  DaVinciPage,
  DaVinciState,
  DaVinciTransportAction,
} from '@artag/contracts';

export interface DaVinciPort {
  isInstalled(): boolean;
  getStatus(): Promise<DaVinciState>;
  launch(): Promise<boolean>;
  focus(): Promise<boolean>;
  switchPage(page: DaVinciPage): Promise<boolean>;
  transport(action: DaVinciTransportAction): Promise<boolean>;
  editOp(op: DaVinciEditOp): Promise<boolean>;
  addMarker(color: DaVinciMarkerColor, note?: string): Promise<boolean>;
  startRender(): Promise<boolean>;
  captureStill(): Promise<boolean>;
  openVideosFolder(): Promise<boolean>;
}
