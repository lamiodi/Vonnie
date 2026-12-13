import express from 'express';
import { query, getClient } from '../config/db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { successResponse, errorResponse, notFoundResponse } from '../utils/apiResponse.js';
import { validatePrice, validateDuration, validateStringLength, validateDurationRange } from '../utils/inputValidation.js';
import { ensureMediaTypeColumn, resolveMediaType, syncServiceCover } from '../utils/serviceMedia.js';
import {
  ensureServiceOptionsSchema,
  normalizeAndValidateOptions,
  syncServiceOptions,
  refreshServiceBaseFromOptions,
  SERVICE_OPTIONS_JSON
} from '../utils/serviceOptions.js';

const router = express.Router();

let showOnPublicColumnEnsured = false;
async function ensureShowOnPublicColumn() {
  if (showOnPublicColumnEnsured) return;
  try {
    await query('ALTER TABLE services ADD COLUMN IF NOT EXISTS show_on_public BOOLEAN DEFAULT true');
    showOnPublicColumnEnsured = true;
  } catch (err) {
    console.warn('Notice ensuring show_on_public column:', err.message);
  }
}

// Helper to sync service images
async function syncServiceImages(serviceId, images, clientInstance = null) {
  if (!images || !Array.isArray(images)) return;
  const db = clientInstance || { query };

  await db.query('DELETE FROM service_images WHERE service_id = $1', [serviceId]);

  let primaryImageUrl = null;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const url = typeof img === 'string' ? img : img.image_url;
    if (!url || typeof url !== 'string' || !url.trim()) continue;

    const ranking = (img.ranking !== undefined && img.ranking !== null) ? parseInt(img.ranking, 10) : i + 1;
    const caption = img.caption || null;
    const altText = img.alt_text || null;
    const isPrimary = img.is_primary === true || (primaryImageUrl === null && (i === 0 || ranking === 1));

    if (isPrimary && !primaryImageUrl) {
      primaryImageUrl = url.trim();
    }

    await db.query(
      `INSERT INTO service_images (service_id, image_url, ranking, caption, alt_text, is_primary, media_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [serviceId, url.trim(), isNaN(ranking) ? i + 1 : ranking, caption, altText, isPrimary, resolveMediaType(url, img.media_type)]
    );
  }

  // Mirror the cover onto services.table; a clip never becomes the cover
  await syncServiceCover(db, serviceId);
}

// One service with its options and images, as the create and update responses send it
async function loadServiceWithDetails(db, serviceId) {
  const service = await db.query(
    `SELECT s.*, ${SERVICE_OPTIONS_JSON} AS options FROM services s WHERE s.id = $1`,
    [serviceId]
  );
  const images = await db.query(
    'SELECT * FROM service_images WHERE service_id = $1 ORDER BY ranking ASC, created_at ASC',
    [serviceId]
  );

  const row = service.rows[0];
  row.images = images.rows;
  if (images.rows.length > 0) {
    const coverImage = images.rows.find((img) => img.media_type !== 'video') || images.rows[0];
    row.image_url = coverImage.image_url;
  }
  return row;
}

// Get all services with images
router.get('/', authenticate, async (req, res) => {
  try {
    await ensureShowOnPublicColumn();
    await ensureMediaTypeColumn();
    await ensureServiceOptionsSchema();
    const result = await query(`
      SELECT s.id, s.name, s.description, s.price, s.duration, s.max_duration, s.category, s.image_url,
             COALESCE(s.show_on_public, true) AS show_on_public,
             ${SERVICE_OPTIONS_JSON} AS options,
             COALESCE(
               (
                 SELECT json_agg(
                   json_build_object(
                     'id', si.id,
                     'image_url', si.image_url,
                     'ranking', si.ranking,
                     'caption', si.caption,
                     'alt_text', si.alt_text,
                     'is_primary', si.is_primary,
                     'media_type', COALESCE(si.media_type, 'image'),
                     'created_at', si.created_at
                   ) ORDER BY si.ranking ASC, si.created_at ASC
                 )
                 FROM service_images si
                 WHERE si.service_id = s.id
               ),
               '[]'::json
             ) AS images,
             COALESCE(
               json_agg(
                 json_build_object(
                   'product_id', sp.product_id,
                   'product_name', p.name,
                   'quantity_required', sp.quantity_required
                 )
               ) FILTER (WHERE sp.id IS NOT NULL),
               '[]'
             ) as required_products
      FROM services s
      LEFT JOIN service_products sp ON s.id = sp.service_id
      LEFT JOIN products p ON sp.product_id = p.id
      WHERE s.is_active = true
      GROUP BY s.id
      ORDER BY s.name
    `);
    res.json(result.rows);
  } catch (error) {
    console.error('Get services error:', error);
    res.status(400).json({ error: error.message });
  }
});

// Get service by ID with images
router.get('/:id', authenticate, async (req, res) => {
  try {
    await ensureShowOnPublicColumn();
    await ensureMediaTypeColumn();
    await ensureServiceOptionsSchema();
    const { id } = req.params;
    const result = await query(`
      SELECT s.id, s.name, s.description, s.price, s.duration, s.max_duration, s.category, s.image_url,
             COALESCE(s.show_on_public, true) AS show_on_public,
             ${SERVICE_OPTIONS_JSON} AS options,
             COALESCE(
               (
                 SELECT json_agg(
                   json_build_object(
                     'id', si.id,
                     'image_url', si.image_url,
                     'ranking', si.ranking,
                     'caption', si.caption,
                     'alt_text', si.alt_text,
                     'is_primary', si.is_primary,
                     'media_type', COALESCE(si.media_type, 'image'),
                     'created_at', si.created_at
                   ) ORDER BY si.ranking ASC, si.created_at ASC
                 )
                 FROM service_images si
                 WHERE si.service_id = s.id
               ),
               '[]'::json
             ) AS images
      FROM services s
      WHERE s.id = $1
    `, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Get service error:', error);
    res.status(400).json({ error: error.message });
  }
});


// Create new service
router.post('/', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    await ensureShowOnPublicColumn();
    await ensureMediaTypeColumn();
    await ensureServiceOptionsSchema();
    const { name, description, price, duration, max_duration, category, images, image_url, show_on_public, options } = req.body;
    
    // Validate required fields
    if (!name || !price || !duration) {
      return res.status(400).json(errorResponse(
        'Name, price, and duration are required',
        'MISSING_REQUIRED_FIELDS',
        400
      ));
    }
    
    // Validate service name
    const nameValidation = validateStringLength(name, { min: 2, max: 100 });
    if (!nameValidation.isValid) {
      return res.status(400).json(errorResponse(
        `Service name: ${nameValidation.message}`,
        'INVALID_SERVICE_NAME',
        400
      ));
    }
    
    // Validate price - max 1,000,000
    const priceValidation = validatePrice(Number(price), { min: 0.01, max: 1000000 });
    if (!priceValidation.isValid) {
      return res.status(400).json(errorResponse(
        `Service price: ${priceValidation.message}`,
        'INVALID_SERVICE_PRICE',
        400
      ));
    }
    
    // Validate duration range
    const durationValidation = validateDurationRange(duration, max_duration);
    if (!durationValidation.isValid) {
      return res.status(400).json(errorResponse(
        `Service duration: ${durationValidation.message}`,
        'INVALID_SERVICE_DURATION',
        400
      ));
    }
    
    // Validate description if provided
    if (description) {
      const descValidation = validateStringLength(description, { max: 500, allowEmpty: true });
      if (!descValidation.isValid) {
        return res.status(400).json(errorResponse(
          `Service description: ${descValidation.message}`,
          'INVALID_SERVICE_DESCRIPTION',
          400
        ));
      }
    }
    
    // Validate category if provided
    if (category) {
      const categoryValidation = validateStringLength(category, { max: 50, allowEmpty: true });
      if (!categoryValidation.isValid) {
        return res.status(400).json(errorResponse(
          `Service category: ${categoryValidation.message}`,
          'INVALID_SERVICE_CATEGORY',
          400
        ));
      }
    }

    // Validate options if provided
    const optionsCheck = normalizeAndValidateOptions(options);
    if (!optionsCheck.isValid) {
      return res.status(400).json(errorResponse(optionsCheck.message, 'INVALID_SERVICE_OPTIONS', 400));
    }

    const initialImageUrl = image_url || (Array.isArray(images) && images.length > 0 ? (typeof images[0] === 'string' ? images[0] : images[0]?.image_url) : null);
    const isPublicVisible = show_on_public === undefined ? true : Boolean(show_on_public);

    // The service, its options and its images are saved together or not at all
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const result = await client.query(
        `INSERT INTO services (name, description, price, duration, max_duration, category, image_url, show_on_public)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [name, description || null, price, duration, max_duration || null, category || null, initialImageUrl, isPublicVisible]
      );
      const createdServiceId = result.rows[0].id;

      if (optionsCheck.provided) {
        await syncServiceOptions(client, createdServiceId, optionsCheck.options);
        // The style's own price and time then describe its options
        await refreshServiceBaseFromOptions(client, createdServiceId);
      }

      if (images && Array.isArray(images) && images.length > 0) {
        await syncServiceImages(createdServiceId, images, client);
      }

      const createdService = await loadServiceWithDetails(client, createdServiceId);

      await client.query('COMMIT');

      res.status(201).json(successResponse(createdService, 'Service created successfully', 201));
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Create service error:', error);
    res.status(400).json(errorResponse(error.message, 'SERVICE_CREATION_ERROR', 400));
  }
});

