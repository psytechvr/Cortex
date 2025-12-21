#!/usr/bin/env tsx

/**
 * Script to backfill googleId for users who don't have one
 * 
 * Note: This script can only set googleId if you have the Google ID value.
 * To get the Google ID, users need to log in via Google OAuth at least once.
 * 
 * This script helps identify users who need their googleId set.
 */

import { initializeDatabase, getPool } from "../db.js";

interface UserWithoutGoogleId {
  id: string;
  email: string;
  role: string;
  active: boolean;
  createdAt: Date | null;
  clientAssociations: number;
}

async function getUsersWithoutGoogleId(): Promise<UserWithoutGoogleId[]> {
  const pool = await getPool();
  
  const result = await pool.query({
    text: `
      SELECT 
        u.id,
        u.email,
        u.role,
        u.active,
        u.created_at,
        COUNT(cu.id) as client_associations
      FROM users u
      LEFT JOIN client_users cu ON u.id = cu.user_id
      WHERE u.google_id IS NULL
      GROUP BY u.id, u.email, u.role, u.active, u.created_at
      ORDER BY u.created_at DESC
    `
  });

  return result.rows.map((row: any) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    active: row.active,
    createdAt: row.created_at,
    clientAssociations: parseInt(row.client_associations) || 0,
  }));
}

async function updateUserGoogleId(userId: string, googleId: string): Promise<boolean> {
  const pool = await getPool();
  
  try {
    await pool.query({
      text: `UPDATE users SET google_id = $1, updated_at = NOW() WHERE id = $2`,
      values: [googleId, userId]
    });
    return true;
  } catch (error: any) {
    console.error(`Error updating googleId for user ${userId}:`, error.message);
    return false;
  }
}

async function main() {
  console.log("🔍 Finding users without googleId...\n");
  console.log("=".repeat(80));

  await initializeDatabase();

  const usersWithoutGoogleId = await getUsersWithoutGoogleId();

  if (usersWithoutGoogleId.length === 0) {
    console.log("✅ All users have googleId set!");
    return;
  }

  console.log(`\n⚠️  Found ${usersWithoutGoogleId.length} user(s) without googleId:\n`);
  console.log("-".repeat(80));

  usersWithoutGoogleId.forEach((user, index) => {
    console.log(`\n${index + 1}. ${user.email}`);
    console.log(`   ID: ${user.id}`);
    console.log(`   Role: ${user.role}`);
    console.log(`   Active: ${user.active ? "Yes" : "No"}`);
    console.log(`   Created: ${user.createdAt ? new Date(user.createdAt).toISOString() : "Unknown"}`);
    console.log(`   Client Associations: ${user.clientAssociations}`);
    if (user.clientAssociations === 0) {
      console.log(`   ⚠️  WARNING: User has no client associations - they won't be able to log in!`);
    }
  });

  console.log("\n" + "=".repeat(80));
  console.log("\n📝 NOTES:");
  console.log("-".repeat(80));
  console.log("1. Users need to log in via Google OAuth at least once to get their googleId");
  console.log("2. The OAuth callback should automatically set googleId when they log in");
  console.log("3. If users can't log in because googleId is missing, this is a chicken-and-egg problem");
  console.log("4. Solution: Ensure the OAuth callback properly sets googleId (it should already do this)");
  console.log("\n💡 RECOMMENDATION:");
  console.log("Have these users try logging in again. The OAuth callback should:");
  console.log("  - Find them by email (since googleId is null)");
  console.log("  - Update their googleId with the value from Google");
  console.log("  - Allow them to log in");
  console.log("\n" + "=".repeat(80));
}

main().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});

