import { prisma } from "../config/postgres.js";
import createOrGetConversation from "../services/conversation.service.js";
import { getIO, isUserOnline } from "../config/socket.js";

function formatConversationSummary(c, userId) {
    const isHost = userId === c.hostId;
    const otherUser = isHost ? c.renter : c.host;
    const latestMessage = Array.isArray(c.messages) && c.messages.length > 0
        ? c.messages[0]
        : null;

    return {
        conversationId: c.id,
        id: c.id,
        role: isHost ? "Host" : "Renter",
        listing: {
            id: c.listingId,
            title: c.listingTitle,
        },
        otherUser: otherUser
            ? {
                  id: otherUser.id,
                  name: otherUser.username,
                  email: otherUser.email || null,
                  isOnline: isUserOnline(otherUser.id),
              }
            : null,
        lastMessage: latestMessage
            ? {
                  id: latestMessage.id,
                  body: latestMessage.body,
                  senderId: latestMessage.senderId,
                  createdAt: latestMessage.createdAt,
                  readAt: latestMessage.readAt,
              }
            : null,
        lastMessageAt: c.lastMessageAt || latestMessage?.createdAt || null,
        unreadCount: c._count?.messages ?? 0,
    };
}

export async function createConversation(req, res) {
    try {
        // Get authenticated renter ID
        const renterId = req.user.id;

        // Get listing ID from request body
        const { listingId } = req.body;

        // Validate listing ID
        if (!listingId) {
            return res.status(400).json({
                success: false,
                message: "Listing Id required !"
            });
        }

        // Find or create conversation
        const result = await createOrGetConversation({
            listingId,
            renterId
        });

        const formatted = formatConversationSummary(result.conversation, renterId);

        // Return appropriate status
        return res.status(result.created ? 201 : 200).json({
            success: true,
            message: result.created
                ? "Conversation created successfully"
                : "Existing conversation retrieved",
            conversation: {
                ...result.conversation,
                ...formatted
            }
        });

    } catch (error) {
        // Handle known errors
        if (error.message === "LISTING_NOT_FOUND") {
            return res.status(404).json({
                success: false,
                message: "Listing not found",
            });
        }

        if (error.message === "CANNOT_MESSAGE_SELF") {
            return res.status(403).json({
                success: false,
                message: "You cannot message yourself",
            });
        }

        // Handle unexpected errors
        console.error("Create conversation error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error",
        });
    }
}


