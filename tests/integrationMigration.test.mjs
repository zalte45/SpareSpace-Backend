import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/config/postgres.js";
import app from "../src/app.js";

describe("SpareSpace End-to-End PostgreSQL & Prisma Migration Integration Tests", () => {
  test("1. Database connection & data integrity check", async () => {
    const userCount = await prisma.user.count();
    const listingCount = await prisma.listing.count();
    const bookingCount = await prisma.booking.count();
    const imageCount = await prisma.listingImage.count();

    assert.ok(userCount >= 3, `Expected at least 3 users, found ${userCount}`);
    assert.ok(listingCount >= 13, `Expected at least 13 listings, found ${listingCount}`);
    assert.ok(bookingCount >= 13, `Expected at least 13 bookings, found ${bookingCount}`);
    assert.ok(imageCount >= 13, `Expected at least 13 images, found ${imageCount}`);
  });

  test("2. Relational integrity: Listing owners, images, and bookings", async () => {
    const sampleListing = await prisma.listing.findFirst({
      where: { id: "6a8e8ec15b26e7301f357ab8" },
      include: {
        owner: true,
        images: true,
        bookings: true,
      },
    });

    assert.ok(sampleListing, "Listing 6a8e8ec15b26e7301f357ab8 should exist");
    assert.equal(sampleListing.owner.id, "6a81c2448004d1f25ea70b4f");
    assert.equal(sampleListing.owner.username, "zalte45");
    assert.ok(sampleListing.images.length > 0);
  });

  test("3. Relational integrity: Booking with renter, host, and listing", async () => {
    const sampleBooking = await prisma.booking.findFirst({
      where: { id: 1 },
      include: {
        renter: true,
        host: true,
        listing: {
          include: { images: true },
        },
      },
    });

    assert.ok(sampleBooking, "Booking 1 should exist");
    assert.equal(sampleBooking.renter.id, "6a82d154a68252242b611cb0");
    assert.equal(sampleBooking.renter.username, "zalte54");
    assert.equal(sampleBooking.host.id, "6a81c2448004d1f25ea70b4f");
    assert.equal(sampleBooking.host.username, "zalte45");
    assert.ok(sampleBooking.listing, "Booking should have linked listing");
    assert.ok(sampleBooking.listing.images.length > 0, "Listing should have images");
  });

  test("4. Favorite domain: Create, query, and toggle favorite", async () => {
    const userId = "6a82d154a68252242b611cb0";
    const listingId = "6a8e8ec15b26e7301f357ab8";

    // Clean up if already favorited
    await prisma.favorite.deleteMany({
      where: { userId, listingId },
    });

    // Create favorite
    const fav = await prisma.favorite.create({
      data: { userId, listingId },
      include: { listing: true, user: true },
    });

    assert.equal(fav.userId, userId);
    assert.equal(fav.listingId, listingId);
    assert.equal(fav.listing.title, "Downtown Garage");
    assert.equal(fav.user.username, "zalte54");

    // Clean up
    await prisma.favorite.delete({
      where: { id: fav.id },
    });
  });

  test("5. Filtering and pagination on Listings via Prisma", async () => {
    const activeListings = await prisma.listing.findMany({
      where: {
        status: "active",
        city: { contains: "Pune", mode: "insensitive" },
      },
      include: { images: true },
      take: 5,
    });

    assert.ok(activeListings.length > 0, "Should return active listings in Pune");
    for (const l of activeListings) {
      assert.equal(l.status, "active");
      assert.ok(l.city.toLowerCase().includes("pune"));
    }
  });

  test("6. OTP lifecycle via Prisma", async () => {
    const testEmail = "test_otp_verify@example.com";
    const testUserId = "6a82d154a68252242b611cb0";
    const testHash = "dummy-hash-12345";

    // Clean up
    await prisma.otp.deleteMany({ where: { user: testUserId } });

    // Create
    const otp = await prisma.otp.create({
      data: {
        email: testEmail,
        user: testUserId,
        otpHashed: testHash,
        otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
      include: {
        userRelation: true,
      },
    });

    assert.equal(otp.email, testEmail);
    assert.equal(otp.userRelation.username, "zalte54");

    // Query by hash
    const found = await prisma.otp.findFirst({
      where: { otpHashed: testHash },
    });
    assert.ok(found);

    // Delete
    const deleted = await prisma.otp.deleteMany({
      where: { user: testUserId },
    });
    assert.equal(deleted.count, 1);
  });
});
