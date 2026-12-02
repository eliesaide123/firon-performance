'use strict';

/**
 * Local-only Cloudinary -> `backend/uploads/` video sync script.
 *
 * 1. Fetches the current list of uploaded videos directly from Cloudinary
 *    (using CLOUDINARY_* credentials in `backend/.env`), and rewrites
 *    `backend/uploads.urls/urls.txt` with one URL per line (no stale URLs).
 * 2. Compares those URLs against files in `backend/uploads/`:
 *    - Downloads any new video not yet present locally
 *    - Skips already-downloaded videos (saves Cloudinary bandwidth)
 *    - Deletes outdated local videos no longer on Cloudinary
 *
 * Usage:
 *   npm run sync:videos                  # fetch videos from Cloudinary & sync locally
 *   npm run sync:videos -- --all         # include images as well as videos
 *   npm run sync:videos -- --dry-run     # preview changes without writing/downloading/deleting
 *   npm run sync:videos -- --from-file   # skip Cloudinary API and sync from existing urls.txt
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { v2: cloudinary } = require('cloudinary');
const env = require('../config/env');

const URLS_FILE = path.join(env.UPLOAD_URLS_DIR, 'urls.txt');
const UPLOADS_DIR = env.UPLOAD_DIR;

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv']);

const args = new Set(process.argv.slice(2));
const includeAll = args.has('--all');
const dryRun = args.has('--dry-run');
const fromFileOnly = args.has('--from-file');

function isVideoUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (/\/video\/upload\//i.test(u.pathname)) return true;
    return VIDEO_EXTS.has(path.extname(u.pathname).toLowerCase());
  } catch {
    return false;
  }
}

function isVideoFilename(name) {
  return VIDEO_EXTS.has(path.extname(name).toLowerCase());
}

/**
 * Lists all uploaded resources in a Cloudinary folder (supports both
 * Cloudinary's Dynamic Folder mode via `asset_folder` and Fixed Folder mode
 * via `public_id` prefix).
 */
async function listCloudinaryFolder(resourceType, folderPath) {
  const urls = [];
  let nextCursor;

  do {
    const res = await cloudinary.api.resources({
      type: 'upload',
      resource_type: resourceType,
      max_results: 500,
      ...(nextCursor ? { next_cursor: nextCursor } : {}),
    });

    for (const item of res.resources || []) {
      const inFolder = !folderPath
        || item.asset_folder === folderPath
        || String(item.public_id || '').startsWith(`${folderPath}/`);
      if (inFolder && item.secure_url) {
        urls.push(item.secure_url);
      }
    }

    nextCursor = res.next_cursor;
  } while (nextCursor);

  return urls;
}

async function fetchUrlsFromCloudinary() {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new Error(
      'Missing CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET in backend/.env',
    );
  }

  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  const videoFolder = [env.CLOUDINARY_FOLDER, 'videos'].filter(Boolean).join('/');
  const videoUrls = await listCloudinaryFolder('video', videoFolder);

  let imageUrls = [];
  if (includeAll) {
    const imageFolder = [env.CLOUDINARY_FOLDER, 'images'].filter(Boolean).join('/');
    imageUrls = await listCloudinaryFolder('image', imageFolder);
  }

  const allUrls = [...new Set([...videoUrls, ...imageUrls])];

  if (!dryRun) {
    await fs.promises.mkdir(env.UPLOAD_URLS_DIR, { recursive: true });
    const content = allUrls.length ? `${allUrls.join('\n')}\n` : '';
    const tmp = `${URLS_FILE}.tmp`;
    await fs.promises.writeFile(tmp, content, 'utf8');
    await fs.promises.rename(tmp, URLS_FILE);
  }

  console.log(
    `[sync:videos] fetched ${allUrls.length} URL(s) from Cloudinary`
    + ` (${env.CLOUDINARY_CLOUD_NAME}/${env.CLOUDINARY_FOLDER})`,
  );
  return allUrls;
}

/**
 * Builds a deterministic, filesystem-safe filename from a Cloudinary URL.
 * If two different URLs share the same basename, appends a short URL hash.
 */
function buildExpectedMap(urls) {
  const byBase = new Map();
  for (const rawUrl of urls) {
    let base;
    try {
      const u = new URL(rawUrl);
      base = path.basename(decodeURIComponent(u.pathname));
    } catch {
      continue;
    }
    base = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    if (!base) continue;
    if (!path.extname(base) && isVideoUrl(rawUrl)) base += '.mp4';
    const list = byBase.get(base) || [];
    list.push(rawUrl);
    byBase.set(base, list);
  }

  const expected = new Map(); // filename -> url
  for (const [base, list] of byBase.entries()) {
    if (list.length === 1) {
      expected.set(base, list[0]);
    } else {
      const ext = path.extname(base);
      const stem = base.slice(0, base.length - ext.length);
      for (const rawUrl of list) {
        const hash = crypto.createHash('sha256').update(rawUrl).digest('hex').slice(0, 8);
        expected.set(`${stem}-${hash}${ext}`, rawUrl);
      }
    }
  }
  return expected;
}

async function downloadFile(url, destPath) {
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const tmpPath = `${destPath}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpPath));
    await fs.promises.rename(tmpPath, destPath);
  } catch (err) {
    await fs.promises.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function main() {
  let targetUrls;

  if (fromFileOnly) {
    if (!fs.existsSync(URLS_FILE)) {
      console.log(`[sync:videos] ${URLS_FILE} does not exist yet — nothing to sync.`);
      return;
    }
    const rawLines = (await fs.promises.readFile(URLS_FILE, 'utf8'))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
    targetUrls = includeAll ? rawLines : rawLines.filter(isVideoUrl);
  } else {
    targetUrls = await fetchUrlsFromCloudinary();
  }

  await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
  const expected = buildExpectedMap(targetUrls);

  const entries = await fs.promises.readdir(UPLOADS_DIR, { withFileTypes: true });
  const existingFiles = new Set();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.') || entry.name.endsWith('.part')) continue;
    if (!includeAll && !isVideoFilename(entry.name)) continue;
    existingFiles.add(entry.name);
  }

  // 1. Delete outdated local files not in Cloudinary
  let deleted = 0;
  for (const filename of existingFiles) {
    if (!expected.has(filename)) {
      if (dryRun) {
        console.log(`[dry-run] delete outdated: ${filename}`);
      } else {
        await fs.promises.unlink(path.join(UPLOADS_DIR, filename));
        console.log(`[-] deleted outdated: ${filename}`);
      }
      deleted += 1;
    }
  }

  // 2. Download new URLs not yet present locally
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const [filename, url] of expected.entries()) {
    const destPath = path.join(UPLOADS_DIR, filename);
    if (existingFiles.has(filename)) {
      const stat = await fs.promises.stat(destPath).catch(() => null);
      if (stat && stat.size > 0) {
        skipped += 1;
        continue;
      }
    }

    if (dryRun) {
      console.log(`[dry-run] download new: ${filename} <- ${url}`);
      downloaded += 1;
      continue;
    }

    try {
      await downloadFile(url, destPath);
      console.log(`[+] downloaded: ${filename}`);
      downloaded += 1;
    } catch (err) {
      console.error(`[!] failed: ${filename} (${err.message})`);
      failed += 1;
    }
  }

  console.log(
    `[sync:videos] done${dryRun ? ' (dry-run)' : ''} — `
    + `downloaded: ${downloaded}, skipped: ${skipped}, deleted: ${deleted}, failed: ${failed}`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('[sync:videos] error:', err.message);
  process.exit(1);
});
