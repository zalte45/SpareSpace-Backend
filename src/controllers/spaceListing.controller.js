import cloudinary from "../services/cloudinary.js";
import { Readable } from "stream";
import jwt from 'jsonwebtoken';
import config from "../config/config.js";
import { listingSchema, updateListingSchema } from "../middleware/listingValidation.js";
import { prisma } from "../config/postgres.js";

/**
 * Normalizes a Prisma listing row into the shape expected by frontend components,
 * including backward-compatible _id aliases, images array, and nested bookingPrefs/amenities objects.
 */
function formatListing(l) {
    if (!l) return null;

    const formattedImages = (l.images || []).map(img => ({
        id: img.id,
        _id: img.id,
        publicId: img.publicId,
        public_id: img.publicId,
        url: img.url,
        createdAt: img.createdAt
    }));

    const bookingPrefs = {
        instantBooking: Boolean(l.instantBooking),
        manualApproval: Boolean(l.manualApproval),
        weekendBookings: Boolean(l.weekendBookings),
        longTermOnly: Boolean(l.longTermOnly),
        recurringRentals: Boolean(l.recurringRentals),
        autoRenewal: Boolean(l.autoRenewal)
    };

    const amenities = {
        climateControlled: Boolean(l.climateControlled),
        cctvSurveillance: Boolean(l.cctvSurveillance),
        lockAvailable: Boolean(l.lockAvailable),
        lighting: Boolean(l.lighting),
        electricity: Boolean(l.electricity),
        fireSafety: Boolean(l.fireSafety),
        insurance: Boolean(l.insurance),
        loadingAssistance: Boolean(l.loadingAssistance)
    };

    let owner = l.owner;
    if (owner && typeof owner === 'object') {
        owner = {
            ...owner,
            _id: owner.id
        };
    } else {
        owner = l.ownerId;
    }

    return {
        ...l,
        id: l.id,
        _id: l.id,
        owner,
        images: formattedImages,
        bookingPrefs,
        amenities
    };
}

