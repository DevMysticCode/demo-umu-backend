/**
 * Adds the new "Surveys" SectionTemplate + its 5 QuestionTemplates, and the
 * 2 new OC1/OC2 QuestionTemplates under the existing "titleDeedsAndPlan"
 * section's "title_deeds_review" task (client request, 2026-12-05 - see
 * prisma/seed.ts's comments on both for the full rationale). Then backfills
 * matching PassportSection/PassportSectionTask/PassportQuestion rows onto
 * every EXISTING passport so these show up without a full re-claim.
 *
 * Deliberately NOT part of prisma/seed.ts's main() — that wipes and fully
 * re-seeds every passport's live data on every run, which would destroy
 * real in-progress passports. This script only ever creates rows that
 * don't already exist.
 *
 * The new "surveys" PassportSection is created with status ACTIVE (not the
 * usual order-based LOCKED-until-previous-section-completes default) for
 * backfilled passports — it's a brand new section being retrofitted onto
 * passports whose unlock cascade has already moved past where it would
 * naturally sit, and it's supplementary upload content, not something that
 * should stay permanently unreachable for an existing passport.
 *
 * Idempotent — safe to re-run.
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register src/scripts/add-surveys-and-title-deeds-oc-questions.ts
 */

import { PrismaClient } from '@prisma/client';
import { SECTION_HELP_CONTENT, TASK_HELP_CONTENT } from '../../prisma/passport-help-content';

const path = require('path');
const fs = require('fs');
const envPath = path.resolve(__dirname, '../../.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const match = line.match(/^([^#=\s]+)\s*=\s*(.*)$/);
    if (match) {
      const [, key, value] = match;
      if (!process.env[key]) process.env[key] = value.trim().replace(/^"|"$/g, '');
    }
  }
}

const prisma = new PrismaClient();

