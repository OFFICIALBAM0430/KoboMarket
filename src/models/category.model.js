const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 60
    },
    slug: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true,
        maxlength: 80
    },
    description: {
        type: String,
        trim: true,
        maxlength: 250,
        default: ''
    }
}, { timestamps: true, versionKey: false });

categorySchema.index({ name: 1 });

module.exports = mongoose.model('Category', categorySchema);
