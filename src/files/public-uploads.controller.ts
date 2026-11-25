import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOperation, ApiParam, ApiResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  PUBLIC_BUCKETS,
  getRemoteObject,
  isAzurePublicViaApi,
  isSafeToRenderInline,
} from '../common/storage';

/**
 * Serves PUBLIC buckets (property-images, job-photos) straight from
 * Blob Storage when AZURE_UPLOADS_PUBLIC_VIA_API=true — i.e. when the
 * storage account has anonymous/public container access disabled, so
 * publicUrlFor() can't hand back a bare container URL for these.
 *
 * Only ever reachable in that one mode; everywhere else these files
 * are served some other way (disk mode's static mount in main.ts, or
 * a direct public container/S3 URL) and this just 404s. No auth here
 * deliberately mirrors that: these buckets are the "no owner to check
 * a signed URL against" exception documented in storage.ts — anyone
 * could already load the plain container/S3 URL in every other mode.
 */
@SkipThrottle()
@Controller('uploads')
export class PublicUploadsController {
  @ApiOperation({
    summary: 'Stream a public bucket file (Azure managed-identity mode only)',
    description:
      'Only active when AZURE_UPLOADS_PUBLIC_VIA_API=true. In every other storage mode, public buckets are served directly from disk, the public Blob container, or S3 — this route 404s.',
  })
  @ApiParam({ name: 'bucket', description: 'A PUBLIC bucket, e.g. property-images, job-photos.' })
  @ApiParam({ name: 'filename', description: 'The stored filename within that bucket.' })
  @ApiResponse({ status: 200, description: 'The file content, streamed directly.' })
  @ApiResponse({ status: 404, description: 'Not in public-via-API mode, bucket is not public, or file not found.' })
  @Get(':bucket/:filename')
  async serve(
    @Param('bucket') bucket: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    if (
      !isAzurePublicViaApi ||
      !PUBLIC_BUCKETS.has(bucket) ||
      bucket.includes('..') ||
      filename.includes('..') ||
      bucket.includes('/') ||
      bucket.includes('\\') ||
      filename.startsWith('.')
    ) {
      throw new NotFoundException('File not found');
    }

    try {
      const obj = await getRemoteObject(`${bucket}/${filename}`);
      // Same defence-in-depth headers as disk mode's static mount
      // (main.ts) and the signed-URL FilesController: a locked-down CSP
      // and nosniff in case this is ever interpreted as HTML/SVG, plus
      // forcing `attachment` for any extension this upload pipeline
      // couldn't itself have produced.
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (!isSafeToRenderInline(filename)) {
        res.setHeader('Content-Disposition', 'attachment');
      }
      if (obj.contentType) res.set('Content-Type', obj.contentType);
      if (obj.contentLength) res.set('Content-Length', String(obj.contentLength));
      obj.body.pipe(res);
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
}
