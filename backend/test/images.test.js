// Unit tests for the WebP conversion pipeline. Run with: npm test (no database needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { convertToWebp, ImageValidationError } = require('../src/images');
const { detectImageType } = require('../src/validation');

async function makeImage(format, width, height) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 190, g: 60, b: 40 } },
  }).toFormat(format).toBuffer();
}

test('detects WebP from magic bytes', () => {
  const fake = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
  assert.equal(detectImageType(fake), 'image/webp');
});

test('converts PNG to WebP and keeps aspect ratio within the limit', async () => {
  const input = await makeImage('png', 400, 300);
  const result = await convertToWebp(input, { maxDimension: 200, quality: 80 });
  assert.equal(result.contentType, 'image/webp');
  assert.equal(result.width, 200);
  assert.equal(result.height, 150);
  assert.equal(detectImageType(result.data), 'image/webp');
  assert.ok(result.bytes > 0);
});

test('converts JPEG to WebP without upscaling small images', async () => {
  const input = await makeImage('jpeg', 120, 90);
  const result = await convertToWebp(input, { maxDimension: 1600, quality: 80 });
  assert.equal(result.width, 120);
  assert.equal(result.height, 90);
  assert.equal(detectImageType(result.data), 'image/webp');
});

test('rejects non-image data and broken images', async () => {
  await assert.rejects(() => convertToWebp(Buffer.from('<script>alert(1)</script>')), ImageValidationError);
  const notAnImage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('not really jpeg')]);
  await assert.rejects(() => convertToWebp(notAnImage), ImageValidationError);
});
