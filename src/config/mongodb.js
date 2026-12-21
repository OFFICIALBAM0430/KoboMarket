const mongoose = require("mongoose");

const connectMongoDB = async () => {
    const mongoUri = process.env.MONGODB_URL;

    if (!mongoUri || !mongoUri.trim()) {
        throw new Error("MONGODB_URL is missing or empty");
    }

    try {
        await mongoose.connect(mongoUri, {
            writeConcern: { w: 1 },
            autoIndex: true,
            serverSelectionTimeoutMS: 10000
        });
        console.log("MongoDB connected successfully");
    } catch (error) {
        // Log diagnostic information only. Never log the connection URI or credentials.
        console.error("MongoDB connection failed:", {
            name: error.name,
            message: error.message,
            code: error.code
        });
        throw error;
    }
};

module.exports = connectMongoDB;
