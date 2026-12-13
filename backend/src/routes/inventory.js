import express from 'express';
import { query, getClient } from '../config/db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { sendEmail, sendInventoryAlert } from '../services/email.js';
import { successResponse, errorResponse, notFoundResponse, validationErrorResponse } from '../utils/apiResponse.js';
import { validateRequiredFields } from '../utils/validation.js';

const router = express.Router();

// Helper to sync product images
async function syncProductImages(productId, images, clientInstance = null) {
  if (!images || !Array.isArray(images)) return;
  const db = clientInstance || { query };

  await db.query('DELETE FROM product_images WHERE product_id = $1', [productId]);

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
      `INSERT INTO product_images (product_id, image_url, ranking, caption, alt_text, is_primary)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [productId, url.trim(), isNaN(ranking) ? i + 1 : ranking, caption, altText, isPrimary]
    );
  }

  // Update primary image_url on products table
  await db.query('UPDATE products SET image_url = $1 WHERE id = $2', [primaryImageUrl || null, productId]);
}

// Get all products with ordered images
router.get('/', authenticate, async (req, res) => {
  try {
    const result = await query(`
      SELECT p.*,
             COALESCE(
               (
                 SELECT json_agg(
                   json_build_object(
                     'id', pi.id,
                     'image_url', pi.image_url,
                     'ranking', pi.ranking,
                     'caption', pi.caption,
                     'alt_text', pi.alt_text,
                     'is_primary', pi.is_primary,
                     'created_at', pi.created_at
                   ) ORDER BY pi.ranking ASC, pi.created_at ASC
                 )
                 FROM product_images pi
                 WHERE pi.product_id = p.id
               ),
               '[]'::json
             ) AS images
      FROM products p
      WHERE p.is_active = true
      ORDER BY p.name
    `);
    res.json(successResponse(result.rows, 'Products retrieved successfully'));
  } catch (error) {
    console.error('Get products error:', error);
    res.status(400).json(errorResponse(error.message, 'INVENTORY_FETCH_ERROR', 400));
  }
});

// Add new product
router.post('/', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { name, description, sku, price, category, stock_level, stock_by_size, images, image_url } = req.body;

  // Validate required fields
  const requiredFields = ['name', 'price', 'category'];
  // If stock_by_size is provided, stock_level is optional (will be calculated)
  // Otherwise stock_level is required
  if (!stock_by_size) {
    requiredFields.push('stock_level');
  }

  const validation = validateRequiredFields(req.body, requiredFields);

  if (!validation.isValid) {
    return res.status(400).json(validationErrorResponse(validation.missingFields, validation.error));
  }

  // Validate data types and ranges
  if (typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json(errorResponse('Product name must be a non-empty string', 'INVALID_PRODUCT_NAME', 400));
  }

  const numericPrice = Number(price);
  if (isNaN(numericPrice) || numericPrice <= 0) {
    return res.status(400).json(errorResponse('Product price must be a positive number', 'INVALID_PRODUCT_PRICE', 400));
  }
  
  if (numericPrice > 1000000) {
    return res.status(400).json(errorResponse('Product price cannot exceed ₦1,000,000', 'INVALID_PRODUCT_PRICE', 400));
  }

  if (typeof category !== 'string' || category.trim().length === 0) {
    return res.status(400).json(errorResponse('Product category must be a non-empty string', 'INVALID_PRODUCT_CATEGORY', 400));
  }

  let finalStockLevel = stock_level || 0;
  let finalStockBySize = stock_by_size || {};

  if (stock_by_size) {
    if (typeof stock_by_size !== 'object') {
      return res.status(400).json(errorResponse('Stock by size must be an object', 'INVALID_STOCK_BY_SIZE', 400));
    }
    // Calculate total stock from sizes
    finalStockLevel = Object.values(stock_by_size).reduce((sum, val) => sum + (Number(val) || 0), 0);
  } else if (typeof stock_level !== 'number' || stock_level < 0) {
    return res.status(400).json(errorResponse('Stock level must be a non-negative number', 'INVALID_STOCK_LEVEL', 400));
  }

  if (sku && typeof sku !== 'string') {
    return res.status(400).json(errorResponse('SKU must be a string if provided', 'INVALID_SKU_FORMAT', 400));
  }

  if (description && typeof description !== 'string') {
    return res.status(400).json(errorResponse('Description must be a string if provided', 'INVALID_DESCRIPTION_FORMAT', 400));
  }

  const initialImageUrl = image_url || (Array.isArray(images) && images.length > 0 ? (typeof images[0] === 'string' ? images[0] : images[0]?.image_url) : null);

  try {
    const result = await query(
      `INSERT INTO products (name, description, sku, price, category, stock_level, stock_by_size, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [name, description, sku, price, category, finalStockLevel, finalStockBySize, initialImageUrl]
    );

    const createdProduct = result.rows[0];

    // If images array is provided, sync images and ranking
    if (images && Array.isArray(images) && images.length > 0) {
      await syncProductImages(createdProduct.id, images);
      const updatedImages = await query(
        'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
        [createdProduct.id]
      );
      createdProduct.images = updatedImages.rows;
      if (updatedImages.rows.length > 0) {
        createdProduct.image_url = updatedImages.rows[0].image_url;
      }
    } else {
      createdProduct.images = [];
    }

    res.status(201).json(successResponse(createdProduct, 'Product created successfully', 201));
  } catch (error) {
    console.error('Add product error:', error);
    res.status(400).json(errorResponse(error.message, 'PRODUCT_CREATE_ERROR', 400));
  }
});


