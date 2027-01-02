import type { ChannelProfile, VideoFactoryJob } from './videoFactory.js';

export type DaVinciPage =
  | 'media'
  | 'cut'
  | 'edit'
  | 'fusion'
  | 'color'
  | 'fairlight'
  | 'deliver';

export type DaVinciMarkerColor =
  | 'Green'
  | 'Yellow'
  | 'Red'
  | 'Blue'
  | 'Purple'
  | 'Cyan';

export type DaVinciTransportAction =
  | 'play_pause'
  | 'stop'
  | 'shuttle_back'
  | 'shuttle_forward'
  | 'prev_edit'
  | 'next_edit'
  | 'mark_in'
  | 'mark_out';

export type DaVinciEditOp =
  | 'razor'
  | 'undo'
  | 'redo'
  | 'ripple_delete'
  | 'zoom_fit'
  | 'tool_select'
  | 'tool_blade'
  | 'toggle_snap'
  | 'bypass_color'
  | 'fullscreen'
  | 'save_project';

export type DaVinciActionType =
  | 'refresh'
  | 'launch'
  | 'focus'
  | 'switch_page'
  | 'transport'
  | 'add_marker'
  | 'clear_markers_log'
  | 'edit_op'
  | 'start_render'
  | 'capture_still'
  | 'open_videos_folder'
  | 'generate_video_brief'
  | 'refresh_factory'
  | 'run_video_factory'
  | 'retry_factory_phase';

export type DaVinciVideoFormat = 'youtube_long' | 'short_vertical';

export interface DaVinciVideoScene {
  timecode: string;
  label: string;
  source: 'A-Cam' | 'B-Cam' | 'Pantalla PC' | 'B-Roll IA';
  notes: string;
}

export interface DaVinciVideoBrief {
  topic: string;
  format: DaVinciVideoFormat;
  title: string;
  hook: string;
  thumbnailPrompt: string;
  invideoPrompt: string;
  chaptersText: string;
  scenes: DaVinciVideoScene[];
  createdAt: number;
}

export interface DaVinciMarkerEntry {
  id: string;
  color: DaVinciMarkerColor;
  label: string;
  createdAt: number;
}

export interface DaVinciState {
  installed: boolean;
  running: boolean;
  connected: boolean;
  currentPage: DaVinciPage;
  currentProject: string;
  currentTimeline: string;
  renderActive: boolean;
  lastError: string;
  lastMarkerLabel: string;
  lastMarkerAt: number;
  markersLog: DaVinciMarkerEntry[];
  lastVideoBrief: DaVinciVideoBrief | null;
  factoryProfiles: ChannelProfile[];
  factoryJobs: VideoFactoryJob[];
  activeFactoryJob: VideoFactoryJob | null;
  updatedAt: number;
}

export const INITIAL_DAVINCI_STATE: DaVinciState = {
  installed: false,
  running: false,
  connected: false,
  currentPage: 'edit',
  currentProject: '',
  currentTimeline: '',
  renderActive: false,
  lastError: '',
  lastMarkerLabel: '',
  lastMarkerAt: 0,
  markersLog: [],
  lastVideoBrief: null,
  factoryProfiles: [],
  factoryJobs: [],
  activeFactoryJob: null,
  updatedAt: 0,
};
