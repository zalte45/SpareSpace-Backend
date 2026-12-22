import { prisma } from "../config/postgres.js";

export default async function createOrGetConversation({ listingId, renterId }) {
    const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: {
            id: true,
            ownerId: true,
            title:true
        }
    })
    if (!listing) {
        throw new Error("LISTING_NOT_FOUND !");
    }

    const hostId = listing.ownerId

    if (hostId === renterId) {
        throw new Error("CANNOT_MSG_SELF");
    }

    const existingConversation = await prisma.conversation.findUnique({
        where: {
            listingId_renterId: {
                listingId,
                renterId
            }
        }
    });
    if (existingConversation) {
        return {
            conversation: existingConversation,
            created: false
        }
    };
    //create new conversation 
    const conversation = await prisma.conversation.create({
        data: {
            listing: {
                connect:{
                    id_title:{
                        id:listingId,
                        title:listing.title
                    }
                } 
            },
            renter: {
                connect: { id: renterId }
            },
            host: {
                connect: { id: hostId }
            }
        }
    });
    return {
        conversation,
        created: true
    }

}