import { prisma } from "../config/postgres.js";

const conversationInclude = {
    host: {
        select: {
            id: true,
            username: true,
            email: true,
        },
    },
    renter: {
        select: {
            id: true,
            username: true,
            email: true,
        },
    },
};

export default async function createOrGetConversation({ listingId, renterId }) {
    const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: {
            id: true,
            ownerId: true,
            title: true,
        },
    });
    if (!listing) {
        throw new Error("LISTING_NOT_FOUND");
    }

    const hostId = listing.ownerId;

    if (hostId === renterId) {
        throw new Error("CANNOT_MESSAGE_SELF");
    }

    const existingConversation = await prisma.conversation.findUnique({
        where: {
            listingId_renterId: {
                listingId,
                renterId,
            },
        },
        include: conversationInclude,
    });
    if (existingConversation) {
        return {
            conversation: existingConversation,
            created: false,
        };
    }

    // Create new conversation
    const conversation = await prisma.conversation.create({
        data: {
            listing: {
                connect: {
                    id_title: {
                        id: listingId,
                        title: listing.title,
                    },
                },
            },
            renter: {
                connect: { id: renterId },
            },
            host: {
                connect: { id: hostId },
            },
        },
        include: conversationInclude,
    });
    return {
        conversation,
        created: true,
    };
}