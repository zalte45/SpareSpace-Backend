import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';
import { prisma } from '../src/config/postgres.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resolves the location of SpareSpace.listings.json
 */
function resolveJsonPath() {
  const candidatePaths = [
    // 1. CLI argument
    process.argv[2],
    // 2. Project root
    path.resolve(process.cwd(), 'SpareSpace.listings.json'),
    // 3. Relative to scripts directory
    path.resolve(__dirname, '..', 'SpareSpace.listings.json'),
    // 4. Desktop export fallback
    path.resolve(process.env.USERPROFILE || 'C:\\Users\\zalte', 'OneDrive', 'Desktop', 'SpareSpace.listings.json'),
    path.resolve(process.env.USERPROFILE || 'C:\\Users\\zalte', 'Desktop', 'SpareSpace.listings.json'),
  ].filter(Boolean);

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate 'SpareSpace.listings.json'. Checked paths:\n` +
    candidatePaths.map(p => ` - ${p}`).join('\n')
  );
}

/**
 * Parses MongoDB Extended JSON dates ({ $date: ... } or standard string/number)
 */
function parseMongoDate(val) {
  if (!val) return null;
  if (typeof val === 'object' && val !== null && val.$date) {
    const d = new Date(val.$date);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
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
 * Main migration function
 */
async function migrateListings() {
  console.log('====================================================');
  console.log('🚀 Starting MongoDB to PostgreSQL Listings Migration');
  console.log('====================================================\n');

  const jsonFilePath = resolveJsonPath();
  console.log(`📂 Using export file: ${jsonFilePath}`);

  const rawData = fs.readFileSync(jsonFilePath, 'utf8');
  const listings = JSON.parse(rawData);

  if (!Array.isArray(listings)) {
    throw new Error('Exported JSON root must be an array of listings.');
  }

  console.log(`📋 Found ${listings.length} listings in JSON export.\n`);

  let listingsCreated = 0;
  let listingsUpdated = 0;
  let imagesCreated = 0;
  let imagesSkipped = 0;

  for (let i = 0; i < listings.length; i++) {
    const item = listings[i];
    const listingId = parseMongoId(item._id);

    if (!listingId) {
      console.warn(`⚠️  [${i + 1}/${listings.length}] Skipping listing without valid _id.`);
      continue;
    }

    const ownerId = parseMongoId(item.owner);
    if (!ownerId) {
      console.warn(`⚠️  [${i + 1}/${listings.length}] Listing ${listingId} is missing an owner ID.`);
    }

    // Dates
    const createdAt = parseMongoDate(item.createdAt) || new Date();
    const updatedAt = parseMongoDate(item.updatedAt) || new Date();
    const availableFrom = parseMongoDate(item.availableFrom);
    const availableUntil = parseMongoDate(item.availableUntil);

    // Booking preferences
    const bookingPrefs = item.bookingPrefs || {};
    const instantBooking = Boolean(bookingPrefs.instantBooking);
    const manualApproval = Boolean(bookingPrefs.manualApproval);
    const weekendBookings = Boolean(bookingPrefs.weekendBookings);
    const longTermOnly = Boolean(bookingPrefs.longTermOnly);
    const recurringRentals = Boolean(bookingPrefs.recurringRentals);
    const autoRenewal = Boolean(bookingPrefs.autoRenewal);

    // Amenities
    const amenities = item.amenities || {};
    const climateControlled = Boolean(amenities.climateControlled);
    const cctvSurveillance = Boolean(amenities.cctvSurveillance);
    const lockAvailable = Boolean(amenities.lockAvailable);
    const lighting = Boolean(amenities.lighting);
    const electricity = Boolean(amenities.electricity);
    const fireSafety = Boolean(amenities.fireSafety);
    const insurance = Boolean(amenities.insurance);
    const loadingAssistance = Boolean(amenities.loadingAssistance);

    // Listing data payload
    const listingPayload = {
      status: item.status || 'active',
      isOccupied: Boolean(item.isOccupied),
      title: item.title ? String(item.title).trim() : '',
      description: item.description ? String(item.description).trim() : '',
      category: item.category ? String(item.category).trim() : '',
      street: item.street ? String(item.street).trim() : '',
      city: item.city ? String(item.city).trim() : '',
      state: item.state ? String(item.state).trim() : '',
      pincode: item.pincode ? String(item.pincode).trim() : '',
      availableImmediately: Boolean(item.availableImmediately),
      availableFrom,
      availableUntil,
      minDuration: item.minDuration ? String(item.minDuration) : '1 Month',
      maxDuration: item.maxDuration ? String(item.maxDuration) : '12 Months',
      price: Number(item.price) || 0,
      securityDeposit: Number(item.securityDeposit) || 0,
      lateFee: Number(item.lateFee) || 0,
      cancellationPolicy: item.cancellationPolicy ? String(item.cancellationPolicy).trim() : 'moderate',
      instantBooking,
      manualApproval,
      weekendBookings,
      longTermOnly,
      recurringRentals,
      autoRenewal,
      area: item.area != null && !isNaN(Number(item.area)) ? Number(item.area) : null,
      unit: item.unit ? String(item.unit).trim() : 'sq ft',
      accessHours: item.accessHours ? String(item.accessHours).trim() : null,
      rules: item.rules ? String(item.rules).trim() : '',
      climateControlled,
      cctvSurveillance,
      lockAvailable,
      lighting,
      electricity,
      fireSafety,
      insurance,
      loadingAssistance,
      ownerId: ownerId || '',
      updatedAt,
    };

    // Check if listing already exists to distinguish create vs update
    const existingListing = await prisma.listing.findUnique({
      where: { id: listingId },
    });

    if (existingListing) {
      await prisma.listing.update({
        where: { id: listingId },
        data: listingPayload,
      });
      listingsUpdated++;
      console.log(`🔄 [${i + 1}/${listings.length}] Updated listing: ${listingId} ("${listingPayload.title}")`);
    } else {
      await prisma.listing.create({
        data: {
          id: listingId,
          ...listingPayload,
          createdAt,
        },
      });
      listingsCreated++;
      console.log(`➕ [${i + 1}/${listings.length}] Created listing: ${listingId} ("${listingPayload.title}")`);
    }

    // Process images
    const rawImages = Array.isArray(item.images) ? item.images : [];
    for (const img of rawImages) {
      const publicId = img.public_id || img.publicId;
      const url = img.url;

      if (!publicId || !url) {
        console.warn(`   ⚠️  Skipping image with missing public_id or url for listing ${listingId}`);
        continue;
      }

      // Check if image is already linked to this listing to prevent duplicates on rerun
      const existingImage = await prisma.listingImage.findFirst({
        where: {
          listingId: listingId,
          publicId: publicId,
          url: url,
        },
      });

      if (existingImage) {
        imagesSkipped++;
      } else {
        await prisma.listingImage.create({
          data: {
            listingId: listingId,
            publicId: publicId,
            url: url,
            createdAt: createdAt,
          },
        });
        imagesCreated++;
        console.log(`   📸 Added image (${publicId}) for listing ${listingId}`);
      }
    }
  }

  // Summary counts from DB
  const totalDbListings = await prisma.listing.count();
  const totalDbImages = await prisma.listingImage.count();

  console.log('\n====================================================');
  console.log('✅ Migration Finished Successfully');
  console.log('====================================================');
  console.log(`Listings Created:          ${listingsCreated}`);
  console.log(`Listings Updated:          ${listingsUpdated}`);
  console.log(`Images Created:            ${imagesCreated}`);
  console.log(`Images Already Existing:   ${imagesSkipped}`);
  console.log(`Total Listings in DB:      ${totalDbListings}`);
  console.log(`Total Images in DB:        ${totalDbImages}`);
  console.log('====================================================\n');
}

// Execute migration
migrateListings()
  .catch((err) => {
    console.error('❌ Migration failed with error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
