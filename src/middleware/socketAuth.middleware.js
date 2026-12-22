import jwt from "jsonwebtoken";
import config from "../config/config.js";
import { prisma } from "../config/postgres.js";
import cookie from "cookie-parser"

export const socketAuth = async (socket, next) => {
        try {
            //1 Extract cookies from socket handshake
            const cookies=cookie.parse(
                socket.handshake.header.cookie || ""
            );
            const accessToken=cookies.accessToken;
            if (!accessToken) {
                return next(new Error("Authentication token missing"));
            }
            //2. Verify access token

            const decode=jwt.verify(
                accessToken,
                config.JWT_SECRET
            )
            //3.Validate token payload
            if (!decode||decode.id||decode.sessionId) {
                return next(new Error("Invalid session token"));
            }

            //4.Validate session
            const session=await prisma.session.findUnique({
                where:{
                    id:decode.sessionId
                }
            })

            if (!session||session.revoked||session.user.toString()!==decode.id.toString()) {
                return next(new Error("Session revoked or expired !"))
            }
            //5.Attach authenticated user and session
            socket.user=decode;
            socket.session=session;
        } catch (error) {
            console.error("Socket authentication error:",error);
            next(new Error("Invalid or expired session"))
        }
    }