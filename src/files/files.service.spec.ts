/**
 * Regression coverage for the HMAC-signed file URL flow.
 *
 * The cryptographic heart of /uploads/* auth — if any of these fail,
 * the security model is broken. DB-ownership checks are mocked here;
 * they're covered by the ownership lookup logic itself (userOwnsFilePath).
 */
import { FilesService } from './files.service';

function makeSvc() {
  const prismaStub: any = {
    userDocument: { findFirst: jest.fn().mockResolvedValue(null) },
    questionAnswer: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    marketplacePayment: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  return { svc: new FilesService(prismaStub), prismaStub };
}

describe('FilesService - signing', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'sentinel-secret-at-least-sixteen-chars';
  });

  it('buildSignedUrl produces /files/<path>?u=&exp=&sig=', () => {
    const { svc } = makeSvc();
    const url = svc.buildSignedUrl('documents/abc.pdf', 'user-1');
    expect(url).toMatch(/^\/files\/documents\/abc\.pdf\?/);
    expect(url).toContain('u=user-1');
    expect(url).toContain('exp=');
    expect(url).toMatch(/sig=[0-9a-f]{64}/);
  });

  it('strips leading and trailing slashes from the path', () => {
    const { svc } = makeSvc();
    const url = svc.buildSignedUrl('/documents/abc.pdf/', 'user-1');
    expect(url).toMatch(/^\/files\/documents\/abc\.pdf\?/);
  });

  it('the signature depends on (path, userId, exp) - changing any of them changes the sig', () => {
    const { svc } = makeSvc();
    const a = new URLSearchParams(svc.buildSignedQuery('documents/abc.pdf', 'user-1')).get('sig');
    const b = new URLSearchParams(svc.buildSignedQuery('documents/abc.pdf', 'user-2')).get('sig');
    const c = new URLSearchParams(svc.buildSignedQuery('documents/xyz.pdf', 'user-1')).get('sig');
    expect(a).not.toEqual(b);
    expect(a).not.toEqual(c);
  });
});

describe('FilesService - verifyAndAuthorise', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'sentinel-secret-at-least-sixteen-chars';
  });

  it('accepts a freshly-signed URL when the user owns the document', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.userDocument.findFirst.mockResolvedValue({ id: 'doc-1' });
    const q = svc.buildSignedQuery('documents/abc.pdf', 'user-1');
    const params = new URLSearchParams(q);
    await expect(
      svc.verifyAndAuthorise(
        'documents/abc.pdf',
        params.get('sig')!,
        params.get('exp')!,
        'user-1',
      ),
    ).resolves.toEqual({ userId: 'user-1' });
  });

  it('rejects a tampered signature', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.userDocument.findFirst.mockResolvedValue({ id: 'doc-1' });
    await expect(
      svc.verifyAndAuthorise(
        'documents/abc.pdf',
        'a'.repeat(64), // wrong sig
        String(Math.floor(Date.now() / 1000) + 3600),
        'user-1',
      ),
    ).rejects.toThrow(/signature/i);
  });

  it('rejects when the URL has expired', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.userDocument.findFirst.mockResolvedValue({ id: 'doc-1' });
    const expiredExp = Math.floor(Date.now() / 1000) - 60;
    // We need to use the same exp the sig was generated for.
    const sig = (svc as any).computeSig('documents/abc.pdf', 'user-1', expiredExp);
    await expect(
      svc.verifyAndAuthorise('documents/abc.pdf', sig, String(expiredExp), 'user-1'),
    ).rejects.toThrow(/expired/i);
  });

  it('rejects when the user does not own the file (DB miss)', async () => {
    const { svc } = makeSvc();
    // Both findFirst mocks return null by default
    const q = svc.buildSignedQuery('documents/abc.pdf', 'user-1');
    const params = new URLSearchParams(q);
    await expect(
      svc.verifyAndAuthorise(
        'documents/abc.pdf',
        params.get('sig')!,
        params.get('exp')!,
        'user-1',
      ),
    ).rejects.toThrow(/does not own/i);
  });

  it('owns a file embedded in a MULTIPART answer (answerJson), not just the legacy fileUrl column', async () => {
    const { svc, prismaStub } = makeSvc();
    // A MULTIPART "photos" part's answer, e.g. { photos: [{ url, name }] } -
    // fileUrl itself stays null for these; only answerJson carries the file.
    prismaStub.questionAnswer.findMany.mockResolvedValue([
      {
        fileUrl: null,
        answerJson: { photos: [{ url: '/uploads/passport-docs/abc.jpg', name: 'Boiler.jpg' }] },
        passportQuestion: {
          passportSectionTask: {
            key: 'task-1',
            passportSection: {
              key: 'section-1',
              passport: { ownerId: 'user-1', collaborators: [] },
            },
          },
        },
      },
    ]);
    const q = svc.buildSignedQuery('passport-docs/abc.jpg', 'user-1');
    const params = new URLSearchParams(q);
    await expect(
      svc.verifyAndAuthorise(
        'passport-docs/abc.jpg',
        params.get('sig')!,
        params.get('exp')!,
        'user-1',
      ),
    ).resolves.toEqual({ userId: 'user-1' });
  });

  it('rejects an attempted user-swap (sig issued for user-1, query says user-2)', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.userDocument.findFirst.mockResolvedValue({ id: 'doc-1' });
    const q1 = svc.buildSignedQuery('documents/abc.pdf', 'user-1');
    const params = new URLSearchParams(q1);
    // Pretend the attacker swapped u=user-1 for u=user-2 while reusing
    // the signature. computeSig binds the userId so verify fails.
    await expect(
      svc.verifyAndAuthorise(
        'documents/abc.pdf',
        params.get('sig')!,
        params.get('exp')!,
        'user-2',
      ),
    ).rejects.toThrow(/signature|does not own/i);
  });
});

