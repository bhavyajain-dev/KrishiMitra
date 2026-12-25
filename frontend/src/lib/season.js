/**
 * Current Indian cropping season, using the same rule as the crop
 * recommender (Recommendations page): June–October is Kharif, otherwise Rabi.
 * Rabi spans two calendar years (e.g. Nov 2026 – Mar 2027 → "Rabi 2026–27").
 */
export function currentSeason(date = new Date()) {
  const month = date.getMonth(); // 0 = January
  const year = date.getFullYear();
  if (month >= 5 && month <= 9) {
    return { key: "kharif", label: `Kharif ${year}` };
  }
  const start = month >= 10 ? year : year - 1;
  return { key: "rabi", label: `Rabi ${start}–${String(start + 1).slice(-2)}` };
}

/** First and last moment of that season: 1 Jun – 31 Oct, or 1 Nov – 31 May. */
export function seasonRange(date = new Date()) {
  const month = date.getMonth();
  const year = date.getFullYear();
  if (month >= 5 && month <= 9) {
    return { start: new Date(year, 5, 1), end: new Date(year, 10, 1) };
  }
  const start = month >= 10 ? year : year - 1;
  return { start: new Date(start, 10, 1), end: new Date(start + 1, 5, 1) };
}

/** Records (with a `date`) that fall in the current season. */
export function inSeason(records, date = new Date()) {
  const { start, end } = seasonRange(date);
  return (records || []).filter((r) => {
    const d = new Date(r.date || r.created_at);
    return d >= start && d < end;
  });
}