// Update product stock (quick adjustment)
router.patch('/:id', authenticate, authorize(['admin']), async (req, res) => {
  const { id } = req.params;
  const { stock_level, stock_by_size } = req.body;

  // Validate required fields
  if ((stock_level === undefined || stock_level === null) && !stock_by_size) {
    return res.status(400).json(errorResponse('Stock level or stock by size is required', 'MISSING_STOCK_LEVEL', 400));
  }

  let finalStockLevel = stock_level;
  let finalStockBySize = stock_by_size;

  if (stock_by_size) {
    if (typeof stock_by_size !== 'object') {
      return res.status(400).json(errorResponse('Stock by size must be an object', 'INVALID_STOCK_BY_SIZE', 400));
    }
    // Calculate total stock from sizes
    finalStockLevel = Object.values(stock_by_size).reduce((sum, val) => sum + (Number(val) || 0), 0);
  } else if (typeof stock_level !== 'number' || stock_level < 0) {
    // Only validate stock_level if stock_by_size is NOT provided
    return res.status(400).json(errorResponse('Stock level must be a non-negative number', 'INVALID_STOCK_LEVEL', 400));
  }

  try {
    let result;
    if (stock_by_size) {
      result = await query(
        'UPDATE products SET stock_level = $1, stock_by_size = $2 WHERE id = $3 RETURNING *',
        [finalStockLevel, finalStockBySize, id]
      );
    } else {
      result = await query(
        'UPDATE products SET stock_level = $1 WHERE id = $2 RETURNING *',
        [finalStockLevel, id]
      );
    }

    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product', id));
    }

    const product = result.rows[0];

    if (finalStockLevel < 5) {
      await sendInventoryAlert({
        alertType: 'low_stock',
        products: [{ name: product.name, sku: product.sku, stock_level: finalStockLevel }],
        recipientEmail: 'admin@vonnex2x.store'
      });
    }

    res.json(successResponse(product, 'Product stock updated successfully'));
  } catch (error) {
    console.error('Update product stock error:', error);
    res.status(400).json(errorResponse(error.message, 'STOCK_UPDATE_ERROR', 400));
  }
});

