'use strict';
const { POLICY } = require('./safety-policy');
const PNG_PREFIX = 'data:image/png;base64,';
function decodePng(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > PNG_PREFIX.length + Math.ceil(POLICY.maxImageBytes / 3) * 4 || !dataUrl.startsWith(PNG_PREFIX)) return null;
  const encoded = dataUrl.slice(PNG_PREFIX.length);
  if (!encoded.length || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 33 || bytes.length > POLICY.maxImageBytes || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > POLICY.maxImageEdge || height > POLICY.maxImageEdge || width * height > POLICY.maxImagePixels) return null;
  return { bytes, width, height };
}
module.exports = { decodePng };
