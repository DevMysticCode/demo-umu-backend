// One-off (2026-12-10, client report): a batch of QuestionTemplate rows
// exist twice at the same (sectionKey, taskKey, order) — once as the
// original, publish-readiness-tracked question, and once as a later
// "title: / description:" split duplicate with no readiness tracking at
// all (readiness: null). Both render as separate questions in the task
// list, so the same thing gets asked twice in a row with slightly
// different wording.
//
// Each entry identifies the row to DROP by its exact (sectionKey, taskKey,
// order, title, description) — matched by content, not row id, so this is
// safe to run on any environment (a no-op where the duplicate doesn't
// exist). `keepTitle` is just a human-readable note of what survives;
// it isn't used for matching.
export const DUPLICATE_QUESTION_RULES: Array<{
  sectionKey: string;
  taskKey: string;
  order: number;
  dropTitle: string;
  dropDescription: string | null;
  keepTitle: string;
}> = [
  {
    sectionKey: 'ownershipProfile',
    taskKey: 'give_your_home_a_story',
    order: 3,
    dropTitle: 'What is your asking price for the property?',
    dropDescription:
      'State the asking price of the property. Please use slider or enter actual selling price in the box below.',
    keepTitle: 'Roughly, what price are you hoping to sell for?',
  },
  {
    sectionKey: 'ownershipProfile',
    taskKey: 'give_your_home_a_story',
    order: 8,
    dropTitle: '',
    dropDescription: null,
    keepTitle: '(commonhold MULTIPART — same 5 fields, duplicate row)',
  },
  {
    sectionKey: 'environmental',
    taskKey: 'Flooding',
    order: 2,
    dropTitle:
      'Has any part of the property (whether buildings or surrounding garden or land) ever been flooded?',
    dropDescription: 'If Yes, please state when the flooding occurred and identify the parts that flooded:',
    keepTitle: '(already asked as the "have_any_part" part of the order-1 MULTIPART)',
  },
  {
    sectionKey: 'rightsAndInformalArrangements',
    taskKey: 'other_rights_or_arrangements',
    order: 6,
    dropTitle: 'Does the seller know if any of the following rights benefit the property:',
    dropDescription: 'Rights of support from adjoining properties',
    keepTitle: 'Does the seller know if the property benefits from any rights of support from adjoining properties?',
  },
  {
    sectionKey: 'rightsAndInformalArrangements',
    taskKey: 'property_rights_and_protections',
    order: 5,
    dropTitle: 'Does the seller know if any of the following rights benefit the property:',
    dropDescription: 'Rights of light',
    keepTitle: 'Does the seller know if the property benefits from any rights of light?',
  },
  {
    sectionKey: 'rightsAndInformalArrangements',
    taskKey: 'shared_services_and_utilities',
    order: 7,
    dropTitle: 'Does the seller know if any of the following rights benefit the property:',
    dropDescription: 'Customary rights (e.g. rights deriving from local traditions)',
    keepTitle:
      'Does the seller know if the property benefits from any customary rights (e.g. rights deriving from local traditions)?',
  },
  {
    sectionKey: 'services',
    taskKey: 'drainage_and_sewerage',
    order: 1,
    dropTitle: 'Is the property connected to mains:',
    dropDescription: 'A foul water drainage?',
    keepTitle: 'Is the property connected to mains foul water drainage?',
  },
  {
    sectionKey: 'services',
    taskKey: 'drainage_and_sewerage',
    order: 2,
    dropTitle: 'Is the property connected to mains:',
    dropDescription: 'Surface water drainage?',
    keepTitle: 'Is the property connected to mains surface water drainage?',
  },
  {
    sectionKey: 'services',
    taskKey: 'drainage_and_sewerage',
    order: 4,
    dropTitle: 'Is sewerage for any part of the  property provided by:',
    dropDescription: 'A sewage treatment plant?',
    keepTitle: 'Is sewerage for any part of the property provided by a sewage treatment plant?',
  },
  {
    sectionKey: 'services',
    taskKey: 'drainage_and_sewerage',
    order: 5,
    dropTitle: 'Is sewerage for any part of the  property provided by:',
    dropDescription: 'A cesspool?',
    keepTitle: 'Is sewerage for any part of the property provided by a cesspool?',
  },
  {
    sectionKey: 'transactionInformation',
    taskKey: 'seller_obligations',
    order: 1,
    dropTitle: 'Will the seller ensure that:',
    dropDescription:
      'All rubbish is removed from the property (including from the loft, garden, outbuildings, garages and sheds) and that the property will be left in a clean and tidy condition?',
    keepTitle:
      'Will the seller ensure that all rubbish is removed from the property (including from the loft, garden, outbuildings, garages and sheds) and that the property will be left in a clean and tidy condition?',
  },
  {
    sectionKey: 'transactionInformation',
    taskKey: 'seller_obligations',
    order: 2,
    dropTitle: 'Will the seller ensure that:',
    dropDescription: 'If light fittings are removed, the fittings will be replaced with ceiling rose, flex, bulb holder and bulb?',
    keepTitle:
      'Will the seller ensure that, if light fittings are removed, the fittings will be replaced with a ceiling rose, flex, bulb holder and bulb?',
  },
  {
    sectionKey: 'transactionInformation',
    taskKey: 'seller_obligations',
    order: 3,
    dropTitle: 'Will the seller ensure that:',
    dropDescription: 'Reasonable care will be taken when removing any other fittings or contents?',
    keepTitle: 'Will the seller ensure that reasonable care will be taken when removing any other fittings or contents?',
  },
  {
    sectionKey: 'transactionInformation',
    taskKey: 'seller_obligations',
    order: 4,
    dropTitle: 'Will the seller ensure that:',
    dropDescription:
      'Keys to all windows and doors and details of alarm codes will be left at the property or with the estate agent?',
    keepTitle:
      'Will the seller ensure that keys to all windows and doors and details of alarm codes will be left at the property or with the estate agent?',
  },
  {
    sectionKey: 'leasehold',
    taskKey: 'ownership_and_management',
    order: 1,
    dropTitle: 'Who owns the freehold?',
    dropDescription: 'A person or company that is not controlled by the tenants',
    keepTitle: 'Is the freehold owned by a person or company that is not controlled by the tenants?',
  },
  {
    sectionKey: 'leasehold',
    taskKey: 'ownership_and_management',
    order: 2,
    dropTitle: 'Who owns the freehold?',
    dropDescription: 'A person or company that the tenants control',
    keepTitle: 'Is the freehold owned by a person or company that is controlled by the tenants?',
  },
  // Found in a follow-up sweep (2026-12-10) after a client report about the
  // task's unrelated "Attached" questions — same title at orders 1 and 2,
  // order 1 has readiness tracking (the usual disambiguator), order 2 does
  // not.
  {
    sectionKey: 'occupiers',
    taskKey: 'vacant_possession',
    order: 2,
    dropTitle: 'Is the property being sold with vacant possession?',
    dropDescription: 'If yes, have all the occupiers over the age of 17 agreed to leave prior to completion?',
    keepTitle: 'Is the property being sold with vacant possession? (order 1, readiness-tracked)',
  },
];