export async function Listing(req, res) {
    try {
        // 1. Check access token (or fallback to req.user if protect ran)
        let userId = req.user?.id;

        if (!userId) {
            const accessToken = req.cookies.accessToken;
            if (!accessToken) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid or expired token"
                });
            }

            try {
                const decoded = jwt.verify(accessToken, config.JWT_SECRET);
                userId = decoded.id;
            } catch (err) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid or expired token"
                });
            }
        }

        // 2. Find user
        const user = await prisma.user.findUnique({
            where: { id: userId }
        });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        // 3. Parse bookingPrefs and amenities
        let bookingPrefs = {};
        let amenities = {};

        try {
            if (req.body.bookingPrefs) {
                bookingPrefs = typeof req.body.bookingPrefs === "string"
                    ? JSON.parse(req.body.bookingPrefs)
                    : req.body.bookingPrefs;
            }

            if (req.body.amenities) {
                amenities = typeof req.body.amenities === "string"
                    ? JSON.parse(req.body.amenities)
                    : req.body.amenities;
            }
        } catch (err) {
            return res.status(400).json({
                success: false,
                message: "bookingPrefs and amenities must be valid JSON"
            });
        }

        // 4. Validate listing data using Zod
        const validationData = {
            ...req.body,
            bookingPrefs,
            amenities
        };
        const result = listingSchema.safeParse(validationData);

        if (!result.success) {
            return res.status(400).json({
                success: false,
                errors: result.error.issues
            });
        }

        const data = result.data;

        // 5. Check uploaded images
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({
                success: false,
                message: "At least one image is required"
            });
        }

        if (req.files.length > 5) {
            return res.status(400).json({
                success: false,
                message: "Maximum 5 images allowed"
            });
        }

        // 6. Upload images to Cloudinary
        const uploadedImages = [];
        for (const file of req.files) {
            const uploadResult = await new Promise((resolve, reject) => {
                const uploadStream = cloudinary.uploader.upload_stream(
                    { folder: "SpareSpace" },
                    (error, result) => {
                        if (error) return reject(error);
                        resolve(result);
                    }
                );
                Readable.from(file.buffer).pipe(uploadStream);
            });

            uploadedImages.push({
                url: uploadResult.secure_url,
                public_id: uploadResult.public_id
            });
        }

        // 7. Create listing in PostgreSQL via Prisma nested write
        const createdListing = await prisma.listing.create({
            data: {
                ownerId: user.id,
                title: data.title,
                description: data.description,
                category: data.category,
                street: req.body.street || '',
                city: req.body.city || '',
                state: req.body.state || '',
                pincode: req.body.pincode || '',
                availableImmediately: req.body.availableImmediately === "true" || req.body.availableImmediately === true,
                availableFrom: data.availableFrom ? new Date(data.availableFrom) : null,
                availableUntil: data.availableUntil ? new Date(data.availableUntil) : null,
                minDuration: req.body.minDuration || "1 Month",
                maxDuration: req.body.maxDuration || "12 Months",
                price: Number(data.price),
                securityDeposit: Number(data.securityDeposit || 0),
                lateFee: Number(data.lateFee || 0),
                cancellationPolicy: req.body.cancellationPolicy || "moderate",
                // bookingPrefs
                instantBooking: Boolean(bookingPrefs.instantBooking),
                manualApproval: Boolean(bookingPrefs.manualApproval),
                weekendBookings: Boolean(bookingPrefs.weekendBookings),
                longTermOnly: Boolean(bookingPrefs.longTermOnly),
                recurringRentals: Boolean(bookingPrefs.recurringRentals),
                autoRenewal: Boolean(bookingPrefs.autoRenewal),
                // space details
                area: req.body.area != null && !isNaN(Number(req.body.area)) ? Number(req.body.area) : null,
                unit: req.body.unit || "sq ft",
                accessHours: req.body.accessHours || null,
                rules: req.body.rules || "",
                // amenities
                climateControlled: Boolean(amenities.climateControlled),
                cctvSurveillance: Boolean(amenities.cctvSurveillance),
                lockAvailable: Boolean(amenities.lockAvailable),
                lighting: Boolean(amenities.lighting),
                electricity: Boolean(amenities.electricity),
                fireSafety: Boolean(amenities.fireSafety),
                insurance: Boolean(amenities.insurance),
                loadingAssistance: Boolean(amenities.loadingAssistance),
                // nested images
                images: {
                    create: uploadedImages.map(img => ({
                        publicId: img.public_id,
                        url: img.url
                    }))
                }
            },
            include: {
                images: true,
                owner: {
                    select: {
                        id: true,
                        username: true,
                        email: true
                    }
                }
            }
        });

        return res.status(201).json({
            success: true,
            message: "Listing created successfully",
            listing: formatListing(createdListing)
        });

    } catch (error) {
        console.error("Listing API Error:", error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
}

export async function updateListing(req, res) {
    try {
        const listingId = req.params.id;

        if (!listingId) {
            return res.status(400).json({
                success: false,
                message: "Listing ID is required!"
            });
        }

        // Find existing listing
        const listing = await prisma.listing.findUnique({
            where: { id: listingId },
            include: { images: true }
        });

        if (!listing) {
            return res.status(404).json({
                success: false,
                message: "Listing not present!"
            });
        }

        // Check listing ownership
        if (listing.ownerId !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to edit this listing!"
            });
        }

        // Validate updated data
        const validation = updateListingSchema.safeParse(req.body);
        if (!validation.success) {
            return res.status(400).json({
                success: false,
                message: `The error from validation: ${validation.error.issues
                    .map(issue => issue.message)
                    .join(", ")}`
            });
        }

        const data = validation.data;

        // Parse booking preferences and amenities
        let bookingPrefsUpdate = {};
        if (data.bookingPrefs) {
            bookingPrefsUpdate = typeof data.bookingPrefs === "string"
                ? JSON.parse(data.bookingPrefs)
                : data.bookingPrefs;
        }

        let amenitiesUpdate = {};
        if (data.amenities) {
            amenitiesUpdate = typeof data.amenities === "string"
                ? JSON.parse(data.amenities)
                : data.amenities;
        }

        // ---------------------------------
        // IMAGE CHANGES HANDLER
        // ---------------------------------
        const existingImageIds = listing.images.map(img => img.id);
        const keepImages = req.body.keepImages !== undefined
            ? (typeof req.body.keepImages === "string" ? JSON.parse(req.body.keepImages) : req.body.keepImages)
            : existingImageIds;

        const imagesToKeep = listing.images.filter(img => keepImages.includes(img.id));
        const imagesToRemove = listing.images.filter(img => !keepImages.includes(img.id));

        // Upload new images to Cloudinary
        const newImages = [];
        if (req.files && req.files.length > 0) {
            for (const file of req.files) {
                const uploadResult = await new Promise((resolve, reject) => {
                    const stream = cloudinary.uploader.upload_stream(
                        { folder: "SpareSpace" },
                        (error, result) => {
                            if (error) return reject(error);
                            resolve(result);
                        }
                    );
                    Readable.from(file.buffer).pipe(stream);
                });

                newImages.push({
                    public_id: uploadResult.public_id,
                    url: uploadResult.secure_url
                });
            }
        }

        // Delete removed images from Cloudinary
        for (const image of imagesToRemove) {
            try {
                await cloudinary.uploader.destroy(image.publicId);
            } catch (err) {
                console.error(`Failed to delete Cloudinary image ${image.publicId}:`, err);
            }
        }

        // Update database in transaction
        const updated = await prisma.$transaction(async (tx) => {
            // Delete removed images from DB
            if (imagesToRemove.length > 0) {
                await tx.listingImage.deleteMany({
                    where: {
                        id: { in: imagesToRemove.map(img => img.id) }
                    }
                });
            }

            // Create new images
            if (newImages.length > 0) {
                await tx.listingImage.createMany({
                    data: newImages.map(img => ({
                        listingId,
                        publicId: img.public_id,
                        url: img.url
                    }))
                });
            }

            // Prepare update payload
            const updatePayload = {};

            if (data.title !== undefined) updatePayload.title = data.title;
            if (data.description !== undefined) updatePayload.description = data.description;
            if (data.category !== undefined) updatePayload.category = data.category;
            if (data.street !== undefined) updatePayload.street = data.street;
            if (data.city !== undefined) updatePayload.city = data.city;
            if (data.state !== undefined) updatePayload.state = data.state;
            if (data.pincode !== undefined) updatePayload.pincode = data.pincode;
            if (data.availableImmediately !== undefined) updatePayload.availableImmediately = Boolean(data.availableImmediately);
            if (data.availableFrom !== undefined) updatePayload.availableFrom = data.availableFrom ? new Date(data.availableFrom) : null;
            if (data.availableUntil !== undefined) updatePayload.availableUntil = data.availableUntil ? new Date(data.availableUntil) : null;
            if (data.minDuration !== undefined) updatePayload.minDuration = String(data.minDuration);
            if (data.maxDuration !== undefined) updatePayload.maxDuration = String(data.maxDuration);
            if (data.price !== undefined) updatePayload.price = Number(data.price);
            if (data.securityDeposit !== undefined) updatePayload.securityDeposit = Number(data.securityDeposit);
            if (data.lateFee !== undefined) updatePayload.lateFee = Number(data.lateFee);
            if (data.cancellationPolicy !== undefined) updatePayload.cancellationPolicy = data.cancellationPolicy;
            if (data.area !== undefined) updatePayload.area = data.area != null ? Number(data.area) : null;
            if (data.unit !== undefined) updatePayload.unit = data.unit;
            if (data.accessHours !== undefined) updatePayload.accessHours = data.accessHours;
            if (data.rules !== undefined) updatePayload.rules = data.rules;

            // Merge booking prefs
            if (bookingPrefsUpdate.instantBooking !== undefined) updatePayload.instantBooking = Boolean(bookingPrefsUpdate.instantBooking);
            if (bookingPrefsUpdate.manualApproval !== undefined) updatePayload.manualApproval = Boolean(bookingPrefsUpdate.manualApproval);
            if (bookingPrefsUpdate.weekendBookings !== undefined) updatePayload.weekendBookings = Boolean(bookingPrefsUpdate.weekendBookings);
            if (bookingPrefsUpdate.longTermOnly !== undefined) updatePayload.longTermOnly = Boolean(bookingPrefsUpdate.longTermOnly);
            if (bookingPrefsUpdate.recurringRentals !== undefined) updatePayload.recurringRentals = Boolean(bookingPrefsUpdate.recurringRentals);
            if (bookingPrefsUpdate.autoRenewal !== undefined) updatePayload.autoRenewal = Boolean(bookingPrefsUpdate.autoRenewal);

            // Merge amenities
            if (amenitiesUpdate.climateControlled !== undefined) updatePayload.climateControlled = Boolean(amenitiesUpdate.climateControlled);
            if (amenitiesUpdate.cctvSurveillance !== undefined) updatePayload.cctvSurveillance = Boolean(amenitiesUpdate.cctvSurveillance);
            if (amenitiesUpdate.lockAvailable !== undefined) updatePayload.lockAvailable = Boolean(amenitiesUpdate.lockAvailable);
            if (amenitiesUpdate.lighting !== undefined) updatePayload.lighting = Boolean(amenitiesUpdate.lighting);
            if (amenitiesUpdate.electricity !== undefined) updatePayload.electricity = Boolean(amenitiesUpdate.electricity);
            if (amenitiesUpdate.fireSafety !== undefined) updatePayload.fireSafety = Boolean(amenitiesUpdate.fireSafety);
            if (amenitiesUpdate.insurance !== undefined) updatePayload.insurance = Boolean(amenitiesUpdate.insurance);
            if (amenitiesUpdate.loadingAssistance !== undefined) updatePayload.loadingAssistance = Boolean(amenitiesUpdate.loadingAssistance);

            return tx.listing.update({
                where: { id: listingId },
                data: updatePayload,
                include: {
                    images: true,
                    owner: {
                        select: {
                            id: true,
                            username: true,
                            email: true
                        }
                    }
                }
            });
        });

        return res.status(200).json({
            success: true,
            message: "Listing updated successfully!",
            listing: formatListing(updated)
        });

    } catch (error) {
        console.error("updateListing error:", error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
}

export async function deleteListing(req, res) {
    try {
        const listingId = req.params.id;

        if (!listingId) {
            return res.status(400).json({
                success: false,
                message: "Listing ID is required"
            });
        }

        const listing = await prisma.listing.findUnique({
            where: { id: listingId }
        });

        if (!listing) {
            return res.status(404).json({
                success: false,
                message: "Listing not found"
            });
        }

        // Check ownership
        if (listing.ownerId !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to archive this listing"
            });
        }

        // Check occupation
        if (listing.isOccupied === true) {
            return res.status(409).json({
                success: false,
                message: "Archiving is forbidden while the space is occupied"
            });
        }

        // Soft delete / archive
        await prisma.listing.update({
            where: { id: listingId },
            data: { status: "archived" }
        });

        return res.status(200).json({
            success: true,
            message: "The space has been archived successfully"
        });

    } catch (error) {
        console.error("deleteListing error:", error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
}

export async function getMySpaces(req, res) {
    try {
        let userId = req.user?.id;

        if (!userId) {
            const accessToken = req.cookies.accessToken;
            if (!accessToken) {
                return res.status(401).json({
                    success: false,
                    message: "Access token missing",
                });
            }

            try {
                const decoded = jwt.verify(accessToken, config.JWT_SECRET);
                userId = decoded.id;
            } catch (err) {
                return res.status(401).json({
                    success: false,
                    message: "Access token expired or invalid",
                });
            }
        }

        const user = await prisma.user.findUnique({
            where: { id: userId }
        });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found",
            });
        }

        const listings = await prisma.listing.findMany({
            where: { ownerId: user.id },
            include: { images: true },
            orderBy: { createdAt: "desc" }
        });

        return res.status(200).json({
            success: true,
            count: listings.length,
            listings: listings.map(formatListing),
        });

    } catch (error) {
        console.error("getMySpaces error:", error);
        return res.status(500).json({
            success: false,
            message: `error from catch: ${error.message}`,
        });
    }
}

