import { Server } from "socket.io";
import config from "./config.js";
import { socketAuth } from "../middleware/socketAuth.middleware.js";

export function initializeSocket(httpSever) {
    const io = new Server(httpSever, {
        cors: {
            origin: config.FRONTEND_URL,
            credentials: true
        }
    })
    //Authenticate every socket connection
    io.use(socketAuth)
    //Listen for client connections
    io.on("connection", (socket) => {
        const userId=socket.user.id
        //Join authenticated user's private room
        socket.join(`user_${userId}`);
        console.log("user connected:",{userId});

        //Listen for client disconnection
        socket.on("disconnection",() => {
          console.log("User disconnected:",{userId})
        }
        )
    }
    )
    return io;
}