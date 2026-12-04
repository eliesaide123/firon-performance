'use strict';

const router = require('express').Router();
const ctrl = require('../controllers/profile.controller');
const { validate } = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/auth');
const v = require('../validators/profile.validators');

router.use(requireAuth);

router.get('/', ctrl.get);
router.put('/', validate(v.updateProfile), ctrl.update);
router.put('/client-details', validate(v.clientDetails), ctrl.updateClientDetails);
router.put('/password', validate(v.changePassword), ctrl.changePassword);
router.get('/progress', ctrl.progress);
router.delete('/account', requireRole('client'), ctrl.deactivateAccount);
router.delete('/account/permanent', requireRole('client'), ctrl.permanentlyDeleteAccount);

module.exports = router;
