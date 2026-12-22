import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import config from '../config/config.js';
import sendEmail from '../services/email.service.js';
import { generateOtp, getOtpHtml, getOtpHtmlForget } from '../utils/utils.js';
import { prisma } from '../config/postgres.js';

export async function register(req, res) {
    try {
        const { username, email, password, role } = req.body;

        const isAlreadyRegister = await prisma.user.findFirst({
            where: {
                OR: [
                    { username },
                    { email }
                ]
            }
        });

        if (isAlreadyRegister) {
            return res.status(409).json({
                Message: "User already exist please try to login"
            });
        }

        const hashedPassword = crypto.createHash("sha256").update(password).digest("hex");

        const user = await prisma.user.create({
            data: {
                username,
                email,
                password: hashedPassword,
                role: role || "Renter"
            }
        });

        const verifyToken = jwt.sign({
            email: user.email
        }, config.JWT_SECRET, {
            expiresIn: "10m"
        });

        const otp = generateOtp();
        console.log("GENERATED OTP IS:", otp);

        const otpHtml = getOtpHtml(otp);
        const otpHashed = crypto.createHash("sha256").update(otp).digest("hex");
        const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

        await prisma.otp.create({
            data: {
                email,
                user: user.id,
                otpHashed,
                otpExpiresAt
            }
        });

        await sendEmail(email, "OTP verification", `Your otp code is ${otp}`, otpHtml);

        return res.status(201).json({
            Message: "User register successfully !!",
            user: {
                username: user.username,
                email: user.email,
                id: user.id,
                _id: user.id
            },
            verifyToken
        });

    } catch (error) {
        console.error("Register Error:", error);
        return res.status(500).json({
            message: "Internal server error"
        });
    }
}

export async function getMe(req, res) {
    try {
        const accessToken = req.cookies.accessToken;
        const refreshToken = req.cookies.refreshToken;

        if (!accessToken || !refreshToken) {
            return res.status(401).json({
                Message: "Tokens not found"
            });
        }

        const decoded = jwt.verify(accessToken, config.JWT_SECRET);
        const user = await prisma.user.findUnique({
            where: { id: decoded.id },
            select: {
                id: true,
                username: true,
                email: true,
                role: true,
                verified: true
            }
        });

        if (!user) {
            return res.status(404).json({
                Message: "User not found"
            });
        }

        const refreshTokenHashed = crypto.createHash("sha256").update(refreshToken).digest("hex");

        const session = await prisma.session.findFirst({
            where: {
                refreshTokenHashed
            }
        });

        if (!session || session.revoked) {
            return res.status(401).json({
                Message: "Session revoked or expired. Please login again."
            });
        }

        return res.status(200).json({
            Message: "User found successfully ! and logged in",
            user: {
                ...user,
                _id: user.id
            },
            session: {
                ...session,
                _id: session.id
            }
        });
    } catch (error) {
        console.error("getMe Error:", error);
        return res.status(401).json({
            Message: "Invalid or expired token !",
            error: error.message
        });
    }
}

