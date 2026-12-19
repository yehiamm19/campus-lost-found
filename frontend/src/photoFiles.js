// Shared client-side photo selection checks (the server validates again).
export const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function validatePhotoSelection(fileList, { maxCount, maxMb = 5 }) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return { files, error: '' };
  if (files.length > maxCount) {
    return { files: [], error: `You can upload at most ${maxCount} photo${maxCount === 1 ? '' : 's'} at a time.` };
  }
  const tooBig = files.find((file) => file.size > maxMb * 1024 * 1024);
  if (tooBig) {
    return { files: [], error: `"${tooBig.name}" is larger than ${maxMb} MB. Choose a smaller image.` };
  }
  const wrongType = files.find((file) => file.type && !ALLOWED_PHOTO_TYPES.includes(file.type));
  if (wrongType) {
    return { files: [], error: `"${wrongType.name}" is not a JPEG, PNG or WebP image.` };
  }
  return { files, error: '' };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
