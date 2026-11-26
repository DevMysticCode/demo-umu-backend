import { existsSync } from 'fs';
import { join, normalize, resolve, sep } from 'path';
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Query,
  Res,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import { FilesService } from './files.service';
import {
  PUBLIC_BUCKETS,
  getRemoteObject,
  isRemoteMode,
  isSafeToRenderInline,
} from '../common/storage';

/**
 * Serves the PUBLIC buckets (property-images, job-photos) — in every
 * storage mode (disk, S3, Azure) — behind a signed, time-limited URL
 * instead of a permanent, unsigned one (security retest finding S9).
 *
 * These buckets still have no "owner" to check a signature against —
 * that's unchanged and deliberate: anonymous property-search and
 * job-listing browsing need to load these with no logged-in user at
 * all. What changes is that the exact URL now has to have been minted
 * by this server (FilesService.buildPublicSignedUrl) and expires —
 * previously a disk-mode static mount, a public S3 URL, or a public
 * Azure container URL would all serve the file forever to anyone who
 * ever had the link, with nothing this app could do to stop it.
 *
 * Replaces disk mode's old unsigned static mount in main.ts entirely —
 * that mount is gone, so every public-bucket request now reaches this
 * controller regardless of storage mode.
 */
@SkipThrottle()
@Controller('uploads')
export class PublicUploadsController {
  private readonly uploadsRoot = resolve(process.cwd(), 'uploads');

  constructor(private files: FilesService) {}

  @ApiOperation({
    summary: 'Stream a public bucket file via a signed URL',
    description:
      'Not browsable directly — exp/sig must have been minted by this server (FilesService.buildPublicSignedUrl). No user/ownership check, since these buckets are deliberately visible to anonymous visitors (property search, open job listings) — the signature only proves the link came from us and hasn\'t expired.',
  })
  @ApiParam({ name: 'bucket', description: 'A PUBLIC bucket, e.g. property-images, job-photos.' })
  @ApiParam({ name: 'filename', description: 'The stored filename within that bucket.' })
  @ApiQuery({ name: 'exp', description: 'Unix expiry timestamp.' })
  @ApiQuery({ name: 'sig', description: 'HMAC-SHA256 signature over the path and expiry.' })
  @ApiResponse({ status: 200, description: 'The file content, streamed directly.' })
  @ApiResponse({ status: 403, description: 'Signature missing, invalid, or expired.' })
  @ApiResponse({ status: 404, description: 'Not a public bucket, or file not found.' })
  @Get(':bucket/:filename')
  async serve(
    @Param('bucket') bucket: string,
    @Param('filename') filename: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res() res: Response,
  ) {
    if (
      !bucket ||
      !filename ||
      bucket.includes('..') ||
      filename.includes('..') ||
      bucket.includes('/') ||
      bucket.includes('\\') ||
      filename.startsWith('.') ||
      !PUBLIC_BUCKETS.has(bucket)
    ) {
      throw new NotFoundException('File not found');
    }

    const path = `${bucket}/${filename}`;
    try {
      this.files.verifyPublicSignature(path, sig, exp);
    } catch {
      throw new ForbiddenException('Access denied');
    }

    // Same defence-in-depth headers as the signed-URL FilesController
    // and the old static mount: a locked-down CSP and nosniff in case
    // this is ever interpreted as HTML/SVG, a long cache lifetime since
    // the signature already bounds how long the URL is valid for, plus
    // forcing `attachment` for any extension this upload pipeline
    // couldn't itself have produced.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (!isSafeToRenderInline(filename)) {
      res.setHeader('Content-Disposition', 'attachment');
    }

    if (isRemoteMode) {
      try {
        const obj = await getRemoteObject(path);
        if (obj.contentType) res.set('Content-Type', obj.contentType);
        if (obj.contentLength) res.set('Content-Length', String(obj.contentLength));
        obj.body.pipe(res);
        return;
      } catch (err: any) {
        if (
          err?.statusCode === 404 ||
          err?.code === 'BlobNotFound' ||
          err?.$metadata?.httpStatusCode === 404
        ) {
          throw new NotFoundException('File not found');
        }
        throw err;
      }
    }

    const absolute = normalize(join(this.uploadsRoot, bucket, filename));
    if (!absolute.startsWith(this.uploadsRoot + sep)) {
      throw new BadRequestException('Invalid file path');
    }
    if (!existsSync(absolute)) {
      throw new NotFoundException('File not found');
    }
    res.sendFile(absolute);
  }
}
