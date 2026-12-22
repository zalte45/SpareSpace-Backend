import { prisma } from "../config/postgres.js";

function formatFavorite(fav) {
    if (!fav) return null;

    let listing = fav.listing;
    if (listing && typeof listing === 'object') {
        const formattedImages = (listing.images || []).map(img => ({
            id: img.id,
            _id: img.id,
            publicId: img.publicId,
            public_id: img.publicId,
            url: img.url,
            createdAt: img.createdAt
        }));

        listing = {
            ...listing,
            id: listing.id,
            _id: listing.id,
            images: formattedImages
        };
    }

    return {
        ...fav,
        id: fav.id,
        _id: fav.id,
        listing
    };
}

export async function getFavorites(req, res) {
    try {
        const userId = req.user.id.toString();

        const favorites = await prisma.favorite.findMany({
            where: { userId },
            include: {
                listing: {
                    include: {
                        images: true,
                        owner: {
                            select: { id: true, username: true, email: true }
                        }
                    }
                }
            },
            orderBy: { createdAt: "desc" }
        });

        return res.status(200).json({
            success: true,
            favorites: favorites.map(formatFavorite)
        });
    } catch (error) {
        console.error("getFavorites error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
}

export async function toggleFavorite(req, res) {
    try {
        const userId = req.user.id.toString();
        const { listingId } = req.body;

        if (!listingId || typeof listingId !== "string") {
            return res.status(400).json({
                success: false,
                message: "Listing ID is required"
            });
        }

        // Verify listing exists
        const listing = await prisma.listing.findUnique({
            where: { id: listingId }
        });

        if (!listing) {
            return res.status(404).json({
                success: false,
                message: "Listing not found"
            });
        }

        const existing = await prisma.favorite.findUnique({
            where: {
                userId_listingId: {
                    userId,
                    listingId
                }
            }
        });

        if (existing) {
            await prisma.favorite.delete({
                where: {
                    userId_listingId: {
                        userId,
                        listingId
                    }
                }
            });

            return res.status(200).json({
                success: true,
                listingId,
                isFavorite: false,
                message: "Removed from favorites"
            });
        } else {
            await prisma.favorite.create({
                data: {
                    userId,
                    listingId
                }
            });

            return res.status(200).json({
                success: true,
                listingId,
                isFavorite: true,
                message: "Added to favorites"
            });
        }
    } catch (error) {
        console.error("toggleFavorite error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
}
