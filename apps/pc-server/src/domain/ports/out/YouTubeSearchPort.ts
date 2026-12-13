import type { YouTubeVideoResult } from '@artag/contracts';

export interface YouTubeSearchPort {
  search(query: string, limit?: number): Promise<YouTubeVideoResult[]>;
}
