const express = require('express');
const PlayaController = require('../controllers/PlayaController');
const { authenticateUser, requireAdmin, checkPlayaAccess } = require('../middleware/auth');
const { imageBody } = require('../middleware/imageUpload');

const router = express.Router();

/**
 * @route GET /api/playas
 * @desc Get all playas (filtered by user type)
 * @access Private
 */
router.get('/', authenticateUser, PlayaController.getAllPlayas);

/**
 * @route POST /api/playas
 * @desc Create new playa (Admin only)
 * @access Private - Admin
 */
router.post('/', authenticateUser, requireAdmin, PlayaController.createPlaya);

/**
 * @route PUT /api/playas/:id
 * @desc Update playa (Admin only)
 * @access Private - Admin
 */
router.put('/:id', authenticateUser, requireAdmin, PlayaController.updatePlaya);

/**
 * @route DELETE /api/playas/:id
 * @desc Delete playa (Admin only)
 * @access Private - Admin
 */
router.delete('/:id', authenticateUser, requireAdmin, PlayaController.deletePlaya);

/**
 * @route POST /api/playas/:id/regenerate-cam-token
 * @desc Regenerate the per-playa camera token (Admin only)
 * @access Private - Admin
 */
router.post('/:id/regenerate-cam-token', authenticateUser, requireAdmin, PlayaController.regenerateCamToken);

/**
 * @route PUT /api/playas/:id/image
 * @desc Replace the playa photo; the body is the image (JPG, PNG or WebP, max 5 MB)
 * @access Private - Admin
 */
router.put('/:id/image', authenticateUser, requireAdmin, imageBody, PlayaController.uploadImage);

/**
 * @route DELETE /api/playas/:id/image
 * @desc Remove the playa photo
 * @access Private - Admin
 */
router.delete('/:id/image', authenticateUser, requireAdmin, PlayaController.deleteImage);

/**
 * @route GET /api/playas/:id
 * @desc Get specific playa details
 * @access Private - Admin or assigned employee
 */
router.get('/:id', authenticateUser, checkPlayaAccess, PlayaController.getPlayaById);

/**
 * @route POST /api/playas/:id/abrir
 * @desc Open playa
 * @access Private - Admin or assigned employee
 */
router.post('/:id/abrir', authenticateUser, checkPlayaAccess, PlayaController.abrirPlaya);

/**
 * @route POST /api/playas/:id/cerrar
 * @desc Close playa
 * @access Private - Admin or assigned employee
 */
router.post('/:id/cerrar', authenticateUser, checkPlayaAccess, PlayaController.cerrarPlaya);

module.exports = router;