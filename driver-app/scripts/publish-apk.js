// Copies the signed release APK onto the website (client/public/downloads) and writes
// driver-app.json, which the download page and the in-app update notice read.
// Usage: npm run publish:web -- "What changed in this version"
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The first version signed with the current key. Phones refuse it over an older one, so the
// website tells those drivers to uninstall first. Raise this only if the key changes again.
const SIGNED_FROM = 2;

const root = path.resolve(__dirname, '..');
const apk = path.join(root, 'android/app/build/outputs/apk/release/app-release.apk');
const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
const outDir = path.resolve(root, '../client/public/downloads');

if (!fs.existsSync(apk)) {
  console.error('No release APK found. Run "npm run build:apk" first.');
  process.exit(1);
}
const versionCode = Number(gradle.match(/versionCode\s+(\d+)/)[1]);
const versionName = gradle.match(/versionName\s+"([^"]+)"/)[1];
const bytes = fs.readFileSync(apk);

const infoFile = path.join(outDir, 'driver-app.json');
const previous = fs.existsSync(infoFile) ? JSON.parse(fs.readFileSync(infoFile, 'utf8')) : null;
if (previous && previous.versionCode >= versionCode && previous.sha256 !== crypto.createHash('sha256').update(bytes).digest('hex')) {
  console.error(`versionCode ${versionCode} is not higher than the published ${previous.versionCode}. Raise it in android/app/build.gradle and rebuild.`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(apk, path.join(outDir, 'ttms-driver.apk'));
const info = {
  versionName,
  versionCode,
  signedFrom: SIGNED_FROM,
  file: '/downloads/ttms-driver.apk',
  sizeBytes: bytes.length,
  sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  minAndroid: '6.0',
  releasedAt: new Date().toISOString().slice(0, 10),
  notes: process.argv[2] || previous?.notes || 'First release of the TTMS driver app.',
};
fs.writeFileSync(infoFile, `${JSON.stringify(info, null, 2)}\n`);
console.log(`Published TTMS ${versionName} (${versionCode}), ${(bytes.length / 1048576).toFixed(1)} MB, to client/public/downloads`);