// Security/launch review finding #12 (2026-11-13): avatars and
// marketplace evidence photos moved from public buckets to this same
// signed-delivery mechanism. These lock in their ownership rules.
describe('FilesService - userOwnsFilePath (avatars, job-evidence)', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'sentinel-secret-at-least-sixteen-chars';
  });

  it('avatars: allows any real, authenticated account (no single relationship covers every surface that shows one)', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.user.findUnique.mockResolvedValue({ id: 'viewer-1' });
    const q = svc.buildSignedQuery('avatars/pic.jpg', 'viewer-1');
    const params = new URLSearchParams(q);

    await expect(
      svc.verifyAndAuthorise('avatars/pic.jpg', params.get('sig')!, params.get('exp')!, 'viewer-1'),
    ).resolves.toEqual({ userId: 'viewer-1' });
    expect(prismaStub.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'viewer-1' },
      select: { id: true },
    });
  });

  it('avatars: rejects when the signed-for account no longer exists', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.user.findUnique.mockResolvedValue(null);
    const q = svc.buildSignedQuery('avatars/pic.jpg', 'deleted-user');
    const params = new URLSearchParams(q);

    await expect(
      svc.verifyAndAuthorise('avatars/pic.jpg', params.get('sig')!, params.get('exp')!, 'deleted-user'),
    ).rejects.toThrow(/does not own/i);
  });

  it('job-evidence: allows the customer on the payment the photo belongs to', async () => {
    const { svc, prismaStub } = makeSvc();
    prismaStub.marketplacePayment.findFirst.mockResolvedValue({ id: 'payment-1' });
    const q = svc.buildSignedQuery('job-evidence/leak.jpg', 'customer-1');
    const params = new URLSearchParams(q);

    await expect(
      svc.verifyAndAuthorise(
        'job-evidence/leak.jpg',
        params.get('sig')!,
        params.get('exp')!,
        'customer-1',
      ),
    ).resolves.toEqual({ userId: 'customer-1' });
    expect(prismaStub.marketplacePayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          evidencePhotos: { has: '/uploads/job-evidence/leak.jpg' },
          OR: [{ customerId: 'customer-1' }, { supplierId: 'customer-1' }],
        }),
      }),
    );
  });

  it('job-evidence: rejects a third party who is neither the customer nor supplier on that payment', async () => {
    const { svc, prismaStub } = makeSvc();
    // No payment matches this user as customer or supplier for this photo.
    prismaStub.marketplacePayment.findFirst.mockResolvedValue(null);
    const q = svc.buildSignedQuery('job-evidence/leak.jpg', 'stranger-1');
    const params = new URLSearchParams(q);

    await expect(
      svc.verifyAndAuthorise(
        'job-evidence/leak.jpg',
        params.get('sig')!,
        params.get('exp')!,
        'stranger-1',
      ),
    ).rejects.toThrow(/does not own/i);
  });
});

