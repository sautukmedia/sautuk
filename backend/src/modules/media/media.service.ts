import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { FetchHttpHandler } from '@smithy/fetch-http-handler';
import * as fs from 'fs';
import * as path from 'path';
import { validateUploadFormat } from './upload-format';

@Injectable()
export class MediaService {
  private s3Client: S3Client | null = null;
  private bucketName: string | null = null;
  private region: string | null = null;

  async listImages(cursor: string | undefined, limit: number, search: string) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 60 ||
      typeof search !== 'string' ||
      search.length > 120
    ) {
      throw new BadRequestException('Invalid media search or page size');
    }
    const rows = await this.prisma.media.findMany({
      where: {
        AND: [
          {
            // The stored URL carries the extension verified from the file's
            // bytes; the original filename may have none or a different one.
            OR: ['.jpg', '.jpeg', '.png', '.webp', '.gif'].map((extension) => ({
              s3Url: { endsWith: extension, mode: 'insensitive' as const },
            })),
          },
          { filename: { contains: search.trim(), mode: 'insensitive' } },
        ],
      },
      orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: limit + 1,
      select: { id: true, filename: true, cloudfrontUrl: true, s3Url: true },
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        id: row.id,
        filename: row.filename,
        url: row.cloudfrontUrl || row.s3Url,
      })),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  constructor(private readonly prisma: PrismaService) {
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    const bucket = process.env.AWS_S3_BUCKET;
    const region = process.env.AWS_REGION;

    if (accessKeyId && secretAccessKey && bucket && region) {
      this.bucketName = bucket;
      this.region = region;
      this.s3Client = new S3Client({
        region,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
        requestHandler: new FetchHttpHandler({
          requestTimeout: 60000, // 60 seconds connection/socket timeout
        }),
      });
      console.log(
        '🌲 S3 Client initialized successfully with FetchHttpHandler (30s timeout) for Bun environment.',
      );
    } else {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'Production media requires complete S3 configuration; ephemeral fallback is disabled.',
        );
      }
      console.warn(
        '⚠️ AWS S3 environment variables are incomplete. Serving media uploads via local fallback.',
      );
    }
  }

  async uploadFile(
    file: Express.Multer.File,
  ): Promise<{ id: string; url: string; filename: string }> {
    const format = validateUploadFormat(file.buffer, file.mimetype);
    const fileExtension = format.extension;
    const uniqueFilename = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}${fileExtension}`;
    const s3Key = `sautuk/${uniqueFilename}`;

    if (this.s3Client && this.bucketName && this.region) {
      // S3 upload flow
      try {
        const command = new PutObjectCommand({
          Bucket: this.bucketName,
          Key: s3Key,
          Body: new Uint8Array(file.buffer),
          ContentLength: file.size,
          ContentType: format.mime,
          ContentDisposition: format.attachment ? 'attachment' : 'inline',
        });

        await this.s3Client.send(command);

        // Standard S3 URL
        const s3Url = `https://${this.bucketName}.s3.${this.region}.amazonaws.com/${s3Key}`;

        // If CloudFront URL is provided, map to it, otherwise fallback to S3 URL
        const cloudfrontBase = process.env.CLOUDFRONT_URL;
        const finalUrl = cloudfrontBase
          ? `${cloudfrontBase.replace(/\/$/, '')}/${s3Key}`
          : s3Url;

        // Save media record to DB
        const mediaRecord = await this.prisma.media.create({
          data: {
            filename: file.originalname,
            s3Url: s3Url,
            cloudfrontUrl: finalUrl,
          },
        });

        return {
          id: mediaRecord.id,
          filename: mediaRecord.filename,
          url: finalUrl,
        };
      } catch (error) {
        console.error('❌ AWS S3 Upload failed:', error);
        throw new InternalServerErrorException(
          'Media upload failed. Please retry.',
        );
      }
    } else {
      // Local fallback upload flow (Development/Testing)
      try {
        const uploadDir = path.join(process.cwd(), 'uploads');
        if (!fs.existsSync(uploadDir)) {
          fs.mkdirSync(uploadDir, { recursive: true });
        }

        const filePath = path.join(uploadDir, uniqueFilename);
        fs.writeFileSync(filePath, file.buffer);

        // Build local endpoint access URL
        const port = process.env.PORT ?? 3000;
        const apiBaseUrl = (
          process.env.API_PUBLIC_URL || `http://localhost:${port}`
        ).replace(/\/$/, '');

        const localUrl = `${apiBaseUrl}/media/file/${uniqueFilename}`;

        // Save media record to DB
        const mediaRecord = await this.prisma.media.create({
          data: {
            filename: file.originalname,
            s3Url: localUrl,
            cloudfrontUrl: localUrl,
          },
        });

        return {
          id: mediaRecord.id,
          filename: mediaRecord.filename,
          url: localUrl,
        };
      } catch (error) {
        console.error('❌ Local Storage Upload failed:', error);
        throw new InternalServerErrorException(
          'Media upload failed. Please retry.',
        );
      }
    }
  }
}
