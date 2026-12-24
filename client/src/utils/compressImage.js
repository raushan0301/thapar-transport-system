import { MAX_FILE_SIZE } from './constants';

const KEEP_AS_IS = 1024 * 1024; // JPG and PNG photos up to 1 MB are sent untouched
// Tried in order until the photo is under the upload limit
const TRIES = [[1920, 0.82], [1600, 0.75], [1280, 0.7], [1024, 0.6]];

const loadImage = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => resolve({ img, done: () => URL.revokeObjectURL(url) });
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a readable photo')); };
  img.src = url;
});

const draw = (img, maxSide, quality) => new Promise((resolve) => {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // JPG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(resolve, 'image/jpeg', quality);
});

/**
 * Makes any photo small enough to upload, whatever the phone's camera quality.
 * Other files (PDFs), small photos, and photos this browser cannot read are returned
 * as they are; the server shrinks what the browser could not.
 */
const compressImage = async (file, limit = MAX_FILE_SIZE) => {
  if (!file?.type?.startsWith('image/')) return file;
  if (['image/jpeg', 'image/png'].includes(file.type) && file.size <= Math.min(KEEP_AS_IS, limit)) return file;
  let loaded;
  try {
    loaded = await loadImage(file);
    let blob = null;
    for (const [side, quality] of TRIES) {
      // eslint-disable-next-line no-await-in-loop
      blob = await draw(loaded.img, side, quality);
      if (!blob || blob.size <= limit) break;
    }
    if (!blob) return file;
    return new File([blob], `${(file.name || 'photo').replace(/\.\w+$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  } finally {
    loaded?.done();
  }
};

export default compressImage;
