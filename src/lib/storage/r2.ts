import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";

let client: S3Client | null = null;

function getR2Client(): S3Client {
  if (client) return client;

  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "Cloudflare R2 credentials missing. Ensure R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY are set."
    );
  }

  client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return client;
}

export type UploadResult = {
  key: string;
  publicUrl: string;
};

/**
 * Upload an image buffer or Uint8Array to Cloudflare R2.
 * Returns the permanent public CDN URL and the object key.
 */
export async function uploadToR2(
  key: string,
  data: Buffer | Uint8Array,
  contentType: string = "image/png"
): Promise<UploadResult> {
  const bucketName = process.env.R2_BUCKET_NAME || "alivous";
  const publicUrlBase = (process.env.R2_PUBLIC_URL || "").replace(/\/+$/, "");
  const cleanKey = key.replace(/^\/+/, "");
  const s3 = getR2Client();

  await s3.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: cleanKey,
      Body: data,
      ContentType: contentType,
    })
  );

  const publicUrl = `${publicUrlBase}/${cleanKey}`;
  return { key: cleanKey, publicUrl };
}

/**
 * Delete an object from Cloudflare R2.
 */
export async function deleteFromR2(key: string): Promise<void> {
  const bucketName = process.env.R2_BUCKET_NAME || "alivous";
  const cleanKey = key.replace(/^\/+/, "");
  const s3 = getR2Client();

  await s3.send(
    new DeleteObjectCommand({
      Bucket: bucketName,
      Key: cleanKey,
    })
  );
}

/**
 * Check if an object exists in Cloudflare R2.
 */
export async function existsInR2(key: string): Promise<boolean> {
  try {
    const bucketName = process.env.R2_BUCKET_NAME || "alivous";
    const cleanKey = key.replace(/^\/+/, "");
    const s3 = getR2Client();

    await s3.send(
      new HeadObjectCommand({
        Bucket: bucketName,
        Key: cleanKey,
      })
    );
    return true;
  } catch {
    return false;
  }
}
