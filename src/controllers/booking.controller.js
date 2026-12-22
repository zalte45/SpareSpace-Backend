import { prisma } from "../config/postgres.js";

const parseDuration = (startDateStr, endDateStr, reqDuration) => {
  const start = new Date(startDateStr);
  const end = new Date(endDateStr);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new Error("Invalid start or end date");
  }

  if (start >= end) {
    throw new Error("End date must be after start date");
  }

  let durationMonths =
    (end.getFullYear() - start.getFullYear()) * 12 +
    (end.getMonth() - start.getMonth());

  if (end.getDate() !== start.getDate()) {
    throw new Error("Rental duration must be in complete months");
  }

  if (durationMonths < 1) {
    throw new Error("Rental duration must be at least one month");
  }

  if (
    reqDuration !== undefined &&
    reqDuration !== null &&
    Number(reqDuration) !== durationMonths
  ) {
    throw new Error("Duration months does not match the dates");
  }

  return {
    start,
    end,
    durationMonths,
  };
};

function formatBooking(b) {
  if (!b) return null;

  let listing = b.listing;
  if (listing && typeof listing === 'object') {
    const formattedImages = (listing.images || []).map(img => ({
      id: img.id,
      _id: img.id,
      publicId: img.publicId,
      public_id: img.publicId,
      url: img.url,
      createdAt: img.createdAt
    }));

    listing = {
      ...listing,
      id: listing.id,
      _id: listing.id,
      images: formattedImages
    };
  }

  let renter = b.renter;
  if (renter && typeof renter === 'object') {
    renter = {
      ...renter,
      _id: renter.id
    };
  }

  let host = b.host;
  if (host && typeof host === 'object') {
    host = {
      ...host,
      _id: host.id
    };
  }

  return {
    ...b,
    id: b.id,
    _id: b.id,
    monthlyPrice: Number(b.monthlyPrice),
    securityDeposit: Number(b.securityDeposit),
    platformFee: Number(b.platformFee),
    totalAmount: Number(b.totalAmount),
    renter,
    host,
    listing
  };
}

const checkAvailability = async (listing, start, end, durationMonths) => {
  if (listing.status !== "active") {
    return {
      available: false,
      message: "This listing is not currently active",
    };
  }

  if (listing.isOccupied === true) {
    return {
      available: false,
      message: "This space is currently occupied",
    };
  }

  if (!listing.availableImmediately) {
    if (listing.availableFrom) {
      const availableFrom = new Date(listing.availableFrom);
      if (start < availableFrom) {
        return {
          available: false,
          message: `Space is only available starting from ${availableFrom.toISOString().split("T")[0]}`,
        };
      }
    }

    if (listing.availableUntil) {
      const availableUntil = new Date(listing.availableUntil);
      if (end > availableUntil) {
        return {
          available: false,
          message: `Space is only available until ${availableUntil.toISOString().split("T")[0]}`,
        };
      }
    }
  }

  if (listing.minDuration) {
    const minVal = parseInt(listing.minDuration, 10);
    if (!Number.isNaN(minVal) && durationMonths < minVal) {
      return {
        available: false,
        message: `Minimum booking duration for this space is ${minVal} month(s)`,
      };
    }
  }

  if (listing.maxDuration) {
    const maxVal = parseInt(listing.maxDuration, 10);
    if (!Number.isNaN(maxVal) && durationMonths > maxVal) {
      return {
        available: false,
        message: `Maximum booking duration for this space is ${maxVal} month(s)`,
      };
    }
  }

  const overlap = await prisma.booking.findFirst({
    where: {
      listingId: listing.id,
      bookingStatus: {
        in: ["pending", "confirmed", "active"],
      },
      startDate: {
        lt: end,
      },
      endDate: {
        gt: start,
      },
    },
  });

  if (overlap) {
    return {
      available: false,
      message: "Space is already booked for the selected dates",
    };
  }

  return {
    available: true,
    message: "Space is available for the selected dates",
  };
};

