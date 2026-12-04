'use strict';

const fs = require('fs');
const path = require('path');
const { v2: cloudinary } = require('cloudinary');
const { env } = require('../config');
const logger = require('../utils/logger');

/**
 * Cloudinary media storage wrapper.
 *
 * Initialises lazily when CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and
 * CLOUDINARY_API_SECRET are all configured. When absent, `isEnabled()` returns
 * false and uploads fall back to local disk (`UPLOAD_DIR`) with zero frontend
 * changes.
 */
let state = 'uninitialised'; // 'uninitialised' | 'ready' | 'disabled'
let syncQueue = Promise.resolve();

function init() {
  if (state !== 'uninitialised') return state === 'ready';

  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    state = 'disabled';
    logger.info('[cloudinary] credentials not set — using local disk storage');
    return false;
  }

  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });

  state = 'ready';
  logger.info({ cloud: env.CLOUDINARY_CLOUD_NAME, folder: env.CLOUDINARY_FOLDER }, '[cloudinary] enabled');
  return true;
}

function isEnabled() {
  return init();
}

/**
 * Uploads a local temp file to Cloudinary without eager transcoding so
 * Free-plan video transformation credits stay minimal.
 */
async function uploadFile(filePath, { kind = 'image', category } = {}) {
  if (!init()) {
    throw new Error('Cloudinary is not configured');
  }

  const resourceType = kind === 'video' ? 'video' : 'image';
  const subFolder = kind === 'video' ? 'videos' : 'images';
  const folder = [env.CLOUDINARY_FOLDER, subFolder].filter(Boolean).join('/');

  const res = await cloudinary.uploader.upload(filePath, {
    resource_type: resourceType,
    folder,
    use_filename: true,
    unique_filename: true,
    ...(category ? { context: { category } } : {}),
  });

  const thumbnailUrl = resourceType === 'video'
    ? cloudinary.url(res.public_id, {
      resource_type: 'video',
      format: 'jpg',
      secure: true,
    })
    : undefined;

  return {
    publicId: res.public_id,
    url: res.secure_url,
    thumbnailUrl,
    sizeBytes: res.bytes,
    width: res.width,
    height: res.height,
    durationSec: typeof res.duration === 'number' ? Math.round(res.duration) : undefined,
  };
}

/** Best-effort delete from Cloudinary. Never throws. */
async function destroyAsset(publicId, kind = 'image') {
  if (!publicId || !init()) return;
  const resourceType = kind === 'video' ? 'video' : 'image';
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  } catch (err) {
    logger.warn({ err: err.message, publicId, resourceType }, '[cloudinary] destroy failed');
  }
}

/** Delete an asset when the caller must not continue while it still exists. */
async function destroyAssetOrThrow(publicId, kind = 'image') {
  if (!publicId) return;
  if (!init()) throw new Error('Cloudinary is not configured');

  const resourceType = kind === 'video' ? 'video' : 'image';
  const result = await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
  if (result.result !== 'ok' && result.result !== 'not found') {
    throw new Error(`Cloudinary destroy returned "${result.result}"`);
  }
}

/**
 * Rewrites `backend/uploads.urls/urls.txt` from scratch with the exact current
 * Cloudinary URLs stored in MongoDB (one URL per line, no stale/old URLs).
 * Serialised and atomic (temp file + rename). Best-effort — never throws.
 */
function syncUrlsFile() {
  syncQueue = syncQueue
    .then(async () => {
      const { MediaAsset } = require('../models');
      const rows = await MediaAsset.find({
        $or: [
          { cloudinaryPublicId: { $exists: true, $ne: null } },
          { url: /^https?:\/\/res\.cloudinary\.com\//i },
        ],
      })
        .select('url')
        .sort({ createdAt: 1 })
        .lean();

      const urls = [...new Set(rows.map((r) => r.url).filter(Boolean))];
      const content = urls.length ? `${urls.join('\n')}\n` : '';

      await fs.promises.mkdir(env.UPLOAD_URLS_DIR, { recursive: true });
      const target = path.join(env.UPLOAD_URLS_DIR, 'urls.txt');
      const tmp = `${target}.tmp`;
      await fs.promises.writeFile(tmp, content, 'utf8');
      await fs.promises.rename(tmp, target);
    })
    .catch((err) => {
      logger.warn({ err: err.message }, '[cloudinary] failed to sync uploads.urls/urls.txt');
    });

  return syncQueue;
}

module.exports = {
  isEnabled,
  uploadFile,
  destroyAsset,
  destroyAssetOrThrow,
  syncUrlsFile,
};
