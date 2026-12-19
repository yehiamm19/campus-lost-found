// Converts uploaded photos to WebP so the stored copy is small but keeps good quality.
// Validation happens in two places: magic bytes first (cheap), then sharp decoding.
const sharp = require('sharp');
const { detectImageType } = require('./validation');

class ImageValidationError extends Error {}

// Generous pixel cap that still blocks decompression bombs (e.g. tiny file, huge canvas).
const MAX_INPUT_PIXELS = 25_000_000;

async function convertToWebp(buffer, { maxDimension = 1600, quality = 80 } = {}) {
  if (!detectImageType(buffer)) {
    throw new ImageValidationError('Only JPEG, PNG and WebP images are accepted.');
  }
  try {
    const meta = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    if (!meta || !meta.width || !meta.height) {
      throw new ImageValidationError('One of the selected files is not a valid image.');
    }
    const { data, info } = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate() // apply EXIF orientation, then strip metadata
      .resize({ width: maxDimension, height: maxDimension, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: Math.min(100, Math.max(10, Math.round(quality))), effort: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      data,
      contentType: 'image/webp',
      width: info.width,
      height: info.height,
      bytes: data.length,
    };
  } catch (err) {
    if (err instanceof ImageValidationError) throw err;
    throw new ImageValidationError('One of the selected files could not be read as a valid image.');
  }
}

module.exports = { convertToWebp, ImageValidationError };
