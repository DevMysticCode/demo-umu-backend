/**
 * Coverage for getPassportVaultDocuments' "Home records" list.
 *
 * QuestionService.answerQuestion() saves a MULTIPART answer (every
 * "photos"/upload part across the app - by far the most common way a file
 * ends up attached to an answer) into QuestionAnswer.answerJson, not the
 * legacy single QuestionAnswer.fileUrl column. mapAnswerDocs previously
 * only ever looked at fileUrl, so every MULTIPART upload was silently
 * missing from Home records despite being a real, saved answer (client
 * report, 2026-12-02). These tests pin the fix: both shapes must surface,
 * and a plain text-only answer must not.
 */
import { DocumentsService } from './documents.service';

const PASSPORT_ID = 'passport-1';
const OWNER_ID = 'owner-1';

function makeService(answers: any[]) {
  const prismaStub: any = {
    passport: {
      findUnique: jest.fn().mockResolvedValue({
        id: PASSPORT_ID,
        ownerId: OWNER_ID,
        collaborators: [],
      }),
    },
    questionAnswer: {
      findMany: jest.fn().mockResolvedValue(answers),
    },
    userDocument: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const filesStub: any = { buildSignedUrl: jest.fn((path: string) => `/files/${path}?signed=1`) };
  const passportServiceStub: any = {};
  return { svc: new DocumentsService(prismaStub, filesStub, passportServiceStub), filesStub };
}

function baseAnswer(overrides: Partial<any>) {
  return {
    id: 'answer-1',
    accessLevel: 'PRIVATE',
    verifiedAt: null,
    createdAt: new Date('2026-12-01'),
    accessGrants: [],
    fileUrl: null,
    answerJson: null,
    passportQuestion: {
      questionTemplate: { title: 'Boiler photos' },
      passportSectionTask: {
        key: 'task-1',
        passportSection: { key: 'section-1' },
      },
    },
    ...overrides,
  };
}

describe('DocumentsService.getPassportVaultDocuments - home records', () => {
  it('surfaces a legacy single-file answer (QuestionAnswer.fileUrl)', async () => {
    const { svc } = makeService([
      baseAnswer({ fileUrl: '/uploads/property-images/legacy.jpg' }),
    ]);
    const { homeRecords } = await svc.getPassportVaultDocuments(PASSPORT_ID, OWNER_ID);
    expect(homeRecords).toHaveLength(1);
    expect(homeRecords[0].fileUrl).toContain('legacy.jpg');
  });

  it('surfaces every file in a MULTIPART photos answer (answerJson array)', async () => {
    const { svc } = makeService([
      baseAnswer({
        answerJson: {
          photos: [
            { url: '/uploads/property-images/a.jpg', name: 'Boiler front.jpg' },
            { url: '/uploads/property-images/b.jpg', name: 'Boiler label.jpg' },
          ],
        },
      }),
    ]);
    const { homeRecords } = await svc.getPassportVaultDocuments(PASSPORT_ID, OWNER_ID);
    expect(homeRecords).toHaveLength(2);
    expect(homeRecords.map((r: any) => r.title)).toEqual(['Boiler front.jpg', 'Boiler label.jpg']);
    expect(homeRecords[0].id).toBe('answer-1:0');
    expect(homeRecords[1].id).toBe('answer-1:1');
  });

  it('surfaces a file nested in a text-or-upload "both" part ({ text, files })', async () => {
    const { svc } = makeService([
      baseAnswer({
        answerJson: {
          evidence: { text: 'See attached', files: [{ url: '/uploads/property-images/c.jpg' }] },
        },
      }),
    ]);
    const { homeRecords } = await svc.getPassportVaultDocuments(PASSPORT_ID, OWNER_ID);
    expect(homeRecords).toHaveLength(1);
    expect(homeRecords[0].fileUrl).toContain('c.jpg');
  });

  it('does not surface a plain text-only answer', async () => {
    const { svc } = makeService([
      baseAnswer({ answerJson: { property_address: { line1: '1 Example Road' } } }),
    ]);
    const { homeRecords } = await svc.getPassportVaultDocuments(PASSPORT_ID, OWNER_ID);
    expect(homeRecords).toHaveLength(0);
  });

  it('serves a passport-docs file through a signed /files/* URL, not a bare unsigned /uploads/* link', async () => {
    // passport-docs is a PRIVATE bucket (common/storage.ts) - PublicUploadsController
    // 404s anything not in PUBLIC_BUCKETS, so a bare /uploads/passport-docs/...
    // link the server itself generated 404'd every time it was opened
    // (client report, 2026-12-02: "It shows the image but it did not open
    // the file and gives File not found").
    const { svc, filesStub } = makeService([
      baseAnswer({ fileUrl: '/uploads/passport-docs/boiler.jpg' }),
    ]);
    const { homeRecords } = await svc.getPassportVaultDocuments(PASSPORT_ID, OWNER_ID);
    expect(homeRecords).toHaveLength(1);
    expect(filesStub.buildSignedUrl).toHaveBeenCalledWith('passport-docs/boiler.jpg', OWNER_ID);
    expect(homeRecords[0].fileUrl).toMatch(/^https?:\/\/.*\/files\/passport-docs\/boiler\.jpg\?signed=1$/);
  });
});
