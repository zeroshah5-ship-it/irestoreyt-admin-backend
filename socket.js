const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Customer = require('./models/Customer');
const Message = require('./models/Message');
const getMLAccount = require('./utils/get-ml-account');

const ADMIN_EMAILS = require('./admin');
const JWT_USER_SECRET = process.env.JWT_USER_SECRET;
const JWT_ADMIN_SECRET = process.env.JWT_ADMIN_SECRET;

const connectedCustomers = new Map();
let adminSocketId = null;
let selectedUserIdInAdmin = null;

function setupSocketIO(io) {
    io.on('connection', (socket) => {
        socket.on('register', async ({ token, isAdmin }) => {
            try {
                let decoded, customer;

                if (isAdmin) {
                    decoded = jwt.verify(token, JWT_ADMIN_SECRET);
                    customer = await Customer.findOne({ _id: decoded.id, 'auth.admin_token': token });
                    if (ADMIN_EMAILS.includes(customer?.auth.email)) {
                        adminSocketId = socket.id;
                    }
                } else {
                    decoded = jwt.verify(token, JWT_USER_SECRET);
                    customer = await Customer.findOne({ _id: decoded.id, 'auth.token': token });
                    if (customer && !customer.isBanned) {
                        connectedCustomers.set(socket.id, customer._id.toString());
                    }
                }
            } catch (err) { }
        });

        socket.on('send_message', async ({ token, message }) => {
            try {
                const decoded = jwt.verify(token, process.env.JWT_USER_SECRET);
                const customer = await Customer.findOne({ _id: decoded.id, 'auth.token': token });
                if (!customer) return;

                const msg = await Message.create({
                    sender: new mongoose.Types.ObjectId(customer._id),
                    recipient: 'admin',
                    message,
                    read: selectedUserIdInAdmin === customer._id.toString()
                });

                if (adminSocketId) {
                    io.to(adminSocketId).emit('receive_message', {
                        senderId: customer._id,
                        message: msg.message,
                        createdAt: msg.createdAt
                    });

                    if (selectedUserIdInAdmin !== customer._id.toString()) {
                        const unreadCount = await Message.countDocuments({
                            sender: customer._id,
                            recipient: 'admin',
                            read: false
                        });

                        io.to(adminSocketId).emit('new_customer_message', {
                            customer: {
                                _id: customer._id.toString(),
                                name: customer.name,
                                avatar: customer.avatar,
                                unreadCount
                            }
                        });
                    }
                }
            } catch (err) { }
        });

        socket.on('send_message_to_user', async ({ token, recipientId, message }) => {
            try {
                const decoded = jwt.verify(token, process.env.JWT_ADMIN_SECRET);
                const customer = await Customer.findOne({ _id: decoded.id, 'auth.admin_token': token });
                if (!customer || !ADMIN_EMAILS.includes(customer.auth.email)) return;

                const msg = await Message.create({
                    sender: 'admin',
                    recipient: new mongoose.Types.ObjectId(recipientId),
                    message
                });

                for (let [sockId, userId] of connectedCustomers.entries()) {
                    if (userId === recipientId) {
                        io.to(sockId).emit('receive_message', {
                            senderId: 'admin',
                            message: msg.message,
                            createdAt: msg.createdAt
                        });
                    }
                }
            } catch (err) { }
        });

        socket.on('admin_open_chat_with', (userId) => {
            if (socket.id === adminSocketId) {
                selectedUserIdInAdmin = userId;
                Message.updateMany({
                    sender: new mongoose.Types.ObjectId(userId),
                    recipient: 'admin',
                    read: false
                }, { $set: { read: true } }).exec();
            }
        });

        socket.on('get_ml_account', async (data) => {
            const { userID, serverID } = data;
            const result = await getMLAccount(userID, serverID);
            if (!result) {
                socket.emit('ml_account_error', { error: `❌ <span class='font-semibold'>Error:</span> Wrong User ID or Server ID` });
            }
            else {
                socket.emit('ml_account_data', { account: result });
            }
        });

        socket.on('disconnect', () => {
            connectedCustomers.delete(socket.id);
            if (socket.id === adminSocketId) {
                adminSocketId = null;
                selectedUserIdInAdmin = null;
            }
        });
    });
}

module.exports = setupSocketIO;