export async function login(req, res) {
    const { email, password } = req.body;
    try {
        const user = await prisma.user.findUnique({
            where: { email }
        });

        if (!user) {
            return res.status(400).json({
                Message: "Invalid email or password !"
            });
        }

        const hashedPassword = crypto.createHash("sha256").update(password).digest("hex");
        const isValidPassword = hashedPassword === user.password;

        if (!isValidPassword) {
            return res.status(400).json({
                Message: "invalid email or password !"
            });
        }

        const refreshToken = jwt.sign({
            id: user.id
        }, config.JWT_SECRET, {
            expiresIn: "7d"
        });

        const refreshTokenHashed = crypto.createHash("sha256").update(refreshToken).digest("hex");

        const session = await prisma.session.create({
            data: {
                user: user.id,
                refreshTokenHashed,
                ip: req.ip || '',
                userAgent: req.headers["user-agent"] || ''
            }
        });

        const accessToken = jwt.sign({
            id: user.id,
            sessionId: session.id
        }, config.JWT_SECRET, {
            expiresIn: "15m"
        });

        const isProduction = process.env.NODE_ENV === "production";
        res.cookie("refreshToken", refreshToken, {
            httpOnly: true,
            secure: isProduction,
            sameSite: isProduction ? "none" : "lax",
            path: "/",
            maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
        });

        res.cookie("accessToken", accessToken, {
            httpOnly: true,
            secure: isProduction,
            sameSite: isProduction ? "none" : "lax",
            path: "/",
            maxAge: 15 * 60 * 1000 // 15 minutes
        });

        return res.status(200).json({
            Message: "Logged in successfully",
            user: {
                username: user.username,
                email: user.email,
                id: user.id,
                _id: user.id,
                verified: user.verified,
                Role: user.role,
                role: user.role,
            }
        });

    } catch (error) {
        console.error("Login Error:", error);
        return res.status(500).json({
            Message: "Internal server error"
        });
    }
}

