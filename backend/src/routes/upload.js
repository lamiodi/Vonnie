import express from 'express';
import { uploadImage } from '../middleware/upload.js';
import { authenticate } from '../middleware/auth.js';
import { successResponse, errorResponse } from '../utils/apiResponse.js';

const router = express.Router();

// Single image upload
router.post('/image', authenticate, (req, res) => {
  uploadImage.single('image')(req, res, (err) => {
    if (err) {
      console.error('Upload error:', err);
      return res.status(400).json(errorResponse(err.message, 'UPLOAD_ERROR', 400));
    }

    if (!req.file) {
      return res.status(400).json(errorResponse('No image file provided', 'MISSING_FILE', 400));
    }

    const fileUrl = `/uploads/${req.file.filename}`;
    return res.status(201).json(successResponse({
      url: fileUrl,
      filename: req.file.filename,
      size: req.file.size,
      mimetype: req.file.mimetype
    }, 'Image uploaded successfully', 201));
  });
});

// Multiple images upload (up to 10)
router.post('/images', authenticate, (req, res) => {
  uploadImage.array('images', 10)(req, res, (err) => {
    if (err) {
      console.error('Multi-upload error:', err);
      return res.status(400).json(errorResponse(err.message, 'UPLOAD_ERROR', 400));
    }

    if (!req.files || req.files.length === 0) {
      return res.status(400).json(errorResponse('No image files provided', 'MISSING_FILES', 400));
    }

    const uploaded = req.files.map(f => ({
      url: `/uploads/${f.filename}`,
      filename: f.filename,
      size: f.size,
      mimetype: f.mimetype
    }));

    return res.status(201).json(successResponse(uploaded, 'Images uploaded successfully', 201));
  });
});

export default router;