// Update service
router.put('/:id', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    await ensureShowOnPublicColumn();
    await ensureMediaTypeColumn();
    await ensureServiceOptionsSchema();
    const { id } = req.params;
    const { name, description, price, duration, max_duration, category, images, image_url, show_on_public, options } = req.body;
    
    // Validate required fields if provided
    if (name !== undefined && !name) {
      return res.status(400).json(errorResponse(
        'Service name cannot be empty',
        'INVALID_SERVICE_NAME',
        400
      ));
    }
    
    if (price !== undefined && (price === null || price === undefined)) {
      return res.status(400).json(errorResponse(
        'Service price cannot be null',
        'INVALID_SERVICE_PRICE',
        400
      ));
    }
    
    if (duration !== undefined && (duration === null || duration === undefined)) {
      return res.status(400).json(errorResponse(
        'Service duration cannot be null',
        'INVALID_SERVICE_DURATION',
        400
      ));
    }
    
    // Validate service name if provided
    if (name !== undefined) {
      const nameValidation = validateStringLength(name, { min: 2, max: 100 });
      if (!nameValidation.isValid) {
        return res.status(400).json(errorResponse(
          `Service name: ${nameValidation.message}`,
          'INVALID_SERVICE_NAME',
          400
        ));
      }
    }
    
    // Validate price if provided
    if (price !== undefined) {
      const priceValidation = validatePrice(Number(price), { min: 0.01, max: 1000000 });
      if (!priceValidation.isValid) {
        return res.status(400).json(errorResponse(
          `Service price: ${priceValidation.message}`,
          'INVALID_SERVICE_PRICE',
          400
        ));
      }
    }
    
    // Validate description if provided
    if (description !== undefined) {
      const descValidation = validateStringLength(description, { max: 500, allowEmpty: true });
      if (!descValidation.isValid) {
        return res.status(400).json(errorResponse(
          `Service description: ${descValidation.message}`,
          'INVALID_SERVICE_DESCRIPTION',
          400
        ));
      }
    }
    
    // Validate category if provided
    if (category !== undefined) {
      const categoryValidation = validateStringLength(category, { max: 50, allowEmpty: true });
      if (!categoryValidation.isValid) {
        return res.status(400).json(errorResponse(
          `Service category: ${categoryValidation.message}`,
          'INVALID_SERVICE_CATEGORY',
          400
        ));
      }
    }
    
    // Validate options if provided
    const optionsCheck = normalizeAndValidateOptions(options);
    if (!optionsCheck.isValid) {
      return res.status(400).json(errorResponse(optionsCheck.message, 'INVALID_SERVICE_OPTIONS', 400));
    }

    // Get current service data to merge with updates
    const currentResult = await query(
      'SELECT name, description, price, duration, max_duration, category, image_url, COALESCE(show_on_public, true) AS show_on_public FROM services WHERE id = $1',
      [id]
    );

    if (currentResult.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Service not found'));
    }

    const currentService = currentResult.rows[0];
    const updatedService = {
      name: name !== undefined ? name : currentService.name,
      description: description !== undefined ? description : currentService.description,
      price: price !== undefined ? price : currentService.price,
      duration: duration !== undefined ? duration : currentService.duration,
      max_duration: max_duration !== undefined ? max_duration : currentService.max_duration,
      category: category !== undefined ? category : currentService.category,
      image_url: image_url !== undefined ? image_url : currentService.image_url,
      show_on_public: show_on_public !== undefined ? Boolean(show_on_public) : currentService.show_on_public
    };

    // Validate duration range with merged values
    const durationValidation = validateDurationRange(updatedService.duration, updatedService.max_duration);
    if (!durationValidation.isValid) {
      return res.status(400).json(errorResponse(
        `Service duration: ${durationValidation.message}`,
        'INVALID_SERVICE_DURATION',
        400
      ));
    }

    // The service, its options and its images are saved together or not at all
    const client = await getClient();
    try {
      await client.query('BEGIN');

      await client.query(
        `UPDATE services
         SET name = $1, description = $2, price = $3, duration = $4, max_duration = $5, category = $6, image_url = $7, show_on_public = $8, updated_at = CURRENT_TIMESTAMP
         WHERE id = $9`,
        [updatedService.name, updatedService.description, updatedService.price, updatedService.duration, updatedService.max_duration, updatedService.category, updatedService.image_url, updatedService.show_on_public, id]
      );

      if (optionsCheck.provided) {
        await syncServiceOptions(client, id, optionsCheck.options);
      }
      // While the style has options, its own price and time describe them
      await refreshServiceBaseFromOptions(client, id);

      // If images array is provided, sync images and ranking
      if (images !== undefined && Array.isArray(images)) {
        await syncServiceImages(id, images, client);
      }

      const savedService = await loadServiceWithDetails(client, id);

      await client.query('COMMIT');

      res.json(successResponse(savedService, 'Service updated successfully'));
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Update service error:', error);
    res.status(400).json(errorResponse(error.message, 'SERVICE_UPDATE_ERROR', 400));
  }
});

