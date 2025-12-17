#!/usr/bin/env tsx
/**
 * Run Analytics Migrations
 * 
 * This script runs the analytics database migrations using the same
 * connection logic as the application (supports Secret Manager).
 * 
 * Usage: tsx server/scripts/runAnalyticsMigrations.ts
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { getPool } from "../db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const migrations = [
  "001_analytics_schema.sql",
  "002_analytics_views.sql",
  "003_analytics_refresh.sql",
  "004_export_functions.sql",
  "005_analytics_indexes.sql",
];

async function runMigrations() {
  console.log("🚀 Starting analytics migrations...\n");

  try {
    // Initialize database connection
    const pool = await getPool();
    console.log("✅ Database connection established\n");

    // Run each migration in order
    for (const migrationFile of migrations) {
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
        // Check if it's a "already exists" error (which is okay for CREATE OR REPLACE)
        if (error.message?.includes("already exists") && migrationFile.includes("schema")) {
          console.log(`⚠️  ${migrationFile} - some objects already exist (this is okay)\n`);
        } else {
          console.error(`❌ Error running ${migrationFile}:`);
          console.error(error.message);
          console.error(`\nFull error:`, error);
          process.exit(1);
        }
      }
    }

    console.log("🎉 All analytics migrations completed successfully!");
    
    // Verify views were created
    console.log("\n🔍 Verifying migrations...");
    const viewCheck = await pool.query(`
      SELECT table_name 
      FROM information_schema.views 
      WHERE table_schema = 'public' 
      AND (table_name LIKE '%analytics%' OR table_name LIKE '%super_admin%' OR table_name LIKE '%client_usage%')
      ORDER BY table_name
    `);
    
    console.log(`✅ Found ${viewCheck.rows.length} analytics views:`);
    viewCheck.rows.forEach((row: any) => {
      console.log(`   - ${row.table_name}`);
    });

    const tableCheck = await pool.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND (table_name = 'client_daily_metrics' OR table_name = 'client_monthly_metrics')
      ORDER BY table_name
    `);
    
    console.log(`✅ Found ${tableCheck.rows.length} analytics tables:`);
    tableCheck.rows.forEach((row: any) => {
      console.log(`   - ${row.table_name}`);
    });

    process.exit(0);
  } catch (error: any) {
    console.error("❌ Fatal error running migrations:");
    console.error(error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

// Run migrations
runMigrations();

