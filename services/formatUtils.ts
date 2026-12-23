import { RecordItem } from '../types';

export type VinylFormatFilter = 'ALL' | '7_INCH' | '12_INCH';

const isNonVinylFormat = (format: string): boolean => {
  const f = format.toLowerCase();
  return f.includes('cd') || f.includes('cassette') || f.includes('digital') || f.includes('dvd');
};

const normalizeInchMarks = (format: string): string =>
  format.toLowerCase().replace(/[\u2033\u201d\u201c]/g, '"').replace(/[\u2032\u2019\u2018]/g, "'");

/**
 * Checks if a record format string represents a 7" vinyl release (all variations:
 * singles, picture discs, promos, flexi-discs, shaped discs, EPs, test pressings, 45 RPM, etc.).
 */
export const is7InchRecord = (format: string = ''): boolean => {
  const f = normalizeInchMarks(format);

  // Exclude non-vinyl media
  if (isNonVinylFormat(f)) {
    return false;
  }

  return (
    f.includes('7"') ||
    f.includes('7-inch') ||
    f.includes('7 inch') ||
    f.includes('7in') ||
    f.includes("7'") ||
    ((f.includes('45 rpm') || f.includes('45rpm') || (f.includes('single') && f.includes('45'))) &&
      !f.includes('12"') &&
      !f.includes('12-inch') &&
      !f.includes('12 inch') &&
      !f.includes('10"') &&
      !f.includes('10-inch'))
  );
};

/**
 * Alias explicitly representing all 7" single variations for the Library tab.
 */
export const is7InchAllVariations = (format: string = ''): boolean => is7InchRecord(format);

/**
 * Checks if a record format string represents a 12" release (singles, maxi-singles, EPs, or 12" vinyl).
 */
export const is12InchRecord = (format: string = ''): boolean => {
  const f = normalizeInchMarks(format);

  // Exclude non-vinyl media
  if (isNonVinylFormat(f)) {
    return false;
  }

  // Must not be a 7-inch
  if (is7InchRecord(format)) {
    return false;
  }

  return (
    f.includes('12"') ||
    f.includes('12-inch') ||
    f.includes('12 inch') ||
    f.includes('12in') ||
    f.includes("12'") ||
    f.includes('maxi-single') ||
    f.includes('maxi single') ||
    f.includes('maxi') ||
    (f.includes('single') && !is7InchRecord(format))
  );
};

/**
 * Alias explicitly representing 12" singles for the Library tab.
 */
export const is12InchSingle = (format: string = ''): boolean => is12InchRecord(format);

/**
 * Checks if a record is a soundtrack (Stage & Screen, Soundtrack genre/style/format, OST, Original Score).
 */
export const isSoundtrackRecord = (record: RecordItem): boolean => {
  if (!record) return false;
  const genres = Array.isArray(record.genre) ? record.genre.map((g) => g.toLowerCase()) : [];
  const styles = Array.isArray(record.styles) ? record.styles.map((s) => s.toLowerCase()) : [];
  const fmt = typeof record.format === 'string' ? record.format.toLowerCase() : '';
  const title = typeof record.title === 'string' ? record.title.toLowerCase() : '';

  if (genres.some((g) => g.includes('soundtrack') || g.includes('stage & screen') || g.includes('stage and screen'))) {
    return true;
  }
  if (
    styles.some(
      (s) =>
        s.includes('soundtrack') ||
        s.includes('film score') ||
        s.includes('original score') ||
        s === 'score' ||
        s.includes('musical') ||
        /\bost\b/.test(s)
    )
  ) {
    return true;
  }
  if (fmt.includes('soundtrack')) return true;
  if (
    title.includes('soundtrack') ||
    title.includes('original motion picture') ||
    title.includes('original score') ||
    title.includes('music from the motion picture') ||
    /\bost\b/.test(title)
  ) {
    return true;
  }
  return false;
};

/**
 * Checks if a record is a compilation (format/genre/style contains Compilation, or artist is Various/Various Artists).
 */
export const isCompilationRecord = (record: RecordItem): boolean => {
  if (!record) return false;
  const fmt = typeof record.format === 'string' ? record.format.toLowerCase() : '';
  const genres = Array.isArray(record.genre) ? record.genre.map((g) => g.toLowerCase()) : [];
  const styles = Array.isArray(record.styles) ? record.styles.map((s) => s.toLowerCase()) : [];
  const artist = typeof record.artist === 'string' ? record.artist.trim().toLowerCase() : '';

  if (/\bcompilation\b/.test(fmt) || /\bcomp\b/.test(fmt)) return true;
  if (genres.some((g) => g.includes('compilation'))) return true;
  if (styles.some((s) => s.includes('compilation'))) return true;
  if (/^various(\s+artists?)?$/.test(artist) || artist.includes('various artists')) return true;
  return false;
};

/**
 * Checks if a record matches the selected VinylFormatFilter.
 */
export const isRecordFormatMatch = (format: string = '', filter: VinylFormatFilter): boolean => {
  if (isNonVinylFormat(format)) {
    return false;
  }

  if (filter === 'ALL') {
    return true;
  }
  if (filter === '7_INCH') {
    return is7InchRecord(format);
  }
  if (filter === '12_INCH') {
    return is12InchRecord(format);
  }
  return true;
};

/**
 * Returns summary counts of eligible records for each format filter option.
 */
export const getFormatCounts = (collection: RecordItem[]) => {
  let all = 0;
  let sevenInch = 0;
  let twelveInch = 0;

  collection.forEach(record => {
    const f = record.format || '';
    if (isNonVinylFormat(f)) {
      return;
    }
    all++;
    if (is7InchRecord(f)) {
      sevenInch++;
    } else if (is12InchRecord(f)) {
      twelveInch++;
    }
  });

  return { all, sevenInch, twelveInch };
};