export async function getAllSpaces(req, res) {
    try {
        const {
            search,
            city,
            pincode,
            category,
            minPrice,
            maxPrice,
            minArea,
            maxArea,
            amenities,
            sort = "newest",
            page = 1,
            limit = 10,
            availableFrom,
        } = req.query;

        // -----------------------------
        // Build Prisma where filter
        // -----------------------------
        const where = {
            status: "active"
        };

        // Search in title, description, or city
        if (search) {
            where.OR = [
                { title: { contains: search, mode: "insensitive" } },
                { description: { contains: search, mode: "insensitive" } },
                { city: { contains: search, mode: "insensitive" } },
            ];
        }

        // City
        if (city) {
            where.city = { contains: city, mode: "insensitive" };
        }

        // Pincode
        if (pincode) {
            where.pincode = String(pincode).trim();
        }

        // Category
        if (category) {
            where.category = { equals: category, mode: "insensitive" };
        }

        // Price
        if (minPrice || maxPrice) {
            where.price = {};
            if (minPrice) where.price.gte = Number(minPrice);
            if (maxPrice) where.price.lte = Number(maxPrice);
        }

        // Area
        if (minArea || maxArea) {
            where.area = {};
            if (minArea) where.area.gte = Number(minArea);
            if (maxArea) where.area.lte = Number(maxArea);
        }

        // Available from
        if (availableFrom) {
            where.availableFrom = {
                lte: new Date(availableFrom)
            };
        }

        // Amenities filter
        if (amenities) {
            const amenityList = Array.isArray(amenities)
                ? amenities
                : String(amenities).split(",").map(a => a.trim());

            for (const amenity of amenityList) {
                if (amenity && typeof where[amenity] !== "object") {
                    where[amenity] = true;
                }
            }
        }

        // -----------------------------
        // Pagination
        // -----------------------------
        const currentPage = Math.max(Number(page) || 1, 1);
        const itemsPerPage = Math.max(Number(limit) || 10, 1);
        const skip = (currentPage - 1) * itemsPerPage;

        // -----------------------------
        // Sorting
        // -----------------------------
        let orderBy = { createdAt: "desc" };

        if (sort === "oldest") {
            orderBy = { createdAt: "asc" };
        } else if (sort === "priceLow") {
            orderBy = { price: "asc" };
        } else if (sort === "priceHigh") {
            orderBy = { price: "desc" };
        } else if (sort === "areaLow") {
            orderBy = { area: "asc" };
        } else if (sort === "areaHigh") {
            orderBy = { area: "desc" };
        }

        // -----------------------------
        // Execute queries in parallel
        // -----------------------------
        const [total, listings] = await Promise.all([
            prisma.listing.count({ where }),
            prisma.listing.findMany({
                where,
                include: {
                    images: true,
                    owner: {
                        select: {
                            id: true,
                            username: true,
                            email: true
                        }
                    }
                },
                orderBy,
                skip,
                take: itemsPerPage,
            })
        ]);

        const totalPages = Math.ceil(total / itemsPerPage);

        return res.status(200).json({
            success: true,
            listings: listings.map(formatListing),
            total,
            totalPages,
            currentPage,
            limit: itemsPerPage,
        });

    } catch (error) {
        console.error("getAllSpaces error:", error);
        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
}

export async function getSpaceById(req, res) {
    try {
        const { id } = req.params;

        if (!id) {
            return res.status(400).json({
                success: false,
                message: "Listing ID is required"
            });
        }

        const listing = await prisma.listing.findUnique({
            where: { id },
            include: {
                images: true,
                owner: {
                    select: {
                        id: true,
                        username: true,
                        email: true
                    }
                }
            }
        });

        if (!listing) {
            return res.status(404).json({
                success: false,
                message: "Listing not found",
            });
        }

        return res.status(200).json({
            success: true,
            listing: formatListing(listing),
        });

    } catch (error) {
        console.error("getSpaceById error:", error);
        return res.status(500).json({
            success: false,
            message: error.message,
        });
    }
}

export async function getFilteredSpaces(req, res) {
    return getAllSpaces(req, res);
}
