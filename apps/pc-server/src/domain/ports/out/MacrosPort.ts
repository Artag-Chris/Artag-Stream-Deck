import type {
  MacroItem,
  MacroKind,
  MacrosState,
} from '@artag/contracts';

export interface SaveMacroInput {
  id?: string;
  name: string;
  subtitle?: string;
  icon?: string;
  color?: string;
  kind: MacroKind;
  target: string;
  args?: string[];
  workingDir?: string;
}

export interface ExecuteMacroResult {
  ok: boolean;
  message?: string;
  error?: string;
}

export interface MacrosPort {
  getSnapshot(): Promise<MacrosState>;
  saveMacro(input: SaveMacroInput): Promise<MacroItem>;
  deleteMacro(id: string): Promise<void>;
  reorderMacros(ids: string[]): Promise<void>;
  runMacro(macro: MacroItem): Promise<ExecuteMacroResult>;
  dispose(): void;
}
