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
  country?: string;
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
  country?: string;
}

export interface MixTrack {
  record: RecordItem;
  trackTitle: string;
  trackPosition?: string;
  trackDuration?: string;
  trackVerified?: boolean;
  flowNote?: string;
}

export type PlaylistMode = 'ALBUM_MIX' | 'TRACK_MIX';
export type MixerSubMode = 'PLAYLIST' | 'DJ_SET';

export interface Playlist {
  id: string;
  name: string;
  description: string;
  tracks: MixTrack[];
  createdAt: string;
  estimatedTotalTime?: number;
  mode?: PlaylistMode;
  subMode?: MixerSubMode;
  formatFilter?: 'ALL' | '7_INCH' | '12_INCH';
  genre?: string;
  mood?: string;
  trackCount?: number;
  setMinutes?: number;
  similarity?: number;
  verifiedTotalSeconds?: number;
  timedTrackCount?: number;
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