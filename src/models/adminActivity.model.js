const mongoose = require('mongoose');

const adminActivitySchema = new mongoose.Schema({
    actor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    action: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100,
        index: true
    },
    targetType: {
        type: String,
        required: true,
        trim: true,
        maxlength: 50
    },
    targetId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100,
        index: true
    },
    details: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    ipAddress: {
        type: String,
        default: null,
        maxlength: 64
    },
    userAgent: {
        type: String,
        default: null,
        maxlength: 500
    }
}, {
    timestamps: true,
    versionKey: false
});

adminActivitySchema.index({ createdAt: -1 });
adminActivitySchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

module.exports = mongoose.model('AdminActivity', adminActivitySchema);