// Full product update
router.put('/:id', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { id } = req.params;
  const { name, description, sku, price, category, stock_level, stock_by_size, images, image_url } = req.body;

  let finalStockLevel = stock_level;
  let finalStockBySize = stock_by_size;

  if (stock_by_size) {
    if (typeof stock_by_size !== 'object') {
      return res.status(400).json(errorResponse('Stock by size must be an object', 'INVALID_STOCK_BY_SIZE', 400));
    }
    // Calculate total stock from sizes
    finalStockLevel = Object.values(stock_by_size).reduce((sum, val) => sum + (Number(val) || 0), 0);
  }

  if (price !== undefined && (Number.isNaN(Number(price)) || Number(price) < 0)) {
    return res.status(400).json(errorResponse('Price must be a non-negative number', 'INVALID_PRICE', 400));
  }
  if (finalStockLevel !== undefined && (Number.isNaN(Number(finalStockLevel)) || Number(finalStockLevel) < 0)) {
    return res.status(400).json(errorResponse('Stock level must be a non-negative number', 'INVALID_STOCK', 400));
  }

  try {
    const updateFields = [
      'name = COALESCE($1, name)',
      'description = COALESCE($2, description)',
      'sku = COALESCE($3, sku)',
      'price = COALESCE($4, price)',
      'category = COALESCE($5, category)',
      'stock_level = COALESCE($6, stock_level)',
      'updated_at = CURRENT_TIMESTAMP'
    ];
    const updateParams = [
      name ?? null,
      description ?? null,
      sku ?? null,
      price !== undefined ? Number(price) : null,
      category ?? null,
      finalStockLevel !== undefined ? Number(finalStockLevel) : null
    ];

    if (stock_by_size !== undefined) {
      updateParams.push(finalStockBySize);
      updateFields.push(`stock_by_size = $${updateParams.length}`);
    }

    if (image_url !== undefined) {
      updateParams.push(image_url);
      updateFields.push(`image_url = $${updateParams.length}`);
    }

    updateParams.push(id);
    const result = await query(
      `UPDATE products 
       SET ${updateFields.join(', ')}
       WHERE id = $${updateParams.length} 
       RETURNING *`,
      updateParams
    );

    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product', id));
    }

    const product = result.rows[0];

    // If images array is provided, sync images and ranking
    if (images !== undefined && Array.isArray(images)) {
      await syncProductImages(id, images);
    }

    // Attach latest ordered images to response
    const currentImages = await query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );
    product.images = currentImages.rows;
    if (currentImages.rows.length > 0) {
      product.image_url = currentImages.rows[0].image_url;
    }

    if (finalStockLevel < 5) {
      await sendInventoryAlert({
        alertType: 'low_stock',
        products: [{ name: product.name, sku: product.sku, stock_level: finalStockLevel }],
        recipientEmail: 'admin@vonnex2x.store'
      });
    }

    res.json(successResponse(product, 'Product updated successfully'));
  } catch (error) {
    console.error('Full product update error:', error);
    res.status(400).json(errorResponse(error.message, 'PRODUCT_UPDATE_ERROR', 400));
  }
});

// ─────────────────────────────────────────────────────────────
// PRODUCT IMAGES & RANKING MANAGEMENT ENDPOINTS
// ─────────────────────────────────────────────────────────────

// Get all images for a specific product
router.get('/:id/images', authenticate, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );
    res.json(successResponse(result.rows, 'Product images retrieved successfully'));
  } catch (error) {
    console.error('Get product images error:', error);
    res.status(400).json(errorResponse(error.message, 'PRODUCT_IMAGES_FETCH_ERROR', 400));
  }
});

// Add image(s) to a product
router.post('/:id/images', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { id } = req.params;
  const { image_url, ranking, caption, alt_text, is_primary, images } = req.body;

  try {
    // Check product exists
    const prodCheck = await query('SELECT id FROM products WHERE id = $1', [id]);
    if (prodCheck.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product', id));
    }

    // Handle batch images array
    if (Array.isArray(images) && images.length > 0) {
      for (let i = 0; i < images.length; i++) {
        const item = images[i];
        const url = typeof item === 'string' ? item : item.image_url;
        if (!url) continue;

        const maxRankRes = await query('SELECT COALESCE(MAX(ranking), 0) AS max_rank FROM product_images WHERE product_id = $1', [id]);
        const nextRank = (item.ranking !== undefined && item.ranking !== null) ? parseInt(item.ranking, 10) : parseInt(maxRankRes.rows[0].max_rank, 10) + 1;
        const isPrim = item.is_primary === true || (parseInt(maxRankRes.rows[0].max_rank, 10) === 0 && i === 0);

        if (isPrim) {
          await query('UPDATE product_images SET is_primary = false WHERE product_id = $1', [id]);
          await query('UPDATE products SET image_url = $1 WHERE id = $2', [url, id]);
        }

        await query(
          `INSERT INTO product_images (product_id, image_url, ranking, caption, alt_text, is_primary)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, url, nextRank, item.caption || null, item.alt_text || null, isPrim]
        );
      }
    } else {
      // Handle single image
      if (!image_url || typeof image_url !== 'string') {
        return res.status(400).json(errorResponse('Image URL is required', 'MISSING_IMAGE_URL', 400));
      }

      const maxRankRes = await query('SELECT COALESCE(MAX(ranking), 0) AS max_rank FROM product_images WHERE product_id = $1', [id]);
      const currentMax = parseInt(maxRankRes.rows[0].max_rank, 10);
      const chosenRank = (ranking !== undefined && ranking !== null) ? parseInt(ranking, 10) : currentMax + 1;
      const isPrim = is_primary === true || currentMax === 0 || chosenRank === 1;

      if (isPrim) {
        await query('UPDATE product_images SET is_primary = false WHERE product_id = $1', [id]);
        await query('UPDATE products SET image_url = $1 WHERE id = $2', [image_url.trim(), id]);
      }

      await query(
        `INSERT INTO product_images (product_id, image_url, ranking, caption, alt_text, is_primary)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, image_url.trim(), chosenRank, caption || null, alt_text || null, isPrim]
      );
    }

    const allImages = await query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );

    res.status(201).json(successResponse(allImages.rows, 'Product image(s) added successfully', 201));
  } catch (error) {
    console.error('Add product image error:', error);
    res.status(400).json(errorResponse(error.message, 'ADD_PRODUCT_IMAGE_ERROR', 400));
  }
});