export async function previewBooking(req, res) {
  try {
    const { listingId, startDate, endDate, durationMonths: reqDuration } = req.body;

    if (!listingId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "Listing ID, start date, and end date are required",
      });
    }

    if (typeof listingId !== "string" || !listingId.trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
    }

    const listing = await prisma.listing.findUnique({
      where: { id: listingId.trim() },
    });

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: "Listing not found",
      });
    }

    let parsed;
    try {
      parsed = parseDuration(startDate, endDate, reqDuration);
    } catch (err) {
      return res.status(400).json({
        success: false,
        message: err.message,
      });
    }

    const { start, end, durationMonths } = parsed;

    const check = await checkAvailability(listing, start, end, durationMonths);
    if (!check.available) {
      return res.status(409).json({
        success: false,
        available: false,
        message: `Message from available check: ${check.message}`,
      });
    }

    const monthlyPrice = Number(listing.price);
    const securityDeposit = Number(listing.securityDeposit) || 0;

    if (Number.isNaN(monthlyPrice) || monthlyPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid listing pricing information",
      });
    }

    const rentTotal = monthlyPrice * durationMonths;
    const platformFee = rentTotal * 0.05;
    const totalAmount = rentTotal + securityDeposit + platformFee;

    return res.status(200).json({
      success: true,
      preview: {
        monthlyPrice,
        securityDeposit,
        platformFee,
        totalAmount,
        durationMonths,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      },
    });
  } catch (error) {
    console.error("Preview booking error:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}

export async function createBooking(req, res) {
  try {
    const { listingId, startDate, endDate, durationMonths: reqDuration } = req.body;
    const renterId = req.user.id.toString();

    if (!listingId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: "Listing ID, start date, and end date are required",
      });
    }

    if (typeof listingId !== "string" || !listingId.trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid listing ID",
      });
    }

    const listing = await prisma.listing.findUnique({
      where: { id: listingId.trim() },
    });

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: "Listing not found",
      });
    }

    const hostId = listing.ownerId.toString();

    if (hostId === renterId) {
      return res.status(400).json({
        success: false,
        message: "You cannot book your own listing",
      });
    }

    let parsed;
    try {
      parsed = parseDuration(startDate, endDate, reqDuration);
    } catch (err) {
      return res.status(400).json({
        success: false,
        message: err.message,
      });
    }

    const { start, end, durationMonths } = parsed;

    const check = await checkAvailability(listing, start, end, durationMonths);
    if (!check.available) {
      return res.status(409).json({
        success: false,
        available: false,
        message: check.message,
      });
    }

    const monthlyPrice = Number(listing.price);
    const securityDeposit = Number(listing.securityDeposit) || 0;

    if (Number.isNaN(monthlyPrice) || monthlyPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid listing pricing information",
      });
    }

    const rentTotal = monthlyPrice * durationMonths;
    const platformFee = rentTotal * 0.05;
    const totalAmount = rentTotal + securityDeposit + platformFee;

    const booking = await prisma.$transaction(async (tx) => {
      // Transaction-level advisory lock on listing to serialize concurrent bookings
      await tx.$queryRaw`
        WITH advisory_lock AS (
          SELECT pg_advisory_xact_lock(
            hashtextextended(${listingId}, 0)
          )
        )
        SELECT 1::int AS locked
        FROM advisory_lock;
      `;

      const overlap = await tx.booking.findFirst({
        where: {
          listingId: listing.id,
          bookingStatus: {
            in: ["pending", "confirmed", "active"],
          },
          startDate: {
            lt: end,
          },
          endDate: {
            gt: start,
          },
        },
      });

      if (overlap) {
        throw new Error("Space is already booked for the selected dates");
      }

      return tx.booking.create({
        data: {
          renterId,
          listingId: listing.id,
          hostId,
          startDate: start,
          endDate: end,
          monthlyPrice,
          securityDeposit,
          platformFee,
          totalAmount,
          durationMonths,
          bookingStatus: "confirmed",
          paymentStatus: "pending",
        },
        include: {
          listing: {
            include: { images: true },
          },
          renter: {
            select: { id: true, username: true, email: true },
          },
          host: {
            select: { id: true, username: true, email: true },
          },
        },
      });
    });

    return res.status(201).json({
      success: true,
      message: "Booking created successfully",
      booking: formatBooking(booking),
    });
  } catch (error) {
    if (error.message === "Space is already booked for the selected dates") {
      return res.status(409).json({
        success: false,
        message: error.message,
      });
    }

    console.error("Create booking error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export async function getMyBookings(req, res) {
  try {
    const renterId = req.user.id.toString();
    const { status } = req.query;

    const where = { renterId };

    if (status) {
      const lowerStatus = status.toLowerCase().trim();
      switch (lowerStatus) {
        case "upcoming":
          where.bookingStatus = "confirmed";
          break;
        case "active":
          where.bookingStatus = "active";
          break;
        case "completed":
          where.bookingStatus = "completed";
          break;
        case "cancelled":
          where.bookingStatus = "cancelled";
          break;
        case "expired":
          where.bookingStatus = "expired";
          break;
        default:
          return res.status(400).json({
            success: false,
            message: "Invalid booking status",
          });
      }
    }

    const bookings = await prisma.booking.findMany({
      where,
      include: {
        listing: {
          include: { images: true },
        },
        host: {
          select: { id: true, username: true, email: true },
        },
        renter: {
          select: { id: true, username: true, email: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      count: bookings.length,
      bookings: bookings.map(formatBooking),
    });
  } catch (error) {
    console.error("Get my bookings error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export async function getBookingById(req, res) {
  try {
    const { id } = req.params;
    const userId = req.user.id.toString();
    const bookingId = Number(id);

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        listing: {
          include: { images: true },
        },
        renter: {
          select: { id: true, username: true, email: true },
        },
        host: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (booking.renterId !== userId && booking.hostId !== userId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized to view this booking",
      });
    }

    return res.status(200).json({
      success: true,
      booking: formatBooking(booking),
    });
  } catch (error) {
    console.error("Get booking by ID error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export async function cancelBooking(req, res) {
  try {
    const { id } = req.params;
    const userId = req.user.id.toString();
    const bookingId = Number(id);

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (booking.renterId !== userId && booking.hostId !== userId) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized to cancel this booking",
      });
    }

    if (booking.bookingStatus === "cancelled") {
      return res.status(409).json({
        success: false,
        message: "Booking is already cancelled",
      });
    }

    if (booking.bookingStatus === "completed") {
      return res.status(409).json({
        success: false,
        message: "Completed bookings cannot be cancelled",
      });
    }

    if (booking.bookingStatus === "expired") {
      return res.status(409).json({
        success: false,
        message: "Expired bookings cannot be cancelled",
      });
    }

    const updatedBooking = await prisma.booking.update({
      where: { id: bookingId },
      data: { bookingStatus: "cancelled" },
      include: {
        listing: {
          include: { images: true },
        },
        renter: {
          select: { id: true, username: true, email: true },
        },
        host: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Booking cancelled successfully",
      booking: formatBooking(updatedBooking),
    });
  } catch (error) {
    console.error("Cancel booking error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export async function getHostBookings(req, res) {
  try {
    const hostId = req.user.id.toString();
    const { status } = req.query;

    const where = { hostId };

    if (status) {
      const lowerStatus = status.toLowerCase().trim();
      switch (lowerStatus) {
        case "upcoming":
          where.bookingStatus = "confirmed";
          break;
        case "active":
          where.bookingStatus = "active";
          break;
        case "completed":
          where.bookingStatus = "completed";
          break;
        case "cancelled":
          where.bookingStatus = "cancelled";
          break;
        case "expired":
          where.bookingStatus = "expired";
          break;
        default:
          return res.status(400).json({
            success: false,
            message: "Invalid booking status",
          });
      }
    }

    const bookings = await prisma.booking.findMany({
      where,
      include: {
        listing: {
          include: { images: true },
        },
        renter: {
          select: { id: true, username: true, email: true },
        },
        host: {
          select: { id: true, username: true, email: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      count: bookings.length,
      bookings: bookings.map(formatBooking),
    });
  } catch (error) {
    console.error("Get host bookings error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export async function completeBooking(req, res) {
  try {
    const { id } = req.params;
    const userId = req.user.id.toString();
    const bookingId = Number(id);

    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (booking.hostId !== userId) {
      return res.status(403).json({
        success: false,
        message: "Only the host can complete this booking",
      });
    }

    if (booking.bookingStatus !== "active") {
      return res.status(400).json({
        success: false,
        message: "Only active bookings can be completed",
      });
    }

    if (new Date(booking.endDate) > new Date()) {
      return res.status(400).json({
        success: false,
        message: "Rental period has not ended yet",
      });
    }

    const completedBooking = await prisma.booking.update({
      where: { id: bookingId },
      data: { bookingStatus: "completed" },
      include: {
        listing: {
          include: { images: true },
        },
        renter: {
          select: { id: true, username: true, email: true },
        },
        host: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Booking completed successfully",
      booking: formatBooking(completedBooking),
    });
  } catch (error) {
    console.error("Complete Booking Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
}

export async function getHostBookingById(req, res) {
  try {
    const { bookingId } = req.params;
    const userId = req.user.id.toString();
    const bId = Number(bookingId);

    if (!bookingId || !Number.isInteger(bId) || bId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bId },
      include: {
        listing: {
          include: { images: true },
        },
        renter: {
          select: { id: true, username: true, email: true },
        },
        host: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    if (booking.hostId !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access this booking",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Booking fetched successfully",
      booking: formatBooking(booking),
    });
  } catch (error) {
    console.error("getHostBookingById error:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}
