#!/usr/bin/env tsx

/**
 * Script to compare user records in the database
 * Compares users who can't log in vs users who can log in
 */

import { initializeDatabase, getPool } from "../db.js";

const emailsToCheck = {
  cannotLogin: [
    "esteban.carrasco@gmail.com",
    "Federicoschreiner14121979@gmail.com"
  ],
  canLogin: [
    "murphymery@gmail.com",
    "info@martindellera.com"
  ]
};

interface UserRecord {
  id: string;
  email: string;
  role: string;
  active: boolean;
  isSuperAdmin: boolean;
  googleId: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  clientAssociations: Array<{
    id: string;
    clientId: string;
    role: string;
    createdAt: Date | null;
  }>;
}

async function getUserRecord(email: string): Promise<UserRecord | null> {
  const pool = await getPool();
  
  // Get user record using raw SQL to avoid schema mismatches
  // First, check what columns exist
  const columnsResult = await pool.query({
    text: `SELECT column_name 
           FROM information_schema.columns 
           WHERE table_name = 'users' 
           ORDER BY ordinal_position`
  });
  
  const availableColumns = columnsResult.rows.map((r: any) => r.column_name);
  console.log(`[DEBUG] Available columns in users table: ${availableColumns.join(", ")}`);
  
  // Build SELECT query with only existing columns
  const selectColumns = [];
  if (availableColumns.includes("id")) selectColumns.push("id");
  if (availableColumns.includes("email")) selectColumns.push("email");
  if (availableColumns.includes("role")) selectColumns.push("role");
  if (availableColumns.includes("active")) selectColumns.push("active");
  if (availableColumns.includes("is_super_admin")) selectColumns.push("is_super_admin");
  if (availableColumns.includes("google_id")) selectColumns.push("google_id");
  if (availableColumns.includes("created_at")) selectColumns.push("created_at");
  if (availableColumns.includes("updated_at")) selectColumns.push("updated_at");
  
  // Try case-insensitive match
  const userResult = await pool.query({
    text: `SELECT ${selectColumns.join(", ")} 
           FROM users 
           WHERE LOWER(email) = LOWER($1) 
           LIMIT 1`,
    values: [email]
  });
  
  // Also check all users to see what emails exist
  if (userResult.rows.length === 0) {
    const allUsersResult = await pool.query({
      text: `SELECT email FROM users LIMIT 20`
    });
    console.log(`[DEBUG] Sample emails in database: ${allUsersResult.rows.map((r: any) => r.email).join(", ")}`);
  }

  if (userResult.rows.length === 0) {
    return null;
  }

  const user = userResult.rows[0];

  // Get client associations
  const associationsResult = await pool.query({
    text: `SELECT id, client_id, role, created_at 
           FROM client_users 
           WHERE user_id = $1`,
    values: [user.id]
  });

  return {
    id: user.id,
    email: user.email,
    role: user.role || null,
    active: user.active !== undefined ? user.active : true,
    isSuperAdmin: user.is_super_admin !== undefined ? user.is_super_admin : false,
    googleId: user.google_id || null,
    createdAt: user.created_at || null,
    updatedAt: user.updated_at || null,
    clientAssociations: associationsResult.rows.map(cu => ({
      id: cu.id,
      clientId: cu.client_id,
      role: cu.role,
      createdAt: cu.created_at,
    })),
  };
}

function formatRecord(record: UserRecord | null, email: string): string {
  if (!record) {
    return `❌ User NOT FOUND in database`;
  }

  return `
📧 Email: ${record.email}
🆔 ID: ${record.id}
👤 Role: ${record.role}
✅ Active: ${record.active}
🔑 Super Admin: ${record.isSuperAdmin}
🔗 Google ID: ${record.googleId || "NULL"}
📅 Created: ${record.createdAt ? new Date(record.createdAt).toISOString() : "NULL"}
🔄 Updated: ${record.updatedAt ? new Date(record.updatedAt).toISOString() : "NULL"}
👥 Client Associations: ${record.clientAssociations.length}
${record.clientAssociations.map(cu => `   - Client: ${cu.clientId}, Role: ${cu.role}, Created: ${cu.createdAt ? new Date(cu.createdAt).toISOString() : "NULL"}`).join("\n")}
`;
}