// Batch update image rankings for a product
router.put('/:id/images/ranking', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { id } = req.params;
  const { rankings } = req.body; // Array of { id: imageId, ranking: number }

  if (!Array.isArray(rankings) || rankings.length === 0) {
    return res.status(400).json(errorResponse('Rankings array is required', 'INVALID_RANKINGS', 400));
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');

    for (const item of rankings) {
      if (!item.id || item.ranking === undefined) continue;
      await client.query(
        'UPDATE product_images SET ranking = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND product_id = $3',
        [parseInt(item.ranking, 10), item.id, id]
      );
    }

    // Set image with ranking = 1 (or lowest ranking) as primary and sync to products.image_url
    const sorted = await client.query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );

    if (sorted.rows.length > 0) {
      const topImage = sorted.rows[0];
      await client.query('UPDATE product_images SET is_primary = (id = $1) WHERE product_id = $2', [topImage.id, id]);
      await client.query('UPDATE products SET image_url = $1 WHERE id = $2', [topImage.image_url, id]);
    }

    await client.query('COMMIT');

    const updated = await query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [id]
    );

    res.json(successResponse(updated.rows, 'Product image rankings updated successfully'));
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Update rankings error:', error);
    res.status(400).json(errorResponse(error.message, 'UPDATE_RANKING_ERROR', 400));
  } finally {
    client.release();
  }
});

// Update a single product image (ranking, caption, alt_text, is_primary, etc.)
router.put('/images/:imageId', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { imageId } = req.params;
  const { ranking, caption, alt_text, is_primary, image_url } = req.body;

  try {
    const existing = await query('SELECT * FROM product_images WHERE id = $1', [imageId]);
    if (existing.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product Image', imageId));
    }

    const current = existing.rows[0];
    const newRank = ranking !== undefined ? parseInt(ranking, 10) : current.ranking;
    const newCaption = caption !== undefined ? caption : current.caption;
    const newAltText = alt_text !== undefined ? alt_text : current.alt_text;
    const newUrl = image_url !== undefined ? image_url : current.image_url;
    const newIsPrimary = is_primary !== undefined ? is_primary : current.is_primary;

    if (newIsPrimary) {
      await query('UPDATE product_images SET is_primary = false WHERE product_id = $1', [current.product_id]);
      await query('UPDATE products SET image_url = $1 WHERE id = $2', [newUrl, current.product_id]);
    }

    const result = await query(
      `UPDATE product_images 
       SET ranking = $1, caption = $2, alt_text = $3, image_url = $4, is_primary = $5, updated_at = CURRENT_TIMESTAMP
       WHERE id = $6
       RETURNING *`,
      [newRank, newCaption, newAltText, newUrl, newIsPrimary, imageId]
    );

    res.json(successResponse(result.rows[0], 'Product image updated successfully'));
  } catch (error) {
    console.error('Update product image error:', error);
    res.status(400).json(errorResponse(error.message, 'UPDATE_PRODUCT_IMAGE_ERROR', 400));
  }
});