export async function tokenRotate(req, res) {
    const { refreshToken } = req.cookies;
    if (!refreshToken) {
        return res.status(401).json({
            Message: "Refresh Token not found !"
        });
    }

    const refreshTokenHashed = crypto.createHash("sha256").update(refreshToken).digest("hex");
    const session = await prisma.session.findFirst({
        where: {
            refreshTokenHashed,
            revoked: false
        }
    });

    if (!session) {
        return res.status(401).json({
            Message: "invalid refresh token !"
        });
    }

    const isProduction = process.env.NODE_ENV === "production";
    const accessToken = jwt.sign({
        id: session.user,
        sessionId: session.id
    }, config.JWT_SECRET, {
        expiresIn: "15m"
    });

    const newRefreshToken = jwt.sign({
        id: session.user
    }, config.JWT_SECRET, {
        expiresIn: "7d"
    });

    const newRefreshTokenHashed = crypto.createHash("sha256").update(newRefreshToken).digest("hex");

    await prisma.session.update({
        where: { id: session.id },
        data: {
            refreshTokenHashed: newRefreshTokenHashed
        }
    });

    res.cookie("accessToken", accessToken, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        maxAge: 15 * 60 * 1000 // 15 minutes
    });

    res.cookie("refreshToken", newRefreshToken, {
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        path: "/",
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    return res.status(200).json({
        Message: "Both token rotated successFully !"
    });
}

export async function Logout(req, res) {
    try {
        const refreshToken = req.cookies?.refreshToken;
        const accessToken = req.cookies?.accessToken;

        // Revoke database session if refreshToken is present
        if (refreshToken) {
            const refreshTokenHashed = crypto.createHash("sha256").update(refreshToken).digest("hex");
            const session = await prisma.session.findFirst({
                where: {
                    refreshTokenHashed,
                    revoked: false
                }
            });
            if (session) {
                await prisma.session.update({
                    where: { id: session.id },
                    data: { revoked: true }
                });
            }
        } else if (accessToken) {
            // Fallback: If refreshToken was missing/expired, revoke by sessionId from accessToken
            try {
                const decoded = jwt.verify(accessToken, config.JWT_SECRET);
                if (decoded?.sessionId) {
                    await prisma.session.updateMany({
                        where: { id: decoded.sessionId },
                        data: { revoked: true }
                    });
                }
            } catch {
                // Ignore expired accessToken, continue clearing cookies
            }
        }

        const isProduction = process.env.NODE_ENV === "production";
        const clearCookieOptions = {
            httpOnly: true,
            secure: isProduction,
            sameSite: "strict",
            path: "/"
        };

        res.clearCookie("accessToken", clearCookieOptions);
        res.clearCookie("refreshToken", clearCookieOptions);

        return res.status(200).json({
            Message: "Logout SuccessFull"
        });
    } catch (error) {
        console.error("Logout Error:", error);
        return res.status(500).json({
            Message: "Internal server error"
        });
    }
}

export async function verifyOtp(req, res) {
    try {
        const { otp, verifyToken } = req.body;

        if (!otp || !verifyToken) {
            return res.status(401).json({
                Message: "Invalid otp or verifyToken"
            });
        }

        const decoded = jwt.verify(verifyToken, config.JWT_SECRET);
        const otpHashed = crypto.createHash("sha256").update(otp).digest("hex");

        const otpDoc = await prisma.otp.findFirst({
            where: {
                email: decoded.email,
                otpHashed
            }
        });

        if (!otpDoc) {
            return res.status(401).json({
                message: "Invalid OTP"
            });
        }

        // Check whether OTP has expired
        if (otpDoc.otpExpiresAt && new Date() > otpDoc.otpExpiresAt) {
            await prisma.otp.deleteMany({
                where: { user: otpDoc.user }
            });

            return res.status(401).json({
                message: "OTP has expired"
            });
        }

        const updatedUser = await prisma.user.update({
            where: { id: otpDoc.user },
            data: { verified: true }
        });

        await prisma.otp.deleteMany({
            where: { user: otpDoc.user }
        });

        return res.status(200).json({
            message: "Email verified successfully !",
            user: {
                username: updatedUser.username,
                email: updatedUser.email,
                verified: updatedUser.verified,
                id: updatedUser.id,
                _id: updatedUser.id
            }
        });

    } catch (err) {
        console.error("verifyOtp Error:", err);
        return res.status(401).json({
            message: "Verify token is invalid or expired"
        });
    }
}

export async function forgotOtp(req, res) {
    const email = req.body.email;
    if (!email) {
        return res.status(401).json({
            Message: "Invalid email"
        });
    }

    const user = await prisma.user.findUnique({
        where: { email }
    });

    if (!user) {
        return res.status(401).json({
            Message: "User not found"
        });
    }

    const otp = generateOtp();
    const otpHashed = crypto.createHash("sha256").update(otp).digest("hex");
    const getOtpHtml = getOtpHtmlForget(otp);

    await sendEmail(email, "Rest Otp", `Your otp code is ${otp}`, getOtpHtml);

    await prisma.otp.create({
        data: {
            email,
            user: user.id,
            otpHashed
        }
    });

    return res.status(201).json({
        Message: "User found !"
    });
}

export async function forgotOtpVerify(req, res) {
    const { otp, email } = req.body;
    if (!otp || !email) {
        return res.status(400).json({
            Message: "Invalid otp or email"
        });
    }

    const otpHashed = crypto.createHash("sha256").update(otp).digest("hex");
    const otpDoc = await prisma.otp.findFirst({
        where: {
            email,
            otpHashed
        }
    });

    if (!otpDoc) {
        return res.status(401).json({
            Message: "User not found"
        });
    }

    const resetToken = jwt.sign({
        user: otpDoc.user,
        email: otpDoc.email
    }, config.JWT_SECRET, {
        expiresIn: "10m"
    });

    return res.status(201).json({
        Message: "User find ",
        resetToken
    });
}

export async function newPassword(req, res) {
    const { password, resetToken } = req.body;

    if (!password || !resetToken) {
        return res.status(400).json({
            Message: "Invalid credential"
        });
    }

    const passwordHash = crypto.createHash("sha256").update(password).digest("hex");
    let decoded;

    try {
        decoded = jwt.verify(resetToken, config.JWT_SECRET);
    } catch (err) {
        return res.status(400).json({
            Message: "Invalid or expired reset token"
        });
    }

    const user = await prisma.user.findUnique({
        where: { id: decoded.user }
    });

    if (!user) {
        return res.status(404).json({
            Message: "User not found"
        });
    }

    if (user.password === passwordHash) {
        return res.status(400).json({
            Message: "can't send old password again plz try new !"
        });
    }

    await prisma.user.update({
        where: { id: decoded.user },
        data: { password: passwordHash }
    });

    return res.status(201).json({
        Message: "Password rest successFull !"
    });
}
