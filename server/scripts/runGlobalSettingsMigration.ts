#!/usr/bin/env tsx
/**
 * Run Global Platform Settings Migration
 * 
 * This script runs the migration to create the platform_settings_global table.
 * Uses the same connection logic as the application (supports Secret Manager).
 * 
 * Usage: tsx server/scripts/runGlobalSettingsMigration.ts
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { getPool } from "../db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function runMigration() {
  console.log("🚀 Starting global platform settings migration...\n");

  try {
    // Initialize database connection
    const pool = await getPool();
    console.log("✅ Database connection established\n");

    // Run migration
    const migrationFile = "20260107140000_add_platform_settings_global.sql";
    const migrationPath = path.join(__dirname, "../../migrations", migrationFile);
    
    if (!fs.existsSync(migrationPath)) {
      console.error(`❌ Migration file not found: ${migrationPath}`);
      process.exit(1);
    }

    console.log(`📄 Running ${migrationFile}...`);
    const sql = fs.readFileSync(migrationPath, "utf-8");

    try {
      await pool.query(sql);
      console.log(`✅ ${migrationFile} completed successfully\n`);
    } catch (error: any) {
      // Check if table already exists (which is okay)
      if (error.message?.includes("already exists")) {
        console.log(`⚠️  Table already exists (this is okay)\n`);
      } else {
        console.error(`❌ Error running ${migrationFile}:`);
        console.error(error.message);
        console.error(`\nFull error:`, error);
        process.exit(1);
      }
    }

    // Verify table was created
    console.log("🔍 Verifying migration...");
    const tableCheck = await pool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND table_name = 'platform_settings_global'
    `);

    if (tableCheck.rows.length > 0) {
      console.log("✅ platform_settings_global table exists\n");
      
      // Check if the default row exists
      const rowCheck = await pool.query(`
        SELECT key FROM platform_settings_global WHERE key = 'global'
      `);
      
      if (rowCheck.rows.length === 0) {
        console.log("📝 Inserting default 'global' row...");
        await pool.query(`
          INSERT INTO platform_settings_global (key, llm_config) 
          VALUES ('global', '{}'::jsonb)
          ON CONFLICT (key) DO NOTHING
        `);
        console.log("✅ Default row created\n");
      } else {
        console.log("✅ Default 'global' row already exists\n");
      }
    } else {
      console.error("❌ Table was not created!");
      process.exit(1);
    }

    console.log("🎉 Migration completed successfully!");
    await pool.end();
    process.exit(0);
  } catch (error: any) {
    console.error("❌ Migration failed:");
    console.error(error.message);
    console.error(`\nFull error:`, error);
    process.exit(1);
  }
}

runMigration();

