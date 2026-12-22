import dotenv from "dotenv";

dotenv.config();

if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not defined in environment variables !");
}
if (!process.env.EMAIL_USER) {
    throw new Error("EMAIL_USER is not defined in environment variables !");
}
if (!process.env.EMAIL_PASS) {
    throw new Error("EMAIL_PASS is not defined in environment variables !");
}
if (!process.env.CLOUDINARY_CLOUD_NAME) {
    throw new Error("CLOUDINARY_CLOUD_NAME is not defined in environment variables !");
}
if (!process.env.CLOUDINARY_API_KEY) {
    throw new Error("CLOUDINARY_API_KEY is not defined in environment variables !");
}
if (!process.env.CLOUDINARY_API_SECRET) {
    throw new Error("CLOUDINARY_API_SECRET is not defined in environment variables !");
}
if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not defined in environment variables !");
}
if (!process.env.DIRECT_URL) {
    throw new Error("DIRECT_URL is not defined in environment variables !");
}
if (!process.env.FRONTEND_URL) {
    throw new Error("FRONTEND_URL is not defined in environment variables !");
}

const config = {
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
    MONGO_URI: process.env.MONGO_URI || null,
    JWT_SECRET: process.env.JWT_SECRET,
    EMAIL_USER: process.env.EMAIL_USER,
    EMAIL_PASS: process.env.EMAIL_PASS,
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_URL: process.env.DIRECT_URL,
    FRONTEND_URL: process.env.FRONTEND_URL
};

export default config;