export async function getMyConversation(req, res) {
    try {
        // Identify user
        const userId = req.user.id;

        // Find conversations based on user
        const conversations = await prisma.conversation.findMany({
            where: {
                OR: [
                    { hostId: userId },
                    { renterId: userId }
                ]
            },

            include: {
                host: {
                    select: {
                        id: true,
                        username: true,
                        email: true
                    }
                },

                renter: {
                    select: {
                        id: true,
                        username: true,
                        email: true
                    }
                },

                // Latest message preview
                messages: {
                    take: 1,
                    orderBy: {
                        createdAt: "desc"
                    },
                    select: {
                        id: true,
                        body: true,
                        senderId: true,
                        createdAt: true,
                        readAt: true
                    }
                },

                // Count unread messages
                _count: {
                    select: {
                        messages: {
                            where: {
                                senderId: {
                                    not: userId
                                },
                                readAt: null
                            }
                        }
                    }
                }
            },

            orderBy: [
                {
                    lastMessageAt: {
                        sort: "desc",
                        nulls: "last"
                    }
                },
                {
                    createdAt: "desc"
                }
            ]
        });

        // Format conversations
        const result = conversations.map((c) => formatConversationSummary(c, userId));

        // Calculate total unread messages
        const totalUnreadCount = result.reduce(
            (total, c) => total + c.unreadCount,
            0
        );

        return res.status(200).json({
            success: true,
            totalConversations: result.length,
            totalUnreadCount,
            conversation: result
        });

    } catch (error) {
        console.error("Get conversations error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
}



export async function getMessages(req, res) {
    try {
        const { conversationId } = req.params;
        const userId = req.user.id;

        // Pagination parameters
        const limit = Math.min(
            Math.max(parseInt(req.query.limit) || 20, 1),
            50
        );

        const cursor = req.query.cursor;

        if (!conversationId) {
            return res.status(400).json({
                success: false,
                message: "conversationId required!"
            });
        }

        // Find conversation
        const conversation = await prisma.conversation.findUnique({
            where: { id: conversationId },
            include: {
                host: {
                    select: {
                        id: true,
                        username: true,
                        email: true
                    }
                },
                renter: {
                    select: {
                        id: true,
                        username: true,
                        email: true
                    }
                }
            }
        });

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found!"
            });
        }

        // Authorization
        if (
            userId !== conversation.hostId &&
            userId !== conversation.renterId
        ) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to access this conversation"
            });
        }

        const isHost = userId === conversation.hostId;

        const currentUser = isHost
            ? conversation.host
            : conversation.renter;

        const otherUser = isHost
            ? conversation.renter
            : conversation.host;

        const role = isHost ? "Host" : "Renter";

        // Fetch messages
        const messages = await prisma.message.findMany({
            where: {
                conversationId
            },
            take: limit + 1,

            ...(cursor && {
                cursor: {
                    id: cursor
                },
                skip: 1
            }),

            orderBy: [
                { createdAt: "desc" },
                { id: "desc" }
            ]
        });

        const hasMore = messages.length > limit;

        if (hasMore) {
            messages.pop();
        }

        const nextCursor = hasMore && messages.length > 0
            ? messages[messages.length - 1].id
            : null;

        // Reverse for chronological display
        messages.reverse();

        return res.status(200).json({
            success: true,
            role,
            conversationId: conversation.id,

            user: {
                id: currentUser.id,
                name: currentUser.username,
                email: currentUser.email || null
            },

            otherUser: {
                id: otherUser.id,
                name: otherUser.username,
                email: otherUser.email || null,
                isOnline: isUserOnline(otherUser.id)
            },

            pagination: {
                limit,
                hasMore,
                nextCursor
            },

            totalMessages: messages.length,
            messages
        });

    } catch (error) {
        if (error?.code === "P2025") {
            return res.status(400).json({
                success: false,
                message: "Invalid pagination cursor."
            });
        }
        console.error("Get message error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
}


export async function sendMessage(req, res) {
    try {
        const { conversationId } = req.params;
        const senderId = req.user.id;
        const { data } = req.body;

        // Validate message
        if (typeof data !== "string" || data.trim().length === 0) {
            return res.status(400).json({
                success: false,
                message: "Message must be a non-empty string."
            });
        }

        // Find conversation
        const conversation = await prisma.conversation.findUnique({
            where: {
                id: conversationId
            },
            include: {
                host: { select: { id: true, username: true, email: true } },
                renter: { select: { id: true, username: true, email: true } }
            }
        });

        // Check conversation existence
        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation not found."
            });
        }

        // Check authorization
        if (
            senderId !== conversation.renterId &&
            senderId !== conversation.hostId
        ) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to send messages in this conversation."
            });
        }

        // Save message
        const message = await prisma.message.create({
            data: {
                senderId,
                conversationId,
                body: data.trim()
            }
        });

        // Update conversation activity
        await prisma.conversation.update({
            where: {
                id: conversationId
            },
            data: {
                lastMessageAt: message.createdAt
            }
        });

        // Broadcast via Socket.IO if initialized
        const io = getIO();
        if (io) {
            const eventPayload = {
                conversationId,
                message,
                listing: {
                    id: conversation.listingId,
                    title: conversation.listingTitle
                },
                host: conversation.host,
                renter: conversation.renter
            };
            io.to(`user_${conversation.hostId}`).emit("new_message", eventPayload);
            if (conversation.renterId !== conversation.hostId) {
                io.to(`user_${conversation.renterId}`).emit("new_message", eventPayload);
            }
        }

        return res.status(201).json({
            success: true,
            message: "Message sent successfully.",
            data: message
        });

    } catch (error) {
        console.error("Send message error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
}


export async function read(req, res) {
    try {
        const { conversationId } = req.params;
        const userId = req.user.id;

        if (!conversationId) {
            return res.status(400).json({
                success: false,
                message: "Conversation ID required!"
            });
        }

        const conversation = await prisma.conversation.findUnique({
            where: {
                id: conversationId
            },
            select: {
                hostId: true,
                renterId: true
            }
        });

        if (!conversation) {
            return res.status(404).json({
                success: false,
                message: "Conversation doesn't exist!"
            });
        }

        // Authorization
        if (
            conversation.hostId !== userId &&
            conversation.renterId !== userId
        ) {
            return res.status(403).json({
                success: false,
                message: "Unauthorized user!"
            });
        }

        // Identify the other participant
        const otherUserId =
            userId === conversation.hostId
                ? conversation.renterId
                : conversation.hostId;

        const readAt = new Date();

        // Mark unread messages as read
        const result = await prisma.message.updateMany({
            where: {
                conversationId,
                senderId: otherUserId,
                readAt: null
            },
            data: {
                readAt
            }
        });

        if (result.count > 0) {
            const io = getIO();
            if (io) {
                const readPayload = {
                    conversationId,
                    readerId: userId,
                    readAt: readAt.toISOString(),
                    updatedCount: result.count
                };
                io.to(`user_${otherUserId}`).emit("messages_read", readPayload);
                io.to(`user_${userId}`).emit("messages_read", readPayload);
            }
        }

        return res.status(200).json({
            success: true,
            message: "Messages marked as read.",
            updatedCount: result.count,
            readAt: readAt.toISOString()
        });

    } catch (error) {
        console.error("Read function error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
}
