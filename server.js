require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const http = require('http');
const CacheManager = require('./utils/cache');
const { Server } = require('socket.io');
const setupSocketIO = require('./socket');
const apiLogger = require('./middlewares/api-logger');
const verifyAdmin = require('./middlewares/verify-admin');
const { autoProcessPreorders } = require('./controllers/preorderControllers');

const app = express();
const server = http.createServer(app);

app.set('trust proxy', 1);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const allowedOrigins = [
    process.env.USER_CLIENT_URL,
    process.env.ADMIN_CLIENT_URL
];

const allowedHostPortPairs = allowedOrigins.map(url => {
    const { hostname, port } = new URL(url);
    return `${hostname.replace(/^www\./, '')}:${port}`;
});

app.use(cors({
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);

        try {
            const { hostname, port } = new URL(origin);
            const normalizedHostPort = `${hostname.replace(/^www\./, '')}:${port}`;

            if (allowedHostPortPairs.includes(normalizedHostPort)) {
                return callback(null, true);
            }
        } catch (err) {
            return callback(new Error('Invalid origin'));
        }

        callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    optionsSuccessStatus: 200
}));

app.use(apiLogger);

const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        credentials: true
    }
});
setupSocketIO(io);

mongoose.connect(process.env.MONGODB_URI)
    .then(async () => {
        const cacheManager = CacheManager.getInstance();
        await cacheManager.refreshCache();

        app.get('/', async (req, res) => res.status(200).json({ status: 'Main server running' }));
        app.post('/', require('./telegram'));
        app.get('/api/refresh', verifyAdmin, async (req, res) => {
            await cacheManager.refreshCache();
            res.status(200).json({ status: 'Server refreshed!' });
        });
        app.use('/api/auth', require('./routes/authRoutes'));
        app.use('/api/customer', require('./routes/customerRoutes'));
        app.use('/api/product', require('./routes/productRoutes'));
        app.use('/api/wallet', require('./routes/walletRoutes'));
        app.use('/api/order', require('./routes/orderRoutes'));
        app.use('/api/verify', require('./routes/verifyRoutes'));
        app.use('/api/redeem', require('./routes/redeemRoutes'));
        app.use('/api/gameconfig', require('./routes/gameConfigRoutes'));
        app.use('/api/manual-order', require('./routes/manualOrderRoutes'));
        app.use('/api/preorder', require('./routes/preorderRoutes'));
        app.use('/api/feature-toggles', require('./routes/featureToggleRoutes'));
        app.post('/api/support', require('./controllers/supportControllers'));
        app.use('/api/other', require('./routes/otherRoutes'));
        app.use('/api/chat', require('./routes/chatRoutes'));
        app.use('/api/ai-chat', require('./routes/aiChatRoutes'));
        app.use('/api/complaint', require('./routes/complaintRoutes'));
        app.use('/api/push', require('./routes/pushRoutes'));
        app.use('/api/reseller', require('./routes/resellerRoutes'));
        app.use('/smilecoin/api', require('./routes/smileRoutes'));

        const PORT = process.env.PORT || 5000;
        server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));

        // Auto-process paid preorders every 60 seconds
        setInterval(() => {
            autoProcessPreorders(
                {},
                {
                    status: () => ({ json: () => {} }),
                    json: () => {}
                }
            ).catch(() => {});
        }, 60 * 1000);
    })
    .catch(err => console.log(`MongoDB connection error: ${err}`));
