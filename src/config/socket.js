import { Server } from "socket.io";
import config from "./config.js";
import { prisma } from "./postgres.js";
import { socketAuth } from "../middleware/socketAuth.middleware.js";

let ioInstance = null;
// Map<userId, Set<socketId>> to track multi-tab presence accurately
const onlineUsers = new Map();

export function getIO() {
    return ioInstance;
}

export function isUserOnline(userId) {
    const sockets = onlineUsers.get(userId);
    return Boolean(sockets && sockets.size > 0);
}

export function getOnlineUserIds() {
    return Array.from(onlineUsers.keys());
}

function addUserSocket(userId, socketId) {
    const wasOnline = isUserOnline(userId);
    if (!onlineUsers.has(userId)) {
        onlineUsers.set(userId, new Set());
    }
    onlineUsers.get(userId).add(socketId);
    return !wasOnline;
}

function removeUserSocket(userId, socketId) {
    const sockets = onlineUsers.get(userId);
    if (!sockets) return false;
    sockets.delete(socketId);
    if (sockets.size === 0) {
        onlineUsers.delete(userId);
        return true;
    }
    return false;
}

export function initializeSocket(httpServer) {
    const allowedOrigins = Array.from(
        new Set([
            config.FRONTEND_URL,
            "http://localhost:5173",
            "https://spare-space-personal.vercel.app",
        ].filter(Boolean))
    );

    const io = new Server(httpServer, {
        cors: {
            origin: allowedOrigins,
            credentials: true,
        },
    });

    ioInstance = io;

    // Authenticate every socket connection
    io.use(socketAuth);

    // Listen for client connections
    io.on("connection", (socket) => {
        const userId = socket.user.id;

        // Join authenticated user's private room
        socket.join(`user_${userId}`);

        // Track online presence
        const becameOnline = addUserSocket(userId, socket.id);
        socket.emit("online_users", { userIds: getOnlineUserIds() });

        if (becameOnline) {
            socket.broadcast.emit("user_online", { userId });
        }

        console.log("User connected:", { userId, socketId: socket.id });

        // Join a conversation room after verifying membership
        socket.on("join_conversation", async ({ conversationId } = {}, callback) => {
            try {
                if (!conversationId) {
                    return callback?.({ success: false, message: "conversationId required" });
                }

                const conversation = await prisma.conversation.findUnique({
                    where: { id: conversationId },
                    select: { id: true, hostId: true, renterId: true },
                });

                if (!conversation) {
                    return callback?.({ success: false, message: "Conversation not found" });
                }

                if (conversation.hostId !== userId && conversation.renterId !== userId) {
                    return callback?.({ success: false, message: "Not authorized" });
                }

                socket.join(`conversation_${conversationId}`);
                return callback?.({ success: true, conversationId });
            } catch (error) {
                console.error("join_conversation error:", error);
                return callback?.({ success: false, message: "Failed to join conversation" });
            }
        });

        // Leave a conversation room
        socket.on("leave_conversation", ({ conversationId } = {}) => {
            if (conversationId) {
                socket.leave(`conversation_${conversationId}`);
            }
        });

        // Send a message in real time and persist to database
        socket.on("send_message", async (payload = {}, callback) => {
            try {
                const { conversationId } = payload;
                const rawText = payload.data ?? payload.body ?? payload.content;

                if (!conversationId) {
                    return callback?.({ success: false, message: "conversationId required" });
                }

                if (typeof rawText !== "string" || rawText.trim().length === 0) {
                    return callback?.({ success: false, message: "Message must be a non-empty string." });
                }

                const trimmedBody = rawText.trim();

                const conversation = await prisma.conversation.findUnique({
                    where: { id: conversationId },
                    include: {
                        host: { select: { id: true, username: true, email: true } },
                        renter: { select: { id: true, username: true, email: true } },
                    },
                });

                if (!conversation) {
                    return callback?.({ success: false, message: "Conversation not found." });
                }

                if (conversation.hostId !== userId && conversation.renterId !== userId) {
                    return callback?.({
                        success: false,
                        message: "You are not authorized to send messages in this conversation.",
                    });
                }

                const message = await prisma.message.create({
                    data: {
                        senderId: userId,
                        conversationId,
                        body: trimmedBody,
                    },
                });

                await prisma.conversation.update({
                    where: { id: conversationId },
                    data: {
                        lastMessageAt: message.createdAt,
                    },
                });

                const eventPayload = {
                    conversationId,
                    message,
                    listing: {
                        id: conversation.listingId,
                        title: conversation.listingTitle,
                    },
                    host: conversation.host,
                    renter: conversation.renter,
                };

                io.to(`user_${conversation.hostId}`).emit("new_message", eventPayload);
                if (conversation.renterId !== conversation.hostId) {
                    io.to(`user_${conversation.renterId}`).emit("new_message", eventPayload);
                }

                return callback?.({
                    success: true,
                    message: "Message sent successfully.",
                    data: message,
                });
            } catch (error) {
                console.error("Socket send_message error:", error);
                return callback?.({ success: false, message: "Failed to send message." });
            }
        });

        // Mark unread messages as read in real time
        socket.on("mark_read", async ({ conversationId } = {}, callback) => {
            try {
                if (!conversationId) {
                    return callback?.({ success: false, message: "conversationId required" });
                }

                const conversation = await prisma.conversation.findUnique({
                    where: { id: conversationId },
                    select: { hostId: true, renterId: true },
                });

                if (!conversation) {
                    return callback?.({ success: false, message: "Conversation doesn't exist!" });
                }

                if (conversation.hostId !== userId && conversation.renterId !== userId) {
                    return callback?.({ success: false, message: "Unauthorized user!" });
                }

                const otherUserId =
                    userId === conversation.hostId
                        ? conversation.renterId
                        : conversation.hostId;

                const readAt = new Date();
                const result = await prisma.message.updateMany({
                    where: {
                        conversationId,
                        senderId: otherUserId,
                        readAt: null,
                    },
                    data: { readAt },
                });

                if (result.count > 0) {
                    const readPayload = {
                        conversationId,
                        readerId: userId,
                        readAt: readAt.toISOString(),
                        updatedCount: result.count,
                    };
                    io.to(`user_${otherUserId}`).emit("messages_read", readPayload);
                    io.to(`user_${userId}`).emit("messages_read", readPayload);
                }

                return callback?.({
                    success: true,
                    updatedCount: result.count,
                    readAt: readAt.toISOString(),
                });
            } catch (error) {
                console.error("Socket mark_read error:", error);
                return callback?.({ success: false, message: "Failed to mark messages as read" });
            }
        });

        // Typing indicators
        socket.on("typing_start", async ({ conversationId } = {}) => {
            if (!conversationId) return;
            try {
                const conv = await prisma.conversation.findUnique({
                    where: { id: conversationId },
                    select: { hostId: true, renterId: true },
                });
                if (!conv || (conv.hostId !== userId && conv.renterId !== userId)) return;
                const otherUserId = userId === conv.hostId ? conv.renterId : conv.hostId;
                io.to(`user_${otherUserId}`).emit("user_typing", {
                    conversationId,
                    userId,
                    isTyping: true,
                });
            } catch {
                // Non-critical ephemeral event
            }
        });

        socket.on("typing_stop", async ({ conversationId } = {}) => {
            if (!conversationId) return;
            try {
                const conv = await prisma.conversation.findUnique({
                    where: { id: conversationId },
                    select: { hostId: true, renterId: true },
                });
                if (!conv || (conv.hostId !== userId && conv.renterId !== userId)) return;
                const otherUserId = userId === conv.hostId ? conv.renterId : conv.hostId;
                io.to(`user_${otherUserId}`).emit("user_typing", {
                    conversationId,
                    userId,
                    isTyping: false,
                });
            } catch {
                // Non-critical ephemeral event
            }
        });

        // Listen for client disconnection
        socket.on("disconnect", () => {
            const wentOffline = removeUserSocket(userId, socket.id);
            if (wentOffline) {
                socket.broadcast.emit("user_offline", { userId });
            }
            console.log("User disconnected:", { userId, socketId: socket.id });
        });
    });

    return io;
}