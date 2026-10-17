import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { query } from '../src/config/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runMigration() {
  console.log('🚀 Running migration: add_product_and_service_images.sql...');
  
  const sqlPath = path.join(__dirname, '../migrations/add_product_and_service_images.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  try {
    await query(sql);
    console.log('✅ Migration executed successfully!');

    // Verify tables
    const checkProductImg = await query("SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'product_images'");
    const checkServiceImg = await query("SELECT COUNT(*) FROM information_schema.tables WHERE table_name = 'service_images'");
    const checkProductCol = await query("SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'image_url'");
    const checkServiceCol = await query("SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'services' AND column_name = 'image_url'");

    console.log('Verification:');
    console.log('- product_images table created:', checkProductImg.rows[0].count === '1');
    console.log('- service_images table created:', checkServiceImg.rows[0].count === '1');
    console.log('- products.image_url column exists:', checkProductCol.rows[0].count === '1');
    console.log('- services.image_url column exists:', checkServiceCol.rows[0].count === '1');

    process.exit(0);
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  }
}

runMigration();