async function main() {
  console.log("🔍 Comparing user records in database...\n");
  console.log("=" .repeat(80));

  await initializeDatabase();

  console.log("\n❌ USERS WHO CANNOT LOG IN:\n");
  console.log("-".repeat(80));

  const cannotLoginRecords: Array<{ email: string; record: UserRecord | null }> = [];
  for (const email of emailsToCheck.cannotLogin) {
    const record = await getUserRecord(email);
    cannotLoginRecords.push({ email, record });
    console.log(formatRecord(record, email));
    console.log("-".repeat(80));
  }

  console.log("\n✅ USERS WHO CAN LOG IN:\n");
  console.log("-".repeat(80));

  const canLoginRecords: Array<{ email: string; record: UserRecord | null }> = [];
  for (const email of emailsToCheck.canLogin) {
    const record = await getUserRecord(email);
    canLoginRecords.push({ email, record });
    console.log(formatRecord(record, email));
    console.log("-".repeat(80));
  }

  // Analysis
  console.log("\n📊 ANALYSIS:\n");
  console.log("=".repeat(80));

  const cannotLoginAnalysis = cannotLoginRecords.map(r => ({
    email: r.email,
    exists: !!r.record,
    hasAssociations: r.record ? r.record.clientAssociations.length > 0 : false,
    isActive: r.record?.active ?? false,
    hasGoogleId: !!r.record?.googleId,
  }));

  const canLoginAnalysis = canLoginRecords.map(r => ({
    email: r.email,
    exists: !!r.record,
    hasAssociations: r.record ? r.record.clientAssociations.length > 0 : false,
    isActive: r.record?.active ?? false,
    hasGoogleId: !!r.record?.googleId,
  }));

  console.log("\n❌ Cannot Login Users:");
  cannotLoginAnalysis.forEach(a => {
    console.log(`  ${a.email}:`);
    console.log(`    - Exists: ${a.exists ? "✅" : "❌"}`);
    console.log(`    - Has Client Associations: ${a.hasAssociations ? "✅" : "❌"}`);
    console.log(`    - Active: ${a.isActive ? "✅" : "❌"}`);
    console.log(`    - Has Google ID: ${a.hasGoogleId ? "✅" : "❌"}`);
  });

  console.log("\n✅ Can Login Users:");
  canLoginAnalysis.forEach(a => {
    console.log(`  ${a.email}:`);
    console.log(`    - Exists: ${a.exists ? "✅" : "❌"}`);
    console.log(`    - Has Client Associations: ${a.hasAssociations ? "✅" : "❌"}`);
    console.log(`    - Active: ${a.isActive ? "✅" : "❌"}`);
    console.log(`    - Has Google ID: ${a.hasGoogleId ? "✅" : "❌"}`);
  });

  // Find differences
  console.log("\n🔍 KEY DIFFERENCES:\n");
  console.log("=".repeat(80));

  const cannotLoginAvg = {
    exists: cannotLoginAnalysis.filter(a => a.exists).length / cannotLoginAnalysis.length,
    hasAssociations: cannotLoginAnalysis.filter(a => a.hasAssociations).length / cannotLoginAnalysis.length,
    isActive: cannotLoginAnalysis.filter(a => a.isActive).length / cannotLoginAnalysis.length,
    hasGoogleId: cannotLoginAnalysis.filter(a => a.hasGoogleId).length / cannotLoginAnalysis.length,
  };

  const canLoginAvg = {
    exists: canLoginAnalysis.filter(a => a.exists).length / canLoginAnalysis.length,
    hasAssociations: canLoginAnalysis.filter(a => a.hasAssociations).length / canLoginAnalysis.length,
    isActive: canLoginAnalysis.filter(a => a.isActive).length / canLoginAnalysis.length,
    hasGoogleId: canLoginAnalysis.filter(a => a.hasGoogleId).length / canLoginAnalysis.length,
  };

  if (cannotLoginAvg.exists !== canLoginAvg.exists) {
    console.log(`⚠️  User Existence: Cannot login users ${cannotLoginAvg.exists < 1 ? "MISSING" : "EXIST"} vs Can login users ${canLoginAvg.exists < 1 ? "MISSING" : "EXIST"}`);
  }
  if (cannotLoginAvg.hasAssociations !== canLoginAvg.hasAssociations) {
    console.log(`⚠️  Client Associations: Cannot login users ${cannotLoginAvg.hasAssociations < 1 ? "MISSING" : "HAVE"} associations vs Can login users ${canLoginAvg.hasAssociations < 1 ? "MISSING" : "HAVE"} associations`);
  }
  if (cannotLoginAvg.isActive !== canLoginAvg.isActive) {
    console.log(`⚠️  Active Status: Cannot login users ${cannotLoginAvg.isActive < 1 ? "INACTIVE" : "ACTIVE"} vs Can login users ${canLoginAvg.isActive < 1 ? "INACTIVE" : "ACTIVE"}`);
  }
  if (cannotLoginAvg.hasGoogleId !== canLoginAvg.hasGoogleId) {
    console.log(`⚠️  Google ID: Cannot login users ${cannotLoginAvg.hasGoogleId < 1 ? "MISSING" : "HAVE"} Google ID vs Can login users ${canLoginAvg.hasGoogleId < 1 ? "MISSING" : "HAVE"} Google ID`);
  }

  console.log("\n" + "=".repeat(80));
  console.log("✅ Comparison complete!");
}

main().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});

