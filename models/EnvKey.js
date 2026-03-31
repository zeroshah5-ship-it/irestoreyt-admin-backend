const mongoose = require('mongoose');

const envKeySchema = new mongoose.Schema(
    {
        keys: {
            type: Map,
            of: String,
            required: true,
        }
    }
);

module.exports = mongoose.model('EnvKey', envKeySchema);