// Toggle service visibility on public booking page
router.patch('/:id/public-visibility', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    await ensureShowOnPublicColumn();
    await ensureMediaTypeColumn();
    const { id } = req.params;
    const { show_on_public } = req.body;

    if (typeof show_on_public !== 'boolean') {
      return res.status(400).json(errorResponse('show_on_public must be a boolean', 'INVALID_VISIBILITY_VALUE', 400));
    }

    const result = await query(
      `UPDATE services
       SET show_on_public = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING id, name, show_on_public`,
      [show_on_public, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Service not found'));
    }

    res.json(successResponse(result.rows[0], `Service ${show_on_public ? 'shown on' : 'hidden from'} public booking page`));
  } catch (error) {
    console.error('Toggle service public visibility error:', error);
    res.status(400).json(errorResponse(error.message, 'SERVICE_VISIBILITY_UPDATE_ERROR', 400));
  }
});

// ─────────────────────────────────────────────────────────────
// SERVICE IMAGES & RANKING MANAGEMENT ENDPOINTS
// ─────────────────────────────────────────────────────────────

// Get all images for a specific service
router.get('/:id/images', authenticate, async (req, res) => {
  const { id } = req.params;
  try {
    await ensureMediaTypeColumn();
    const result = await query(
      'SELECT * FROM service_images WHERE service_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );
    res.json(successResponse(result.rows, 'Service images retrieved successfully'));
  } catch (error) {
    console.error('Get service images error:', error);
    res.status(400).json(errorResponse(error.message, 'SERVICE_IMAGES_FETCH_ERROR', 400));
  }
});

// Add image(s) to a service
router.post('/:id/images', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { id } = req.params;
  const { image_url, ranking, caption, alt_text, is_primary, images } = req.body;

  try {
    await ensureMediaTypeColumn();
    const svcCheck = await query('SELECT id FROM services WHERE id = $1', [id]);
    if (svcCheck.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Service', id));
    }

    if (Array.isArray(images) && images.length > 0) {
      for (let i = 0; i < images.length; i++) {
        const item = images[i];
        const url = typeof item === 'string' ? item : item.image_url;
        if (!url) continue;

        const mediaType = resolveMediaType(url, typeof item === 'string' ? undefined : item.media_type);
        const maxRankRes = await query('SELECT COALESCE(MAX(ranking), 0) AS max_rank FROM service_images WHERE service_id = $1', [id]);
        const nextRank = (item.ranking !== undefined && item.ranking !== null) ? parseInt(item.ranking, 10) : parseInt(maxRankRes.rows[0].max_rank, 10) + 1;
        // A clip only becomes primary when the caller insists; the cover stays a photo
        const isPrim = mediaType === 'image' && (item.is_primary === true || (parseInt(maxRankRes.rows[0].max_rank, 10) === 0 && i === 0));

        if (isPrim) {
          await query('UPDATE service_images SET is_primary = false WHERE service_id = $1', [id]);
          await query('UPDATE services SET image_url = $1 WHERE id = $2', [url, id]);
        }

        await query(
          `INSERT INTO service_images (service_id, image_url, ranking, caption, alt_text, is_primary, media_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, url, nextRank, item.caption || null, item.alt_text || null, isPrim, mediaType]
        );
      }
    } else {
      if (!image_url || typeof image_url !== 'string') {
        return res.status(400).json(errorResponse('Image URL is required', 'MISSING_IMAGE_URL', 400));
      }

      const mediaType = resolveMediaType(image_url, req.body.media_type);
      const maxRankRes = await query('SELECT COALESCE(MAX(ranking), 0) AS max_rank FROM service_images WHERE service_id = $1', [id]);
      const currentMax = parseInt(maxRankRes.rows[0].max_rank, 10);
      const chosenRank = (ranking !== undefined && ranking !== null) ? parseInt(ranking, 10) : currentMax + 1;
      const isPrim = mediaType === 'image' && (is_primary === true || currentMax === 0 || chosenRank === 1);

      if (isPrim) {
        await query('UPDATE service_images SET is_primary = false WHERE service_id = $1', [id]);
        await query('UPDATE services SET image_url = $1 WHERE id = $2', [image_url.trim(), id]);
      }

      await query(
        `INSERT INTO service_images (service_id, image_url, ranking, caption, alt_text, is_primary, media_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, image_url.trim(), chosenRank, caption || null, alt_text || null, isPrim, mediaType]
      );
    }

    const allImages = await query(
      'SELECT * FROM service_images WHERE service_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );

    res.status(201).json(successResponse(allImages.rows, 'Service image(s) added successfully', 201));
  } catch (error) {
    console.error('Add service image error:', error);
    res.status(400).json(errorResponse(error.message, 'ADD_SERVICE_IMAGE_ERROR', 400));
  }
});

// Batch update image rankings for a service
router.put('/:id/images/ranking', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { id } = req.params;
  const { rankings } = req.body; // Array of { id: imageId, ranking: number }

  if (!Array.isArray(rankings) || rankings.length === 0) {
    return res.status(400).json(errorResponse('Rankings array is required', 'INVALID_RANKINGS', 400));
  }

  const client = await getClient();
  try {
    await ensureMediaTypeColumn();
    await client.query('BEGIN');

    for (const item of rankings) {
      if (!item.id || item.ranking === undefined) continue;
      await client.query(
        'UPDATE service_images SET ranking = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND service_id = $3',
        [parseInt(item.ranking, 10), item.id, id]
      );
    }

    // Rank #1 photo becomes the cover and is mirrored to services.image_url
    await syncServiceCover(client, id);

    await client.query('COMMIT');

    const updated = await query(
      'SELECT * FROM service_images WHERE service_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );

    res.json(successResponse(updated.rows, 'Service image rankings updated successfully'));
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Update service image rankings error:', error);
    res.status(400).json(errorResponse(error.message, 'UPDATE_SERVICE_RANKING_ERROR', 400));
  } finally {
    client.release();
  }
});

// Update a single service image (ranking, caption, alt_text, is_primary, etc.)
router.put('/images/:imageId', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { imageId } = req.params;
  const { ranking, caption, alt_text, is_primary, image_url, media_type } = req.body;

  try {
    await ensureMediaTypeColumn();
    const existing = await query('SELECT * FROM service_images WHERE id = $1', [imageId]);
    if (existing.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Service Image', imageId));
    }

    const current = existing.rows[0];
    const newRank = ranking !== undefined ? parseInt(ranking, 10) : current.ranking;
    const newCaption = caption !== undefined ? caption : current.caption;
    const newAltText = alt_text !== undefined ? alt_text : current.alt_text;
    const newUrl = image_url !== undefined ? image_url : current.image_url;
    const newType = resolveMediaType(newUrl, media_type !== undefined ? media_type : current.media_type);
    const newIsPrimary = is_primary !== undefined ? is_primary : current.is_primary;


    if (newIsPrimary && newType === 'image') {
      await query('UPDATE service_images SET is_primary = false WHERE service_id = $1', [current.service_id]);
      await query('UPDATE services SET image_url = $1 WHERE id = $2', [newUrl, current.service_id]);
    }

    const result = await query(
      `UPDATE service_images
       SET ranking = $1, caption = $2, alt_text = $3, image_url = $4, is_primary = $5, media_type = $6, updated_at = CURRENT_TIMESTAMP
       WHERE id = $7
       RETURNING *`,
      [newRank, newCaption, newAltText, newUrl, newIsPrimary, newType, imageId]
    );

    await syncServiceCover({ query }, current.service_id);

    res.json(successResponse(result.rows[0], 'Service image updated successfully'));
  } catch (error) {
    console.error('Update service image error:', error);
    res.status(400).json(errorResponse(error.message, 'UPDATE_SERVICE_IMAGE_ERROR', 400));
  }
});

// Delete a single service image
router.delete('/images/:imageId', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { imageId } = req.params;

  try {
    await ensureMediaTypeColumn();
    const existing = await query('SELECT * FROM service_images WHERE id = $1', [imageId]);
    if (existing.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Service Image', imageId));
    }

    const img = existing.rows[0];
    await query('DELETE FROM service_images WHERE id = $1', [imageId]);

    // The next photo in line takes over as cover (nothing does if only clips remain)
    await syncServiceCover({ query }, img.service_id);

    const remaining = await query(
      'SELECT * FROM service_images WHERE service_id = $1 ORDER BY ranking ASC, created_at ASC',
      [img.service_id]
    );

    res.json(successResponse({ deletedId: imageId, remaining: remaining.rows }, 'Service image deleted successfully'));
  } catch (error) {
    console.error('Delete service image error:', error);
    res.status(400).json(errorResponse(error.message, 'DELETE_SERVICE_IMAGE_ERROR', 400));
  }
});


// Delete service
router.delete('/:id', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  try {
    const { id } = req.params;
    
    // Check if service has existing bookings in booking_services (bookings has no service_id column)
    const bookingsResult = await query(
      'SELECT COUNT(*) FROM booking_services WHERE service_id = $1',
      [id]
    );
    
    if (parseInt(bookingsResult.rows[0].count) > 0) {
      return res.status(400).json({ 
        error: 'Cannot delete service with existing bookings. Archive instead.' 
      });
    }
    
    const result = await query(
      'DELETE FROM services WHERE id = $1 RETURNING *',
      [id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    
    res.json({ message: 'Service deleted successfully' });
  } catch (error) {
    console.error('Delete service error:', error);
    res.status(400).json({ error: error.message });
  }
});

export default router;
