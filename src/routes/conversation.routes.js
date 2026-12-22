import { Router } from "express";
import * as conversationController from "../controllers/conversation.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const conversationRouter = Router();

// Create a new conversation or retrieve an existing conversation using listing ID
conversationRouter.post(
    "/conversation",
    protect,
    conversationController.createConversation
);

// Get all conversations of the authenticated user, including unread message counts
conversationRouter.get(
    "/conversation",
    protect,
    conversationController.getMyConversation
);

// Get messages of a specific conversation with pagination support
conversationRouter.get(
    "/conversation/:conversationId/messages",
    protect,
    conversationController.getMessages
);

// Send a new message in a specific conversation
conversationRouter.post(
    "/conversation/:conversationId/message",
    protect,
    conversationController.sendMessage
);

// Mark all unread messages received in a specific conversation as read
conversationRouter.patch(
    "/conversation/:conversationId/read",
    protect,
    conversationController.read
);

export default conversationRouter;
