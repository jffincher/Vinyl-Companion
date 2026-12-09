import { RecordItem } from '../types';

export type VinylFormatFilter = 'ALL' | '7_INCH' | '12_INCH';

/**
 * Checks if a record format string represents a 7" vinyl single or 45 RPM release.
 */
export const is7InchRecord = (format: string = ''): boolean => {
  const f = format.toLowerCase();
  
  // Exclude non-vinyl media
  if (f.includes('cd') || f.includes('cassette') || f.includes('digital') || f.includes('dvd')) {
    return false;
  }

  return (
    f.includes('7"') ||
    f.includes('7-inch') ||
    f.includes('7 inch') ||
    f.includes('7in') ||
    f.includes("7'") ||
    (f.includes('single') && f.includes('45') && !f.includes('12"'))
  );
};

/**
 * Checks if a record format string represents a 12" release (singles, maxi-singles, EPs, or 12" vinyl).
 */
export const is12InchRecord = (format: string = ''): boolean => {
  const f = format.toLowerCase();
  
  // Exclude non-vinyl media
  if (f.includes('cd') || f.includes('cassette') || f.includes('digital') || f.includes('dvd')) {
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
 * Checks if a record matches the selected VinylFormatFilter.
 */
export const isRecordFormatMatch = (format: string = '', filter: VinylFormatFilter): boolean => {
  const f = format.toLowerCase();
  
  // Non-vinyl formats are excluded from vinyl mix calculations
  if (f.includes('cd') || f.includes('cassette') || f.includes('digital') || f.includes('dvd')) {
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
    const lower = f.toLowerCase();
    if (lower.includes('cd') || lower.includes('cassette') || lower.includes('digital') || lower.includes('dvd')) {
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
