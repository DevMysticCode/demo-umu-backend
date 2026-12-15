// Legal tenure resolution from HM Land Registry's Price Paid dataset — the
// one real source of actual freehold/leasehold data this app has access to.
// (HM Land Registry's separate Owner/Occupier Verification API, used for
// claim ownership checks, carries no tenure field at all; EPC's own
// "tenure" column is occupancy status — owner-occupied/rented — not legal
// tenure, despite the confusingly identical name.)
//
// Deliberately a plain function with no NestJS DI, not a service method:
// PropertyModule already imports PassportModule, so PassportModule
// importing PropertyModule back to reuse its private sales-fetch logic
// would be a circular module dependency. property.service.ts's own
// comparables feature (fetchPostcodeSalesRows/matchSalesToAddress) is left
// untouched and keeps its own fuller matching for the nearby-sales UI —
// this only needs the single most-recent record for the exact property.
//
// CSV column order: id, price, date, postcode, propType, newBuild, tenure,
// saon, paon, street, locality, town, district, county, ppd_cat, status
// Deliberately duplicated (not imported) from property.service.ts: that
// file imports PassportService from passport.service.ts, which is this
// module's own caller — importing anything from property.service.ts here
// closes a module-load cycle (passport.service.ts -> this file ->
// property.service.ts -> passport.service.ts) that crashed the app on
// boot in production ("Application failed to respond") even though
// `tsc --noEmit` saw nothing wrong with it.
function normalisePostcode(raw: string): string {
  const s = raw.replace(/\s+/g, '').toUpperCase();
  return s.length >= 5 ? `${s.slice(0, -3)} ${s.slice(-3)}` : s;
}

export interface PricePaidTenureResult {
  tenure: 'Freehold' | 'Leasehold';
  propType: string | null;
  transactionDate: string;
}

function parseCsvRow(line: string): string[] {
  const result: string[] = [];
  let cur = '',
    inQuote = false;
  for (const ch of line) {
    if (ch === '"') {
      inQuote = !inQuote;
    } else if (ch === ',' && !inQuote) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

const PROP_TYPE_MAP: Record<string, string> = {
  D: 'Detached',
  S: 'Semi-Detached',
  T: 'Terraced',
  F: 'Flat/Maisonette',
  O: 'Other',
};

const TENURE_MAP: Record<string, 'Freehold' | 'Leasehold'> = {
  F: 'Freehold',
  L: 'Leasehold',
};

/**
 * Resolves legal tenure (+ property type) for one property from the Land
 * Registry Price Paid CSV, matching on postcode + house number/name. Live
 * fetch, no DB storage, same no-API-key endpoint property.service.ts's
 * comparables feature already uses. Returns null on no match or any
 * network/parse failure — callers treat that the same as "unknown",
 * falling back to self-declare.
 */
export async function resolveTenureFromPricePaid(
  postcode: string,
  addressLine1: string,
): Promise<PricePaidTenureResult | null> {
  try {
    const formatted = normalisePostcode(postcode);
    const url = `https://landregistry.data.gov.uk/app/ppd/ppd_data.csv?postcode=${encodeURIComponent(formatted)}&limit=100`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;

    const csv = await res.text();
    const lines = csv.trim().split('\n').filter(Boolean);

    const cleanAddr = addressLine1
      .replace(/^(flat|apartment|unit|floor)\s+[\dA-Z]+[,\s]+/i, '')
      .trim();
    const paonRaw =
      cleanAddr
        .match(/^(\d+[A-Z]?)/i)?.[1]
        ?.trim()
        .toUpperCase() ??
      cleanAddr
        .match(/^([A-Z][^,\d]+?)(?:,|\s+\d)/i)?.[1]
        ?.trim()
        .toUpperCase() ??
      '';
    if (!paonRaw) return null;

    const rows = lines
      .map((line) => {
        const cols = parseCsvRow(line);
        const [, , date, , propType, , tenure, , paon] = cols;
        return {
          date: date?.replace(/"/g, '') ?? '',
          propType: propType?.replace(/"/g, '') ?? '',
          tenure: tenure?.replace(/"/g, '') ?? '',
          paon: paon?.replace(/"/g, '').toUpperCase() ?? '',
        };
      })
      .filter((r) => r.paon === paonRaw && TENURE_MAP[r.tenure])
      .sort((a, b) => b.date.localeCompare(a.date));

    const latest = rows[0];
    if (!latest) return null;

    return {
      tenure: TENURE_MAP[latest.tenure],
      propType: PROP_TYPE_MAP[latest.propType] ?? null,
      transactionDate: latest.date,
    };
  } catch {
    return null;
  }
}
