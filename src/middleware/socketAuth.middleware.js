import jwt from "jsonwebtoken";
import config from "../config/config.js";
import { prisma } from "../config/postgres.js";

export const socketAuth = async (socket, next) => {
    try {
        // 1. Extract cookies from socket handshake
        const cookieHeader = socket.handshake.headers?.cookie || "";

        const accessTokenCookie = cookieHeader
            .split(";")
            .map((item) => item.trim())
            .find((item) => item.startsWith("accessToken="));

        const accessToken = accessTokenCookie
            ? decodeURIComponent(
                accessTokenCookie.slice("accessToken=".length)
            )
            : null;

        if (!accessToken) {
            return next(new Error("Authentication token missing"));
        }

        // 2. Verify access token
        const decoded = jwt.verify(
            accessToken,
            config.JWT_SECRET
        );

        // 3. Validate token payload
        if (!decoded || !decoded.id || !decoded.sessionId) {
            return next(new Error("Invalid session token"));
        }

        // 4. Validate session
        const session = await prisma.session.findUnique({
            where: {
                id: decoded.sessionId
            }
        });

        if (
            !session ||
            session.revoked ||
            session.user.toString() !== decoded.id.toString()
        ) {
            return next(new Error("Session revoked or expired!"));
        }

        // 5. Attach authenticated user and session
        socket.user = decoded;
        socket.session = session;

        // 6. Allow connection
        return next();

    } catch (error) {
        console.error("Socket authentication error:", error);
        return next(new Error("Invalid or expired session"));
    }
};