// Public-bucket signing (security retest finding S9) — no userId/DB
// ownership involved, unlike the private-file flow above, since these
// buckets are deliberately visible to anonymous visitors.
describe('FilesService - public bucket signing', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'sentinel-secret-at-least-sixteen-chars';
  });

  it('buildPublicSignedUrl produces /uploads/<bucket>/<file>?exp=&sig= with no userId', () => {
    const { svc } = makeSvc();
    const url = svc.buildPublicSignedUrl('property-images', 'abc.jpg');
    expect(url).toMatch(/^\/uploads\/property-images\/abc\.jpg\?/);
    expect(url).not.toContain('u=');
    expect(url).toContain('exp=');
    expect(url).toMatch(/sig=[0-9a-f]{64}/);
  });

  it('verifyPublicSignature accepts a just-minted signature', () => {
    const { svc } = makeSvc();
    const url = svc.buildPublicSignedUrl('job-photos', 'xyz.png');
    const [, query] = url.split('?');
    const params = new URLSearchParams(query);
    expect(() =>
      svc.verifyPublicSignature('job-photos/xyz.png', params.get('sig')!, params.get('exp')!),
    ).not.toThrow();
  });

  it('verifyPublicSignature rejects an expired link', () => {
    const { svc } = makeSvc();
    const url = svc.buildPublicSignedUrl('job-photos', 'xyz.png', -10);
    const [, query] = url.split('?');
    const params = new URLSearchParams(query);
    expect(() =>
      svc.verifyPublicSignature('job-photos/xyz.png', params.get('sig')!, params.get('exp')!),
    ).toThrow(/expired/i);
  });

  it('verifyPublicSignature rejects a tampered path (signature was for a different file)', () => {
    const { svc } = makeSvc();
    const url = svc.buildPublicSignedUrl('job-photos', 'xyz.png');
    const [, query] = url.split('?');
    const params = new URLSearchParams(query);
    expect(() =>
      svc.verifyPublicSignature('job-photos/other.png', params.get('sig')!, params.get('exp')!),
    ).toThrow(/invalid signature/i);
  });

  it('signPublicUrlIfApplicable re-signs a public-bucket path and leaves private buckets untouched', () => {
    const { svc } = makeSvc();
    const signed = svc.signPublicUrlIfApplicable('/uploads/property-images/abc.jpg');
    expect(signed).toMatch(/^\/uploads\/property-images\/abc\.jpg\?exp=\d+&sig=[0-9a-f]{64}$/);

    const privateUnchanged = svc.signPublicUrlIfApplicable('/uploads/documents/abc.pdf');
    expect(privateUnchanged).toBe('/uploads/documents/abc.pdf');
  });

  it('canonicalizePublicUrl strips a previous signature and host down to the bare path', () => {
    const { svc } = makeSvc();
    const signed = svc.buildPublicSignedUrl('property-images', 'abc.jpg');
    const roundTripped = `https://api.example.com${signed}`;
    expect(svc.canonicalizePublicUrl(roundTripped)).toBe('/uploads/property-images/abc.jpg');
  });

  it('canonicalizePublicUrl leaves a non-public-bucket URL unchanged', () => {
    const { svc } = makeSvc();
    expect(svc.canonicalizePublicUrl('/uploads/documents/abc.pdf')).toBe('/uploads/documents/abc.pdf');
  });
});
