#!/usr/bin/env node
'use strict';

/**
 * Seeds ONLY the admin account (`admin@firon.app` / `password1`) without
 * wiping the database or creating any client/trainer accounts.
 *
 * Usage:
 *   npm run seed:admin
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const { connectDB, disconnectDB } = require('../config/db');
const { User } = require('../models');
const { admin } = require('./data/users');

async function main() {
  await connectDB(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/firon_performance');

  const existing = await User.findOne({ email: admin.email });
  if (existing) {
    console.log(`[seed:admin] Admin already exists: ${existing.email} (${existing._id})`);
  } else {
    const { ref: _ref, password, ...fields } = admin;
    const doc = new User(fields);
    if (typeof doc.setPassword === 'function') {
      await doc.setPassword(password);
    } else {
      doc.password = password;
    }
    await doc.save();
    console.log(`[seed:admin] Created admin: ${doc.email} (${doc._id}) · password: ${password}`);
  }

  await disconnectDB();
}

main().catch((err) => {
  console.error('[seed:admin] failed:', err.message);
  process.exit(1);
});
