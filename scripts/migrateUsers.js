import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import { prisma } from '../src/config/postgres.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resolves the location of SpareSpace.users.json
 */
function resolveJsonPath() {
  const candidatePaths = [
    process.argv[2],
    path.resolve(process.cwd(), 'SpareSpace.users.json'),
    path.resolve(__dirname, '..', 'SpareSpace.users.json'),
    path.resolve(process.env.USERPROFILE || 'C:\\Users\\zalte', 'OneDrive', 'Desktop', 'SpareSpace.users.json'),
    path.resolve(process.env.USERPROFILE || 'C:\\Users\\zalte', 'Desktop', 'SpareSpace.users.json'),
  ].filter(Boolean);

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate 'SpareSpace.users.json'. Checked paths:\n` +
    candidatePaths.map((p) => ` - ${p}`).join('\n')
  );
}

/**
 * Parses MongoDB Extended JSON ObjectIds ({ $oid: ... } or standard string)
 */
function parseMongoId(val) {
  if (!val) return null;
  if (typeof val === 'object' && val !== null && val.$oid) {
    return String(val.$oid).trim();
  }
  return String(val).trim();
}

/**
 * Main users migration function
 */
async function migrateUsers() {
  console.log('====================================================');
  console.log('🚀 Starting MongoDB to PostgreSQL Users Migration');
  console.log('====================================================\n');

  const jsonFilePath = resolveJsonPath();
  console.log(`📂 Using export file: ${jsonFilePath}`);

  const rawData = fs.readFileSync(jsonFilePath, 'utf8');
  const users = JSON.parse(rawData);

  if (!Array.isArray(users)) {
    throw new Error('Exported JSON root must be an array of user objects.');
  }

  console.log(`📋 Found ${users.length} user records in JSON export.\n`);

  let importedCount = 0;
  let skippedCount = 0;
  let conflictCount = 0;
  let failedCount = 0;

  const conflicts = [];

  for (let i = 0; i < users.length; i++) {
    const item = users[i];
    const userId = parseMongoId(item._id);

    if (!userId) {
      console.warn(`⚠️  [${i + 1}/${users.length}] Skipping user without valid _id.`);
      failedCount++;
      continue;
    }

    const username = item.username ? String(item.username).trim() : '';
    const email = item.email ? String(item.email).trim() : '';
    const password = item.password ? String(item.password) : '';
    const role = item.role ? String(item.role).trim() : 'Renter';
    const verified = Boolean(item.verified);

    if (!username || !email || !password) {
      console.warn(
        `⚠️  [${i + 1}/${users.length}] Skipping user ${userId}: Missing required fields (username, email, or password).`
      );
      failedCount++;
      continue;
    }

    try {
      // 1. Check if user already exists by ID (Do not overwrite existing PostgreSQL users)
      const existingById = await prisma.user.findUnique({
        where: { id: userId },
      });

      if (existingById) {
        if (
          existingById.email.toLowerCase() === email.toLowerCase() &&
          existingById.username.toLowerCase() === username.toLowerCase()
        ) {
          skippedCount++;
          console.log(
            `⏩ [${i + 1}/${users.length}] User ${userId} ("${username}") already exists in PostgreSQL. Skipped (not overwriting).`
          );
        } else {
          conflictCount++;
          const conflictMsg = `ID Conflict for ${userId}: Already exists in DB with username="${existingById.username}", email="${existingById.email}" (JSON has username="${username}", email="${email}").`;
          conflicts.push(conflictMsg);
          console.warn(`⚠️  [${i + 1}/${users.length}] ${conflictMsg}`);
        }
        continue;
      }

      // 2. Check for email unique constraint conflict
      const existingByEmail = await prisma.user.findUnique({
        where: { email },
      });

      if (existingByEmail) {
        conflictCount++;
        const conflictMsg = `Email Conflict for user ${userId} ("${username}"): Email "${email}" is already used by existing PostgreSQL user ID ${existingByEmail.id}.`;
        conflicts.push(conflictMsg);
        console.warn(`⚠️  [${i + 1}/${users.length}] ${conflictMsg}`);
        continue;
      }

      // 3. Check for username unique constraint conflict
      const existingByUsername = await prisma.user.findUnique({
        where: { username },
      });

      if (existingByUsername) {
        conflictCount++;
        const conflictMsg = `Username Conflict for user ${userId}: Username "${username}" is already used by existing PostgreSQL user ID ${existingByUsername.id}.`;
        conflicts.push(conflictMsg);
        console.warn(`⚠️  [${i + 1}/${users.length}] ${conflictMsg}`);
        continue;
      }

      // 4. Safe insert inside an isolated transaction
      await prisma.$transaction(async (tx) => {
        await tx.user.create({
          data: {
            id: userId,
            username,
            email,
            password,
            role,
            verified,
          },
        });
      });

      importedCount++;
      console.log(`➕ [${i + 1}/${users.length}] Imported user: ${userId} ("${username}", role: "${role}")`);
    } catch (err) {
      failedCount++;
      console.error(`❌ [${i + 1}/${users.length}] Error migrating user ${userId} ("${username}"):`, err.message);
    }
  }

  // Summary counts from DB
  const totalDbUsers = await prisma.user.count();

  console.log('\n====================================================');
  console.log('📊 Migration Summary');
  console.log('====================================================');
  console.log(`Source Records in JSON:    ${users.length}`);
  console.log(`Successfully Imported:     ${importedCount}`);
  console.log(`Skipped (Already in DB):   ${skippedCount}`);
  console.log(`Conflicts Detected:        ${conflictCount}`);
  console.log(`Failed / Invalid:          ${failedCount}`);
  console.log(`Total Users in DB Now:     ${totalDbUsers}`);
  console.log('====================================================');

  if (conflicts.length > 0) {
    console.log('\n⚠️  List of Conflicts:');
    conflicts.forEach((c, idx) => console.log(`  ${idx + 1}. ${c}`));
    console.log('====================================================\n');
  } else {
    console.log('✨ No conflicts encountered.\n');
  }
}

// Execute migration
migrateUsers()
  .catch((err) => {
    console.error('❌ Migration script failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
