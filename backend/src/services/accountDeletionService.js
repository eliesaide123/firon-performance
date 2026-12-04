'use strict';

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const { env } = require('../config');
const logger = require('../utils/logger');
const cloudinaryService = require('./cloudinaryService');
const { emitToCoach, emitToUser, disconnectUser } = require('../realtime/emit');

async function removeUploadedAssets(assets) {
  for (const asset of assets) {
    try {
      if (asset.cloudinaryPublicId) {
        await cloudinaryService.destroyAssetOrThrow(asset.cloudinaryPublicId, asset.kind);
      } else if (asset.filename) {
        const filename = path.basename(asset.filename);
        await fs.promises.unlink(path.resolve(env.UPLOAD_DIR, filename)).catch((err) => {
          if (err.code !== 'ENOENT') throw err;
        });
      }
    } catch (err) {
      logger.error(
        { err: err.message, mediaAssetId: String(asset._id) },
        '[account-deletion] media cleanup failed',
      );
      throw new ApiError(
        503,
        'ACCOUNT_MEDIA_DELETE_FAILED',
        'Account media could not be removed, so the account was not deleted. Please try again.',
      );
    }
  }
}

async function deleteAccount(user) {
  const {
    AuditLog,
    Content,
    DietPlan,
    Exercise,
    MealLog,
    MediaAsset,
    Notification,
    Otp,
    SessionRecord,
    TrainingPlan,
    User,
    Video,
    VideoProgress,
    WorkoutLog,
  } = require('../models');
  const userId = user._id;
  const trainerId = user.clientProfile && user.clientProfile.trainerId;
  const uploadedAssets = await MediaAsset.find({ uploadedBy: userId })
    .select('filename cloudinaryPublicId kind')
    .lean();

  await removeUploadedAssets(uploadedAssets);

  const session = await mongoose.startSession();
  let deletedRecords;
  let assignedClientIds = [];
  try {
    await session.withTransaction(async () => {
      const counts = {};
      counts.trainingPlans = (
        await TrainingPlan.deleteMany({ clientId: userId }, { session })
      ).deletedCount;
      counts.dietPlans = (
        await DietPlan.deleteMany({ clientId: userId }, { session })
      ).deletedCount;
      counts.workoutLogs = (
        await WorkoutLog.deleteMany({ userId }, { session })
      ).deletedCount;
      counts.mealLogs = (
        await MealLog.deleteMany({ userId }, { session })
      ).deletedCount;
      counts.sessions = (
        await SessionRecord.deleteMany({ clientId: userId }, { session })
      ).deletedCount;
      counts.videoProgress = (
        await VideoProgress.deleteMany({ userId }, { session })
      ).deletedCount;
      counts.notifications = (
        await Notification.deleteMany({ userId }, { session })
      ).deletedCount;
      counts.otps = (
        await Otp.deleteMany({ $or: [{ userId }, { destination: user.email }] }, { session })
      ).deletedCount;
      counts.mediaAssets = (
        await MediaAsset.deleteMany({ uploadedBy: userId }, { session })
      ).deletedCount;
      counts.auditLogs = (
        await AuditLog.deleteMany(
          { $or: [{ userId }, { entityId: String(userId) }] },
          { session },
        )
      ).deletedCount;

      assignedClientIds = await User.find({
        role: 'client',
        'clientProfile.trainerId': userId,
      })
        .select('_id')
        .session(session)
        .lean()
        .then((clients) => clients.map((client) => client._id));

      await User.updateMany(
        { role: 'client', 'clientProfile.trainerId': userId },
        { $unset: { 'clientProfile.trainerId': 1 } },
        { session },
      );
      await TrainingPlan.updateMany({ trainerId: userId }, { $unset: { trainerId: 1 } }, { session });
      await DietPlan.updateMany({ trainerId: userId }, { $unset: { trainerId: 1 } }, { session });
      await SessionRecord.updateMany({ trainerId: userId }, { $unset: { trainerId: 1 } }, { session });
      await Content.updateMany({ updatedBy: userId }, { $unset: { updatedBy: 1 } }, { session });
      await Exercise.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }, { session });
      await Video.updateMany({ createdBy: userId }, { $unset: { createdBy: 1 } }, { session });
      await MediaAsset.updateMany({ reviewedBy: userId }, { $unset: { reviewedBy: 1 } }, { session });

      const result = await User.deleteOne({ _id: userId }, { session });
      if (result.deletedCount !== 1) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'That account no longer exists');
      }

      counts.account = 1;
      deletedRecords = counts;
    });
  } finally {
    await session.endSession();
  }

  if (uploadedAssets.length) await cloudinaryService.syncUrlsFile();
  if (trainerId) {
    emitToCoach(String(trainerId), 'roster:updated', { trainerId: String(trainerId) });
  }
  for (const clientId of assignedClientIds) {
    emitToUser(clientId, 'roster:updated', {
      clientId: String(clientId),
      trainerId: null,
    });
  }
  await disconnectUser(userId);

  return { deletedRecords, unassignedClients: assignedClientIds.length };
}

module.exports = { deleteAccount };
