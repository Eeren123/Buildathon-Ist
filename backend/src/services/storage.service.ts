import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { env, integrations } from "../config/env";
import { AppError } from "../utils/errors";

/**
 * Object storage: S3-compatible (AWS S3 / Cloudflare R2 via S3_ENDPOINT) when configured,
 * otherwise local disk under LOCAL_STORAGE_DIR (development only).
 * Reports are served through the authenticated API, not through public URLs.
 */
export interface StorageService {
  put(key: string, body: Buffer, contentType: string): Promise<{ key: string; publicUrl: string | null }>;
  get(key: string): Promise<Buffer>;
  readonly kind: "s3" | "local";
}

class S3Storage implements StorageService {
  readonly kind = "s3" as const;
  private readonly client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: Boolean(env.S3_ENDPOINT),
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
  });

  async put(key: string, body: Buffer, contentType: string) {
    await this.client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET!, Key: key, Body: body, ContentType: contentType }));
    return { key, publicUrl: env.S3_PUBLIC_BASE_URL ? `${env.S3_PUBLIC_BASE_URL.replace(/\/$/, "")}/${key}` : null };
  }

  async get(key: string) {
    const res = await this.client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET!, Key: key }));
    if (!res.Body) throw new AppError("NOT_FOUND", "Stored object not found.", 404);
    return Buffer.from(await res.Body.transformToByteArray());
  }
}

class LocalStorage implements StorageService {
  readonly kind = "local" as const;
  private readonly root = path.resolve(env.LOCAL_STORAGE_DIR);

  private resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new AppError("VALIDATION_ERROR", "Invalid storage key.", 400);
    return full;
  }

  async put(key: string, body: Buffer) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body);
    return { key, publicUrl: null };
  }

  async get(key: string) {
    try {
      return await readFile(this.resolve(key));
    } catch {
      throw new AppError("NOT_FOUND", "Stored object not found.", 404);
    }
  }
}

let instance: StorageService | undefined;
export function getStorage(): StorageService {
  instance ??= integrations.s3() ? new S3Storage() : new LocalStorage();
  return instance;
}