// A second, narrower duplicate shape found in the same full-sweep audit
// (2026-12-10): the exact same question (same title, description AND type)
// seeded twice in one task under two different `order` numbers, both with
// readiness tracking (so the DUPLICATE_QUESTION_RULES readiness===null
// disambiguator doesn't apply here) - e.g. "Does the seller contribute to
// the cost of maintaining the building?" asked at both order 4 and order
// 11 of leasehold/maintenance_and_service_charges. Matched by exact
// content, with the specific `dropOrder` to remove - not by row id, so
// this is safe to run on any environment.
export const EXACT_DUPLICATE_RULES: Array<{
  sectionKey: string;
  taskKey: string;
  title: string;
  description: string | null;
  type: string;
  dropOrder: number;
  keepOrder: number;
}> = [
  {
    sectionKey: 'leasehold',
    taskKey: 'maintenance_and_service_charges',
    title: 'Does the seller contribute to the cost of maintaining the building?',
    description: null,
    type: 'RADIO',
    dropOrder: 11,
    keepOrder: 4,
  },
  // Both of these DATE rows have no `options` array at all - DateQuestion.vue
  // renders by iterating question.options, so with none this would show as
  // an empty/broken question. It's the same title/description/helpText as
  // the sibling UPLOAD row that already does the real job (points: 100 vs
  // 25), so this isn't a second deliberate ask - it's a broken leftover.
  {
    sectionKey: 'landlord_ast',
    taskKey: 'ast_upload',
    title: 'Signed tenancy agreement (PDF)',
    description: "The signed tenancy agreement (assured periodic tenancy since the Renters' Rights Act 2025).",
    type: 'DATE',
    dropOrder: 2,
    keepOrder: 1,
  },
  {
    sectionKey: 'landlord_how_to_rent',
    taskKey: 'how_to_rent_upload',
    title: "Renters' Rights Act Information Sheet served (PDF)",
    description: 'The signed/served copy given to the tenant — keep proof of service.',
    type: 'DATE',
    dropOrder: 2,
    keepOrder: 1,
  },
  // fixturesAndFittings/curtains_and_curtain_rails has a wholesale duplicate
  // "Other Rooms" repeatable item-entry form (same 5 parts: Item Name,
  // Item Description, Inclusion Status, price, photo) seeded twice under
  // different framing copy (curtains vs hardware) - found in the full-sweep
  // audit alongside the room gate/follow-up structural bug (see
  // curtain-room-rules.ts). Matched on the repeatable flag plus identical
  // parts shape, not just title, since "Other Rooms" alone isn't unique
  // enough across this task.
  {
    sectionKey: 'fixturesAndFittings',
    taskKey: 'curtains_and_curtain_rails',
    title: 'Other Rooms',
    description: 'Hardware systems for hanging curtains in additional rooms not listed in previous sections',
    type: 'MULTIPART',
    dropOrder: 8,
    keepOrder: 1,
  },
];