// Delete a single product image
router.delete('/images/:imageId', authenticate, authorize(['admin', 'manager']), async (req, res) => {
  const { imageId } = req.params;

  try {
    const existing = await query('SELECT * FROM product_images WHERE id = $1', [imageId]);
    if (existing.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product Image', imageId));
    }

    const img = existing.rows[0];
    await query('DELETE FROM product_images WHERE id = $1', [imageId]);

    // If deleted image was primary, make the next lowest ranked image primary
    const remaining = await query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [img.product_id]
    );

    if (remaining.rows.length > 0) {
      const newTop = remaining.rows[0];
      await query('UPDATE product_images SET is_primary = (id = $1) WHERE product_id = $2', [newTop.id, img.product_id]);
      await query('UPDATE products SET image_url = $1 WHERE id = $2', [newTop.image_url, img.product_id]);
    } else {
      await query('UPDATE products SET image_url = NULL WHERE id = $1', [img.product_id]);
    }

    res.json(successResponse({ deletedId: imageId, remaining: remaining.rows }, 'Product image deleted successfully'));
  } catch (error) {
    console.error('Delete product image error:', error);
    res.status(400).json(errorResponse(error.message, 'DELETE_PRODUCT_IMAGE_ERROR', 400));
  }
});


// Search product by SKU (used as barcode)
router.get('/barcode/:barcode', authenticate, async (req, res) => {
  const { barcode } = req.params;

  try {
    const result = await query(
      'SELECT * FROM products WHERE sku = $1 AND is_active = true',
      [barcode]
    );

    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product', barcode));
    }

    const product = result.rows[0];
    const imagesResult = await query(
      'SELECT * FROM product_images WHERE product_id = $1 ORDER BY ranking ASC, created_at ASC',
      [product.id]
    );
    product.images = imagesResult.rows;
    if (imagesResult.rows.length > 0 && !product.image_url) {
      product.image_url = imagesResult.rows[0].image_url;
    }

    res.json(successResponse(product, 'Product retrieved successfully'));
  } catch (error) {
    console.error('SKU search error:', error);
    res.status(400).json(errorResponse(error.message, 'SKU_SEARCH_ERROR', 400));
  }
});

// Log stock adjustment
router.post('/adjust/:id', authenticate, authorize(['admin']), async (req, res) => {
  const { id } = req.params;
  const { adjustment, reason, size } = req.body; // Added size parameter

  const numericAdjustment = Number(adjustment);
  if (
    adjustment === undefined ||
    adjustment === null ||
    adjustment === '' ||
    !Number.isFinite(numericAdjustment) ||
    !Number.isInteger(numericAdjustment) ||
    numericAdjustment === 0
  ) {
    return res.status(400).json(errorResponse('Adjustment must be a non-zero integer', 'INVALID_ADJUSTMENT', 400));
  }

  const client = await getClient();

  try {
    await client.query('BEGIN');

    // Get current stock level
    const productResult = await client.query(
      'SELECT stock_level, stock_by_size FROM products WHERE id = $1 FOR UPDATE',
      [id]
    );

    if (productResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json(notFoundResponse('Product', id));
    }

    const product = productResult.rows[0];
    const currentStock = Number(product.stock_level) || 0;
    let newStock = currentStock + numericAdjustment;
    let newStockBySize = product.stock_by_size;

    // Handle size-specific adjustment
    if (size) {
      if (!newStockBySize) {
        newStockBySize = {};
      }

      const currentSizeStock = Number(newStockBySize[size]) || 0;
      const newSizeStock = currentSizeStock + numericAdjustment;

      if (newSizeStock < 0) {
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse(`Insufficient stock for size ${size}`, 'INSUFFICIENT_SIZE_STOCK', 400));
      }

      newStockBySize[size] = newSizeStock;

      // Recalculate total stock from sizes to ensure consistency
      newStock = Object.values(newStockBySize).reduce((sum, val) => sum + (Number(val) || 0), 0);
    } else {
      if (newStock < 0) {
        await client.query('ROLLBACK');
        return res.status(400).json(errorResponse('Insufficient stock for this adjustment', 'INSUFFICIENT_STOCK', 400));
      }
      // Ideally we should force size if stock_by_size exists, but for now let's allow legacy behavior
      // or assume it's a generic adjustment (maybe lost stock not attributed to size)
      // However, to keep it clean, if we adjust total, we don't know which size to adjust.
      // Let's assume if it has sizes, we MUST provide a size, unless we want to support "unallocated" stock?
      // For now, let's just proceed with updating total stock as requested.
    }

    // Update product stock
    const updateResult = await client.query(
      'UPDATE products SET stock_level = $1, stock_by_size = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 RETURNING *',
      [newStock, newStockBySize, id]
    );

    // Log the adjustment
    // Note: payment_inventory_logs might not have a size column yet. 
    // If it doesn't, we just log the total change. 
    // Ideally we should add a size column there too, but let's check schema first.
    // For now we will just log as is.
    await client.query(
      `INSERT INTO inventory_movements (product_id, quantity, movement_type, reference_type, reference_id, created_by, note, size)
       VALUES ($1, $2, 'adjustment', 'manual_adjustment', $3, $4, $5, $6)`,
      [id, numericAdjustment, req.user.id, req.user.id, reason, size || null]
    );

    await client.query('COMMIT');

    res.json(successResponse(updateResult.rows[0], 'Stock adjusted successfully'));
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Stock adjustment error:', error);
    res.status(400).json(errorResponse(error.message, 'STOCK_ADJUSTMENT_ERROR', 400));
  } finally {
    client.release();
  }
});