function formatTaskKey(key: string): string {
  return key
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const SURVEYS_SECTION = {
  key: 'surveys',
  title: 'Surveys',
  subtitle: 'Property Surveys and Valuations',
  description: 'Document survey and valuation reports',
  icon: 'surveys',
  order: 19,
};

const SURVEY_TEMPLATES = [
  {
    sectionKey: 'surveys',
    taskKey: 'home_survey_level1',
    title: 'Please upload your Home Survey - Level 1.',
    description: 'A basic condition assessment, if one was carried out.',
    helpText: "If you've already had this done, upload the result below. If not, you can order it from a RICS surveyor yourself, or ask UMovingU to arrange it for you.",
    points: 75,
    order: 1,
  },
  {
    sectionKey: 'surveys',
    taskKey: 'home_survey_level2',
    title: 'Please upload your Home Survey - Level 2.',
    description: 'Condition and defects report for a conventional property, if one was carried out.',
    helpText: "If you've already had this done, upload the result below. If not, you can order it from a RICS surveyor yourself, or ask UMovingU to arrange it for you.",
    points: 75,
    order: 2,
  },
  {
    sectionKey: 'surveys',
    taskKey: 'home_survey_level3',
    title: 'Please upload your Home Survey - Level 3.',
    description: 'A detailed inspection for an older, altered or complex property, if one was carried out.',
    helpText: "If you've already had this done, upload the result below. If not, you can order it from a RICS surveyor yourself, or ask UMovingU to arrange it for you.",
    points: 75,
    order: 3,
  },
  {
    sectionKey: 'surveys',
    taskKey: 'specialist_survey',
    title: 'Please upload any specialist survey reports.',
    description: 'Structural, damp, roof or other specialist investigation, if carried out.',
    helpText: "Only relevant if a specialist survey was commissioned. If you've already had this done, upload the result below, or ask UMovingU to arrange one for you.",
    points: 75,
    order: 4,
  },
  {
    sectionKey: 'surveys',
    taskKey: 'property_valuation',
    title: 'Please upload any independent property valuation.',
    description: 'An independent professional market valuation - not a mortgage lender valuation.',
    helpText: "Only relevant if an independent valuation was carried out. If you've already had this done, upload the result below, or ask UMovingU to arrange one for you.",
    points: 75,
    order: 5,
  },
];

const OC1_TEMPLATE = {
  sectionKey: 'titleDeedsAndPlan',
  taskKey: 'title_deeds_review',
  order: 3,
  points: 50,
  data: {
    title: '',
    description: '',
    type: 'MULTIPART' as const,
    helpText: '',
    parts: [
      {
        type: 'RADIO',
        order: 1,
        title: 'Do you have an OC1 (Search of the Index Map) for this property?',
        options: [
          { label: 'Yes', value: 'yes' },
          { label: 'No', value: 'no' },
        ],
        partKey: 'has_oc1',
        helpText:
          'An OC1 confirms whether the land is registered with HM Land Registry, gives its title number, and shows any pending first-registration applications or cautions against first registration.',
        description: 'If yes, please upload it below. If no, this is optional - you (or your solicitor) can order one from HM Land Registry if needed.',
      },
      {
        type: 'upload',
        order: 2,
        title: 'Please upload your OC1 result.',
        display: 'both',
        partKey: 'oc1_upload',
        required: true,
        placeholder: 'Start typing here.....',
        showOnValues: ['yes'],
        conditionalOn: 'has_oc1',
      },
    ],
    autoSaveOn: { value: 'no', partKey: 'has_oc1' },
  },
};

const OC2_TEMPLATE = {
  sectionKey: 'titleDeedsAndPlan',
  taskKey: 'title_deeds_review',
  order: 4,
  points: 25,
  data: {
    title: '',
    description: '',
    type: 'MULTIPART' as const,
    helpText: '',
    parts: [
      {
        type: 'RADIO',
        order: 1,
        title: 'Do you have an OC2 (Official Search with Priority) for this property?',
        options: [
          { label: 'Yes', value: 'yes' },
          { label: 'No', value: 'no' },
        ],
        partKey: 'has_oc2',
        helpText:
          "An OC2 is normally run by the buyer's own solicitor shortly before completion, to protect their priority against the registered title - it's unusual for a seller to hold one, so only add this if you already have one on file (e.g. from a previous, uncompleted sale).",
        description: "If yes, please upload it below. If no, this is optional - a buyer's solicitor usually runs this one themselves.",
      },
      {
        type: 'upload',
        order: 2,
        title: 'Please upload your OC2 result.',
        display: 'both',
        partKey: 'oc2_upload',
        required: true,
        placeholder: 'Start typing here.....',
        showOnValues: ['yes'],
        conditionalOn: 'has_oc2',
      },
    ],
    autoSaveOn: { value: 'no', partKey: 'has_oc2' },
  },
};

async function main() {
  // ── 1. SectionTemplate ───────────────────────────────────────────────
  const surveysHelp = SECTION_HELP_CONTENT['surveys'];
  const existingSection = await prisma.sectionTemplate.findUnique({ where: { key: SURVEYS_SECTION.key } });
  if (!existingSection) {
    await prisma.sectionTemplate.create({
      data: {
        ...SURVEYS_SECTION,
        helpContent: surveysHelp
          ? {
              sellerGuidance: surveysHelp.sellerGuidance,
              buyerGuidance: surveysHelp.buyerGuidance,
              disclaimer: surveysHelp.disclaimer || null,
            }
          : undefined,
      },
    });
    console.log(`Created SectionTemplate: ${SURVEYS_SECTION.key}`);
  } else {
    console.log(`SectionTemplate already exists: ${SURVEYS_SECTION.key}`);
  }

  // ── 2. Surveys QuestionTemplates ──────────────────────────────────────
  const surveyTemplateIds: Record<string, string> = {};
  for (const t of SURVEY_TEMPLATES) {
    const existing = await prisma.questionTemplate.findFirst({
      where: { sectionKey: t.sectionKey, taskKey: t.taskKey, title: t.title },
    });
    if (existing) {
      surveyTemplateIds[t.taskKey] = existing.id;
      console.log(`  already exists: ${t.sectionKey}.${t.taskKey}`);
      continue;
    }
    const taskHelp = TASK_HELP_CONTENT[`${t.sectionKey}.${t.taskKey}`];
    const created = await prisma.questionTemplate.create({
      data: {
        sectionKey: t.sectionKey,
        taskKey: t.taskKey,
        title: t.title,
        description: t.description,
        helpText: t.helpText,
        helpContent: taskHelp
          ? {
              sellerGuidance: taskHelp.sellerGuidance,
              buyerGuidance: taskHelp.buyerGuidance,
              disclaimer: taskHelp.disclaimer || null,
            }
          : undefined,
        type: 'UPLOAD',
        points: t.points,
        order: t.order,
      },
    });
    surveyTemplateIds[t.taskKey] = created.id;
    console.log(`  created: ${t.sectionKey}.${t.taskKey}`);
  }

  // ── 3. OC1/OC2 QuestionTemplates ──────────────────────────────────────
  let oc1Id: string;
  let oc2Id: string;
  const existingOc1 = await prisma.questionTemplate.findFirst({
    where: { sectionKey: OC1_TEMPLATE.sectionKey, taskKey: OC1_TEMPLATE.taskKey, order: OC1_TEMPLATE.order },
  });
  if (existingOc1) {
    oc1Id = existingOc1.id;
    console.log('  already exists: titleDeedsAndPlan OC1');
  } else {
    const created = await prisma.questionTemplate.create({
      data: {
        sectionKey: OC1_TEMPLATE.sectionKey,
        taskKey: OC1_TEMPLATE.taskKey,
        order: OC1_TEMPLATE.order,
        points: OC1_TEMPLATE.points,
        title: OC1_TEMPLATE.data.title,
        description: OC1_TEMPLATE.data.description,
        type: OC1_TEMPLATE.data.type,
        helpText: OC1_TEMPLATE.data.helpText,
        parts: OC1_TEMPLATE.data.parts,
        autoSaveOn: OC1_TEMPLATE.data.autoSaveOn,
      },
    });
    oc1Id = created.id;
    console.log('  created: titleDeedsAndPlan OC1');
  }

  const existingOc2 = await prisma.questionTemplate.findFirst({
    where: { sectionKey: OC2_TEMPLATE.sectionKey, taskKey: OC2_TEMPLATE.taskKey, order: OC2_TEMPLATE.order },
  });
  if (existingOc2) {
    oc2Id = existingOc2.id;
    console.log('  already exists: titleDeedsAndPlan OC2');
  } else {
    const created = await prisma.questionTemplate.create({
      data: {
        sectionKey: OC2_TEMPLATE.sectionKey,
        taskKey: OC2_TEMPLATE.taskKey,
        order: OC2_TEMPLATE.order,
        points: OC2_TEMPLATE.points,
        title: OC2_TEMPLATE.data.title,
        description: OC2_TEMPLATE.data.description,
        type: OC2_TEMPLATE.data.type,
        helpText: OC2_TEMPLATE.data.helpText,
        parts: OC2_TEMPLATE.data.parts,
        autoSaveOn: OC2_TEMPLATE.data.autoSaveOn,
      },
    });
    oc2Id = created.id;
    console.log('  created: titleDeedsAndPlan OC2');
  }

  // ── 4. Backfill existing passports: titleDeedsAndPlan gets 2 new
  //       PassportQuestion rows under its existing title_deeds_review task.
  const titleDeedsTasks = await prisma.passportSectionTask.findMany({
    where: { key: 'title_deeds_review', passportSection: { key: 'titleDeedsAndPlan' } },
    select: { id: true },
  });
  let ocQuestionsCreated = 0;
  for (const task of titleDeedsTasks) {
    for (const templateId of [oc1Id, oc2Id]) {
      const exists = await prisma.passportQuestion.findFirst({
        where: { passportSectionTaskId: task.id, questionTemplateId: templateId },
      });
      if (exists) continue;
      await prisma.passportQuestion.create({
        data: { passportSectionTaskId: task.id, questionTemplateId: templateId },
      });
      ocQuestionsCreated++;
    }
  }
  console.log(`  ${titleDeedsTasks.length} title_deeds_review tasks checked, ${ocQuestionsCreated} OC1/OC2 questions created`);

  // ── 5. Backfill existing passports: a whole new "surveys" section ────
  const passports = await prisma.passport.findMany({ select: { id: true } });
  let sectionsCreated = 0;
  let tasksCreated = 0;
  let surveyQuestionsCreated = 0;

  for (const passport of passports) {
    let section = await prisma.passportSection.findFirst({
      where: { passportId: passport.id, key: 'surveys' },
    });
    if (!section) {
      section = await prisma.passportSection.create({
        data: {
          passportId: passport.id,
          key: 'surveys',
          title: SURVEYS_SECTION.title,
          subtitle: SURVEYS_SECTION.subtitle,
          description: SURVEYS_SECTION.description,
          imageKey: SURVEYS_SECTION.icon,
          order: SURVEYS_SECTION.order,
          status: 'ACTIVE',
        },
      });
      sectionsCreated++;
    }

    for (const t of SURVEY_TEMPLATES) {
      let task = await prisma.passportSectionTask.findFirst({
        where: { passportSectionId: section.id, key: t.taskKey },
      });
      if (!task) {
        task = await prisma.passportSectionTask.create({
          data: {
            passportSectionId: section.id,
            key: t.taskKey,
            title: formatTaskKey(t.taskKey),
            order: t.order,
          },
        });
        tasksCreated++;
      }

      const templateId = surveyTemplateIds[t.taskKey];
      const existingQuestion = await prisma.passportQuestion.findFirst({
        where: { passportSectionTaskId: task.id, questionTemplateId: templateId },
      });
      if (existingQuestion) continue;
      await prisma.passportQuestion.create({
        data: { passportSectionTaskId: task.id, questionTemplateId: templateId },
      });
      surveyQuestionsCreated++;
    }
  }

  console.log(
    `  ${passports.length} passports checked: ${sectionsCreated} surveys sections created, ${tasksCreated} tasks created, ${surveyQuestionsCreated} questions created`,
  );
  console.log('\nDone.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
