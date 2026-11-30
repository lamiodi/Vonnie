import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure uploads folder exists in backend root
const uploadsDir = path.resolve(__dirname, '../../uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Files land in the uploads folder under an unguessable name. Images keep their
// own extension; videos take theirs from the mimetype so a mislabelled filename
// can't park an unexpected file type in /uploads
const storageFor = (extensionFor) => multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const randomHex = crypto.randomBytes(8).toString('hex');
    cb(null, `${Date.now()}-${randomHex}${extensionFor(file)}`);
  }
});

const imageExtension = (file) => path.extname(file.originalname).toLowerCase() || '.png';

const storage = storageFor(imageExtension);

const fileFilter = (req, file, cb) => {
  const allowedMimes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/svg+xml',
    'image/avif'
  ];

  if (allowedMimes.includes(file.mimetype.toLowerCase())) {
    cb(null, true);
  } else {
    cb(new Error('Only image files (JPEG, PNG, WEBP, GIF, SVG, AVIF) are allowed'));
  }
};

export const uploadImage = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB
  }
});

export const MAX_VIDEO_SIZE_MB = 100;

const VIDEO_EXTENSIONS = {
  'video/mp4': '.mp4',
  'video/x-m4v': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm'
};

const videoExtension = (file) => VIDEO_EXTENSIONS[file.mimetype.toLowerCase()] || '.mp4';
const videoStorage = storageFor(videoExtension);

const videoFileFilter = (req, file, cb) => {
  if (VIDEO_EXTENSIONS[file.mimetype.toLowerCase()]) {
    cb(null, true);
  } else {
    cb(new Error('Only video files (MP4, MOV, WEBM) are allowed'));
  }
};

export const uploadVideo = multer({
  storage: videoStorage,
  fileFilter: videoFileFilter,
  limits: {
    fileSize: MAX_VIDEO_SIZE_MB * 1024 * 1024
  }
});

export const getUploadsDir = () => uploadsDir;
