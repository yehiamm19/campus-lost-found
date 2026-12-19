// Item photo storage. The database only stores object keys and small metadata;
// image bytes live here (S3 on AWS, a local directory on a laptop).
//
// Storage mode:
//   - S3_BUCKET set   -> private S3 bucket, accessed with short-lived presigned URLs.
//     Credentials are NOT configured here: the AWS SDK uses the temporary role
//     credentials supplied by the EC2 instance profile (LabRole).
//   - S3_BUCKET empty -> local folder (uploads/), served read-only at /media/... .
//     The directory is a Docker volume, so it survives container recreation.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectVersionsCommand,
  DeleteObjectsCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const config = require('./config');

const { bucket, region, urlSeconds, localDir } = config.photos;
const mode = bucket ? 's3' : 'local';
const client = bucket ? new S3Client({ region }) : null;
const photosEnabled = true;

// Every upload gets its own random key, so replacing a photo is: delete the old
// object + row, then add a new one. Old objects are removed from storage too.
function newPhotoKey(itemId) {
  return `items/${itemId}/${crypto.randomUUID()}.webp`;
}

function localPath(key) {
  const root = path.resolve(localDir);
  const target = path.resolve(root, key);
  if (target === root || !target.startsWith(root + path.sep)) {
    throw new Error('Invalid storage key');
  }
  return target;
}

async function savePhoto(key, buffer) {
  if (mode === 's3') {
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buffer,
      ContentType: 'image/webp',
    }));
    return key;
  }
  const target = localPath(key);
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  await fs.promises.writeFile(target, buffer);
  return key;
}

// Short-lived presigned URL on S3, or a stable local /media URL for laptop use.
async function photoUrl(key) {
  if (!key) return null;
  if (mode === 's3') {
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: urlSeconds });
  }
  return `/media/${key.split('/').map(encodeURIComponent).join('/')}`;
}

// Deletes the object for real, including old S3 versions/delete markers, so an
// old photo does not keep costing storage after it is removed.
async function deletePhoto(key) {
  if (mode === 'local') {
    await fs.promises.rm(localPath(key), { force: true });
    return;
  }
  try {
    const objects = [];
    let keyMarker;
    let versionIdMarker;
    do {
      const page = await client.send(new ListObjectVersionsCommand({
        Bucket: bucket,
        Prefix: key,
        KeyMarker: keyMarker,
        VersionIdMarker: versionIdMarker,
      }));
      for (const version of page.Versions || []) {
        if (version.Key === key) objects.push({ Key: key, VersionId: version.VersionId });
      }
      for (const marker of page.DeleteMarkers || []) {
        if (marker.Key === key) objects.push({ Key: key, VersionId: marker.VersionId });
      }
      if (page.IsTruncated) {
        keyMarker = page.NextKeyMarker;
        versionIdMarker = page.NextVersionIdMarker;
      } else {
        keyMarker = undefined;
      }
    } while (keyMarker);

    if (objects.length > 0) {
      await client.send(new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: objects, Quiet: true },
      }));
    } else {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }
  } catch (err) {
    // If listing versions is not permitted, fall back to a normal delete.
    console.warn(`[storage] Version purge failed for ${key}, using plain delete: ${err.message}`);
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }
}

module.exports = { photosEnabled, storageMode: mode, newPhotoKey, savePhoto, photoUrl, deletePhoto };
