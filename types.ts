export interface RecordItem {
  id: number; // instance_id
  releaseId: number; // release_id
  title: string;
  artist: string;
  year: number;
  genre: string[];
  styles: string[];
  format: string; // e.g., "LP", "7-inch", "Cassette"
  coverImage: string;
  addedDate: string;
  totalDurationSeconds?: number;
  tracklist?: Track[];
}

export interface Track {
  position: string;
  title: string;
  duration: string;
}

export interface ReleaseDetails {
  labels: string[];
  tracklist: Track[];
  notes?: string;
}

export interface MixTrack {
  record: RecordItem;
  trackTitle: string;
  trackPosition?: string;
  trackDuration?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  tracks: MixTrack[];
  createdAt: string;
  estimatedTotalTime?: number;
}

export interface UserStats {
  totalRecords: number;
  genreDistribution: { name: string; value: number }[];
  yearsDistribution: { name: string; value: number }[];
  topArtists: { name: string; count: number }[];
}

export enum ViewState {
  COLLECTION = 'COLLECTION',
  STATS = 'STATS',
  PLAYLISTS = 'PLAYLISTS',
  COLLAGE = 'COLLAGE',
  VALUE = 'VALUE',
  NEWS = 'NEWS',
  REPORTS = 'REPORTS',
  SETTINGS = 'SETTINGS'
}