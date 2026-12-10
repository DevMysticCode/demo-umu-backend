// Follow-up to attached-upload-rules.ts (2026-12-10, client UX feedback):
// a separate sibling UPLOAD question (wired via dependsOn) technically
// works, but means picking "Attached" autosaves and navigates away before
// the upload is asked - worse than vacant_possession::3's existing
// correctly-built MULTIPART, where a conditional upload part appears
// inline, under the same question, the instant the triggering answer is
// picked. This converts each trigger RADIO into that same shape: a RADIO
// part (the original Attached/To follow/... choice) plus a conditional
// upload part (conditionalOn/showOnValues, like every other MULTIPART in
// this app), and removes the separate sibling question it replaces.
//
// Matched by content (sectionKey/taskKey/title), not row id, so this is
// safe to run on any environment; idempotent via trigger.type (a RADIO
// already converted to MULTIPART is left alone).
export const INLINE_ATTACHED_UPLOAD_RULES: Array<{
  sectionKey: string;
  taskKey: string;
  triggerTitle: string;
  partKey: string;
  uploadTitle: string;
  uploadDescription: string | null;
}> = [
  {
    sectionKey: 'services',
    taskKey: 'central_heating',
    triggerTitle:
      'Supply compliance certificates or documentation for the installation or alteration of each heating system (such as a building regulation completion certificate).',
    partKey: 'compliance_docs_status',
    uploadTitle: 'Upload the compliance certificate(s) or documentation.',
    uploadDescription: 'E.g. a building regulation completion certificate for the heating installation or alteration.',
  },
  {
    sectionKey: 'services',
    taskKey: 'central_heating',
    triggerTitle:
      'If there is more than one heating system, attach answers to the above questions separately for each one.',
    partKey: 'multi_system_docs_status',
    uploadTitle: 'Upload the separate answers/documentation for the additional heating system(s).',
    uploadDescription: 'One attachment per additional heating system, covering the same questions as above.',
  },
  {
    sectionKey: 'occupiers',
    taskKey: 'vacant_possession',
    triggerTitle: 'If the property is not being sold with vacant possession, provide details of their tenancy agreements.',
    partKey: 'tenancy_docs_status',
    uploadTitle: 'Upload the tenancy agreement(s).',
    uploadDescription: null,
  },
];
