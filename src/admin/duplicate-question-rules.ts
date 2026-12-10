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
];
