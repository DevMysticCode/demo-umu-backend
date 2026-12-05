/**
 * Fixed-price catalogue for "order a search" / "order a survey", added from
 * the client's Searches/Surveys prototype (Umovingu-Searches-Surveys-v2.html,
 * 2026-12-05). Deliberately NOT modelled in the DB — it's a short, rarely-
 * changing price list, not user data, and ServiceOrder snapshots the chosen
 * items' price at order time (see schema comment) so editing this file never
 * retroactively changes an already-placed order's total.
 *
 * Prices are the client's prototype prices verbatim (pence). `pricePence:
 * null` means "quote required" (currently only the Specialist survey) —
 * ServiceOrderService treats a basket as quoteOnly only when EVERY selected
 * item has pricePence === null.
 */
export type ServiceOrderSection = 'searches' | 'surveys';

export interface ServiceOrderCatalogueItem {
  id: string;
  name: string;
  description: string;
  /** Pence, or null for "quote required". */
  pricePence: number | null;
}

export const SEARCHES_CATALOGUE: ServiceOrderCatalogueItem[] = [
  {
    id: 'pack',
    name: 'Essential search pack',
    description: 'Local authority, drainage & water and environmental searches.',
    pricePence: 24900,
  },
  {
    id: 'flood',
    name: 'Flood search',
    description:
      'Detailed flood risk information; may already be covered by an environmental report.',
    pricePence: 4500,
  },
  {
    id: 'water',
    name: 'Drainage water search',
    description: 'Water supply, public sewers and drainage.',
    pricePence: 6500,
  },
  {
    id: 'mining',
    name: 'Mining risk search',
    description: 'Mining history and ground stability, where relevant.',
    pricePence: 4000,
  },
  {
    id: 'local',
    name: 'Local authority search',
    description: 'Local land charges, planning and highways enquiries.',
    pricePence: 14500,
  },
  {
    id: 'env',
    name: 'Environmental search',
    description: 'Environmental risks; coverage varies by product.',
    pricePence: 6500,
  },
];

export const SURVEYS_CATALOGUE: ServiceOrderCatalogueItem[] = [
  {
    id: 'l1',
    name: 'Home Survey - Level 1',
    description: 'Basic condition assessment.',
    pricePence: 35000,
  },
  {
    id: 'l2',
    name: 'Home Survey - Level 2',
    description: 'Condition and defects for conventional properties.',
    pricePence: 52000,
  },
  {
    id: 'l2v',
    name: 'Home Survey - Level 2 with valuation',
    description: 'Home survey with professional market valuation.',
    pricePence: 62000,
  },
  {
    id: 'l3',
    name: 'Home Survey - Level 3',
    description: 'Detailed inspection of older, altered or complex properties.',
    pricePence: 80000,
  },
  {
    id: 'special',
    name: 'Specialist survey',
    description:
      'Structural, damp, roof or other specialist investigation; quote required.',
    pricePence: null,
  },
  {
    id: 'val',
    name: 'Property valuation',
    description: 'Independent professional market valuation; not a mortgage lender valuation.',
    pricePence: 25000,
  },
];

export function catalogueFor(section: ServiceOrderSection): ServiceOrderCatalogueItem[] {
  return section === 'searches' ? SEARCHES_CATALOGUE : SURVEYS_CATALOGUE;
}

export function findCatalogueItem(
  section: ServiceOrderSection,
  id: string,
): ServiceOrderCatalogueItem | undefined {
  return catalogueFor(section).find((i) => i.id === id);
}
