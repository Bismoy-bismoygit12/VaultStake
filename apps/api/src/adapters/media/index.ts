import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env';

export interface UploadedMediaResult {
  storageKey: string;
  url: string;
  provider: string;
  sizeBytes: number;
}

export interface IMediaStorageAdapter {
  upload(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
  }): Promise<UploadedMediaResult>;
  delete(storageKey: string): Promise<void>;
  readLocal?(storageKey: string): Promise<Buffer | null>;
}

const LOCAL_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');

class LocalMediaStorageAdapter implements IMediaStorageAdapter {
  async upload(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
  }): Promise<UploadedMediaResult> {
    await fs.mkdir(LOCAL_UPLOAD_DIR, { recursive: true });
    const ext = path.extname(params.originalName).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
    const storageKey = `${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    await fs.writeFile(path.join(LOCAL_UPLOAD_DIR, storageKey), params.buffer);
    return {
      storageKey,
      url: `${env.MEDIA_PUBLIC_BASE_URL}/${storageKey}`,
      provider: 'local_dev',
      sizeBytes: params.buffer.byteLength,
    };
  }

  async delete(storageKey: string): Promise<void> {
    const safeKey = path.basename(storageKey);
    await fs.unlink(path.join(LOCAL_UPLOAD_DIR, safeKey)).catch(() => undefined);
  }

  async readLocal(storageKey: string): Promise<Buffer | null> {
    const safeKey = path.basename(storageKey);
    return fs.readFile(path.join(LOCAL_UPLOAD_DIR, safeKey)).catch(() => null);
  }
}

class S3CompatibleMediaAdapter implements IMediaStorageAdapter {
  async upload(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
  }): Promise<UploadedMediaResult> {
    if (!env.MEDIA_S3_ENDPOINT || !env.MEDIA_S3_BUCKET || !env.MEDIA_S3_ACCESS_KEY) {
      throw new Error(
        'Cloud media storage (MEDIA_S3_ENDPOINT, MEDIA_S3_BUCKET, MEDIA_S3_ACCESS_KEY) is not configured.'
      );
    }
    const ext = path.extname(params.originalName).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
    const storageKey = `media/${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`;
    const targetUrl = `${env.MEDIA_S3_ENDPOINT.replace(/\/$/, '')}/${env.MEDIA_S3_BUCKET}/${storageKey}`;

    const res = await fetch(targetUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': params.mimeType,
        Authorization: `Bearer ${env.MEDIA_S3_ACCESS_KEY}`,
      },
      body: new Uint8Array(params.buffer),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      throw new Error(`Cloud storage upload failed with status ${res.status}`);
    }

    return {
      storageKey,
      url: `${env.MEDIA_PUBLIC_BASE_URL.replace(/\/$/, '')}/${storageKey}`,
      provider: 's3_compatible',
      sizeBytes: params.buffer.byteLength,
    };
  }

  async delete(storageKey: string): Promise<void> {
    if (!env.MEDIA_S3_ENDPOINT || !env.MEDIA_S3_BUCKET || !env.MEDIA_S3_ACCESS_KEY) return;
    const targetUrl = `${env.MEDIA_S3_ENDPOINT.replace(/\/$/, '')}/${env.MEDIA_S3_BUCKET}/${storageKey}`;
    await fetch(targetUrl, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${env.MEDIA_S3_ACCESS_KEY}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
}

export const mediaStorageAdapter: IMediaStorageAdapter =
  env.MEDIA_STORAGE_PROVIDER === 's3'
    ? new S3CompatibleMediaAdapter()
    : new LocalMediaStorageAdapter();
