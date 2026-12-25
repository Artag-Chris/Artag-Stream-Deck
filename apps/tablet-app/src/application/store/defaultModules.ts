import type { ModuleDescriptor } from '@artag/contracts';

export const DEFAULT_MODULES: ModuleDescriptor[] = [
  {
    id: 'youtube',
    name: 'YouTube',
    subtitle: 'Reproductor, volumen y búsqueda',
    icon: 'youtube',
    accentColor: '#ff0033',
    category: 'media',
    capabilities: [],
    available: true,
  },
  {
    id: 'steam',
    name: 'Steam',
    subtitle: 'Biblioteca, lanzar y cerrar juegos',
    icon: 'steam',
    accentColor: '#1b9fff',
    category: 'streaming',
    capabilities: [],
    available: true,
  },
  {
    id: 'system',
    name: 'Utilidades PC',
    subtitle: 'Control Windows, Specs y Gaming HUD',
    icon: 'system',
    accentColor: '#10b981',
    category: 'system',
    capabilities: [],
    available: true,
  },
  {
    id: 'cameras',
    name: 'Cámaras & Sensor',
    subtitle: 'Cámaras IP/Proxmox en vivo y alertas de movimiento',
    icon: 'camera',
    accentColor: '#10b981',
    category: 'streaming',
    capabilities: ['live_view', 'add_camera', 'motion_sensor', 'alerts'],
    available: true,
  },
  {
    id: 'macros',
    name: 'Macros & Lanzador',
    subtitle: 'Botones rápidos: apps, URLs, carpetas y atajos',
    icon: 'macros',
    accentColor: '#f59e0b',
    category: 'productivity',
    capabilities: ['refresh', 'run_macro', 'save_macro', 'delete_macro', 'reorder_macros'],
    available: true,
  },
];

export function normalizeIncomingModules(modules: ModuleDescriptor[]): ModuleDescriptor[] {
  return modules.map((m) =>
    m.id === 'antigravity'
      ? {
          ...m,
          id: 'agents',
          name: 'Agentes IA',
          subtitle: 'Antigravity y OpenCode: chat, permisos y alertas',
          icon: 'agents',
        }
      : m
  );
}