// Stray leftover top-level `title` on MULTIPART rows whose real label lives
// in parts[0].title instead (found in the same audit: two
// fixturesAndFittings/outdoor_area rows - a Greenhouse and a Rotary Line
// item - were both mistitled "Bedroom 3" at the top level, clearly a
// copy-paste leftover from a different task's seeding). Every sibling row
// in this task has a blank top-level title, which is what the frontend
// expects for a MULTIPART question (it reads the label from parts[0]
// instead) - this just removes the stray metadata, it doesn't change what
// renders on screen. Matched by content (sectionKey/taskKey/order/title +
// the part's own title, to make sure this is really the mistitled row and
// not a genuine "Bedroom 3" row elsewhere), not by row id.
export const MISTITLED_QUESTION_RULES: Array<{
  sectionKey: string;
  taskKey: string;
  order: number;
  wrongTitle: string;
  firstPartTitle: string;
}> = [
  {
    sectionKey: 'fixturesAndFittings',
    taskKey: 'outdoor_area',
    order: 7,
    wrongTitle: 'Bedroom 3',
    firstPartTitle: 'Greenhouse',
  },
  {
    sectionKey: 'fixturesAndFittings',
    taskKey: 'outdoor_area',
    order: 12,
    wrongTitle: 'Bedroom 3',
    firstPartTitle: 'Rotary Line',
  },
  // Same leftover pattern, found on curtains_and_curtain_rails's Bedroom 3
  // follow-up after fix-curtains-room-structure stripped its embedded gate
  // part (see curtain-room-rules.ts) — every sibling follow-up in that task
  // has a blank top-level title, this one alone kept "Bedroom 3" from
  // before the gate part was removed.
  {
    sectionKey: 'fixturesAndFittings',
    taskKey: 'curtains_and_curtain_rails',
    order: 14,
    wrongTitle: 'Bedroom 3',
    firstPartTitle: 'Enter your asking price for this item',
  },
];