// Delete product (soft delete - admin only)
router.delete('/:id', authenticate, authorize(['admin']), async (req, res) => {
  const { id } = req.params;

  try {
    // Soft delete: set is_active to false so historical references remain intact
    const result = await query(
      'UPDATE products SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND is_active = true RETURNING *',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json(notFoundResponse('Product', id));
    }

    res.json(successResponse(result.rows[0], 'Product deleted successfully'));
  } catch (error) {
    console.error('Delete product error:', error);
    res.status(400).json(errorResponse(error.message, 'PRODUCT_DELETE_ERROR', 400));
  }
});

// Get inventory movement history
router.get('/movements', authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 50, product_id, movement_type, start_date, end_date } = req.query;
    const offset = (page - 1) * limit;

    let sql = `
      SELECT im.*, p.name as product_name, p.sku, u.name as created_by_name
      FROM inventory_movements im
      LEFT JOIN products p ON im.product_id = p.id
      LEFT JOIN users u ON im.created_by = u.id
      WHERE 1=1
    `;
    const params = [];
    let idx = 1;

    if (product_id) {
      sql += ` AND im.product_id = $${idx++}`;
      params.push(product_id);
    }
    if (movement_type) {
      sql += ` AND im.movement_type = $${idx++}`;
      params.push(movement_type);
    }
    if (start_date) {
      sql += ` AND (im.created_at AT TIME ZONE 'Africa/Lagos')::date >= $${idx++}::date`;
      params.push(start_date);
    }
    if (end_date) {
      sql += ` AND (im.created_at AT TIME ZONE 'Africa/Lagos')::date <= $${idx++}::date`;
      params.push(end_date);
    }

    sql += ` ORDER BY im.created_at DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const result = await query(sql, params);

    // Get total count
    let countSql = `SELECT COUNT(*) FROM inventory_movements im WHERE 1=1`;
    const countParams = [];
    let cIdx = 1;
    if (product_id) { countSql += ` AND im.product_id = $${cIdx++}`; countParams.push(product_id); }
    if (movement_type) { countSql += ` AND im.movement_type = $${cIdx++}`; countParams.push(movement_type); }
    if (start_date) { countSql += ` AND (im.created_at AT TIME ZONE 'Africa/Lagos')::date >= $${cIdx++}::date`; countParams.push(start_date); }
    if (end_date) { countSql += ` AND (im.created_at AT TIME ZONE 'Africa/Lagos')::date <= $${cIdx++}::date`; countParams.push(end_date); }

    const countResult = await query(countSql, countParams);
    const total = parseInt(countResult.rows[0].count);

    res.json(successResponse({
      movements: result.rows,
      pagination: { page: parseInt(page), limit: parseInt(limit), total, pages: Math.ceil(total / limit) }
    }, 'Inventory movements retrieved successfully'));
  } catch (error) {
    console.error('Get inventory movements error:', error);
    res.status(400).json(errorResponse(error.message, 'MOVEMENTS_FETCH_ERROR', 400));
  }
});

export default router;