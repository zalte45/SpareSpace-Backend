import app from './src/app.js';
import { connectPostgres } from './src/config/postgres.js';
import { createServer } from 'http';
import { initializeSocket } from './src/config/socket.js';

async function initServer() {
    // Connect PostgreSQL
    await connectPostgres();

    const PORT = process.env.PORT || 3000;

    // Create HTTP server
    const httpServer = createServer(app);

    // Initialize Socket.IO
    const io = initializeSocket(httpServer);

    // Start HTTP + Socket.IO server
    httpServer.listen(PORT, "0.0.0.0", () => {
        console.log(`Server running on port ${PORT}`);
    });
}

initServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
});
