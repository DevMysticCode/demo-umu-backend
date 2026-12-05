/**
 * Catalogue for the Searches/Surveys "is this done yet?" flow (client
 * request, 2026-12-05). We never take payment or place these orders
 * ourselves — there is no live supplier integration and no way to track
 * a third party's fulfilment status. Instead, each item carries:
 *  - `description`: what the document/report actually is
 *  - `selfServeInfo`: a short, generic pointer to who provides it and how
 *    a customer gets it themselves (RICS directory, local council, water
 *    company, etc.) — shown when they haven't got it yet.
 * If they'd rather UMovingU arrange it, ServiceOrdersService captures
 * their request (property + contact details) and emails the ops team —
 * no price, no Stripe, no automated fulfilment.
 */
export type ServiceOrderSection = 'searches' | 'surveys';

export interface ServiceOrderCatalogueItem {
  id: string;
  name: string;
  description: string;
  selfServeInfo: string;
}

export const SEARCHES_CATALOGUE: ServiceOrderCatalogueItem[] = [
  {
    id: 'pack',
    name: 'Essential search pack',
    description: 'Local authority, drainage & water and environmental searches.',
    selfServeInfo:
      'Normally arranged by your conveyancing solicitor as part of a sale/purchase, who can order the pack from a search provider on your behalf.',
  },
  {
    id: 'flood',
    name: 'Flood search',
    description:
      'Detailed flood risk information; may already be covered by an environmental report.',
    selfServeInfo:
      'Ordered from a commercial search provider, usually arranged through your solicitor.',
  },
  {
    id: 'water',
    name: 'Drainage water search',
    description: 'Water supply, public sewers and drainage.',
    selfServeInfo:
      "Ordered from the property's local water company (not the council) — your solicitor can request this, or you can contact the water company directly.",
  },
  {
    id: 'mining',
    name: 'Mining risk search',
    description: 'Mining history and ground stability, where relevant.',
    selfServeInfo:
      'Only relevant in known mining areas — available from the Coal Authority or a commercial search provider, usually via your solicitor.',
  },
  {
    id: 'local',
    name: 'Local authority search',
    description: 'Local land charges, planning and highways enquiries.',
    selfServeInfo:
      "Ordered from the property's local council (Local Land Charges) — many councils now offer this via HM Land Registry's Local Land Charges service, or via your solicitor.",
  },
  {
    id: 'env',
    name: 'Environmental search',
    description: 'Environmental risks; coverage varies by product.',
    selfServeInfo:
      'Ordered from a commercial environmental search provider, usually arranged through your solicitor.',
  },
];

export const SURVEYS_CATALOGUE: ServiceOrderCatalogueItem[] = [
  {
    id: 'l1',
    name: 'Home Survey - Level 1',
    description: 'Basic condition assessment.',
    selfServeInfo:
      "Arranged directly with an RICS-regulated chartered surveyor — use RICS's \"Find a Surveyor\" directory at rics.org to find one and get a quote.",
  },
  {
    id: 'l2',
    name: 'Home Survey - Level 2',
    description: 'Condition and defects for conventional properties.',
    selfServeInfo:
      "Arranged directly with an RICS-regulated chartered surveyor — use RICS's \"Find a Surveyor\" directory at rics.org to find one and get a quote.",
  },
  {
    id: 'l2v',
    name: 'Home Survey - Level 2 with valuation',
    description: 'Home survey with professional market valuation.',
    selfServeInfo:
      "Arranged directly with an RICS-regulated chartered surveyor — use RICS's \"Find a Surveyor\" directory at rics.org and ask for the survey-plus-valuation option.",
  },
  {
    id: 'l3',
    name: 'Home Survey - Level 3',
    description: 'Detailed inspection of older, altered or complex properties.',
    selfServeInfo:
      "Arranged directly with an RICS-regulated chartered surveyor — use RICS's \"Find a Surveyor\" directory at rics.org to find one and get a quote.",
  },
  {
    id: 'special',
    name: 'Specialist survey',
    description:
      'Structural, damp, roof or other specialist investigation; quote required.',
    selfServeInfo:
      'Needs an appropriately qualified specialist (structural engineer, damp specialist, roofing surveyor) depending on the issue — your RICS surveyor or conveyancer can usually recommend one.',
  },
  {
    id: 'val',
    name: 'Property valuation',
    description: 'Independent professional market valuation; not a mortgage lender valuation.',
    selfServeInfo:
      "Arranged with an RICS Registered Valuer — use RICS's \"Find a Surveyor\" directory and request a valuation-only report (separate from any valuation your mortgage lender arranges).",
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
