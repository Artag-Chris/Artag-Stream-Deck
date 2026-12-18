export type MacroKind = 'app' | 'url' | 'folder' | 'hotkey' | 'text';

export type MacroActionType =
  | 'refresh'
  | 'run_macro'
  | 'save_macro'
  | 'delete_macro'
  | 'reorder_macros';

export interface MacroItem {
  id: string;
  name: string;
  subtitle: string;
  icon: string;
  color: string;
  kind: MacroKind;
  target: string;
  args: string[];
  workingDir: string;
  createdAt: number;
  updatedAt: number;
  runCount: number;
  lastRunAt: number;
}

export interface MacroRunEvent {
  id: string;
  macroId: string;
  macroName: string;
  success: boolean;
  message: string;
  at: number;
}

export interface MacrosState {
  macros: MacroItem[];
  recentRuns: MacroRunEvent[];
  updatedAt: number;
}

export const INITIAL_MACROS_STATE: MacrosState = {
  macros: [],
  recentRuns: [],
  updatedAt: 0,
};
