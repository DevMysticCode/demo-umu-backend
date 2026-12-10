// One-off (2026-12-10, client report): a handful of RADIO questions carry
// the TA6 paper-form options "Attached" / "To follow" / "None" (or "Not
// applicable") — copied verbatim from the TA6 form, where "Attached" means
// "I've physically clipped a photocopy to this paper form". In this app
// there's no such thing: picking "Attached" just saves the string and
// auto-advances, with nothing anywhere that actually asks for the file.
// Compare the MULTIPART at occupiers/vacant_possession::3, which gets this
// right — a conditional `upload` part that only appears once its sibling
// RADIO part is answered "no".
//
// Each entry names the trigger RADIO question (by sectionKey/taskKey/order)
// and the wording for a new standalone UPLOAD QuestionTemplate inserted
// right after it, wired via QuestionTemplate.dependsOn so it only shows
// when the trigger was answered "attached" — mirrors the cross-question
// skip mechanism already used for central heating's "no heating system"
// branch. Matched by content at apply time (see fixAttachedWithoutUpload),
// not by row id, so this is safe to run on any environment and a no-op
// once applied.
export const ATTACHED_UPLOAD_RULES: Array<{
  sectionKey: string;
  taskKey: string;
  triggerOrder: number;
  triggerTitle: string;
  uploadTitle: string;
  uploadDescription: string | null;
}> = [
  {
    sectionKey: 'services',
    taskKey: 'central_heating',
    triggerOrder: 7,
    triggerTitle:
      'Supply compliance certificates or documentation for the installation or alteration of each heating system (such as a building regulation completion certificate).',
    uploadTitle: 'Upload the compliance certificate(s) or documentation.',
    uploadDescription: 'E.g. a building regulation completion certificate for the heating installation or alteration.',
  },
  {
    sectionKey: 'services',
    taskKey: 'central_heating',
    triggerOrder: 8,
    triggerTitle:
      'If there is more than one heating system, attach answers to the above questions separately for each one.',
    uploadTitle: 'Upload the separate answers/documentation for the additional heating system(s).',
    uploadDescription: 'One attachment per additional heating system, covering the same questions as above.',
  },
  {
    sectionKey: 'occupiers',
    taskKey: 'vacant_possession',
    triggerOrder: 4,
    triggerTitle: 'If the property is not being sold with vacant possession, provide details of their tenancy agreements.',
    uploadTitle: 'Upload the tenancy agreement(s).',
    uploadDescription: null,
  },
];
