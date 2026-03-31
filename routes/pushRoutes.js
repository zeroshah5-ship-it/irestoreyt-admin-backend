const express = require('express');
const router = express.Router();
const webPush = require('../utils/push');
const Subscription = require('../models/Subscription');
const admin = require('firebase-admin');

// Initialize Firebase Admin (only once)
if (!admin.apps.length) {
    const serviceAccount = require('../firebase-service-account.json');
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
    });
}

router.post('/subscribe', async (req, res) => {
    try {
        const { endpoint } = req.body;

        if (!endpoint) {
            return res.status(400).json({ message: 'Missing endpoint' });
        }

        const existing = await Subscription.findOne({ endpoint });
        if (existing) {
            return res.status(200).json({ message: 'Already subscribed' });
        }

        const sub = new Subscription(req.body);
        await sub.save();

        res.status(201).json({ message: 'Subscribed successfully' });
    }
    catch (err) {
        if (err.code === 11000) {
            return res.status(200).json({ message: 'Duplicate subscription' });
        }
        res.status(500).json({ message: 'Subscription failed', error: err.message });
    }
})

router.post('/send', async (req, res) => {
    const { title, body, icon, url } = req.body ?? {};

    const payload = JSON.stringify({
        title: title ?? 'Notification title',
        body: body ?? 'Notification body',
        icon: icon ?? `${process.env.USER_CLIENT_URL}/logo/logo.png`,
        url: url ?? process.env.USER_CLIENT_URL
    });

    try {
        // Web Push (website users)
        const subscriptions = await Subscription.find({});
        await Promise.allSettled(
            subscriptions.map(sub => webPush.sendNotification(sub, payload))
        );

        // FCM Push (Android app users)
        const fcmMessage = {
            topic: 'all',
            notification: {
                title: title ?? 'Notification title',
                body: body ?? 'Notification body',
            },
            data: {
                title: title ?? 'Notification title',
                body: body ?? 'Notification body',
                click_url: url ?? process.env.USER_CLIENT_URL
            },
            android: {
                priority: 'high',
                notification: {
                    sound: 'default',
                    clickAction: 'FLUTTER_NOTIFICATION_CLICK'
                }
            }
        };
        await admin.messaging().send(fcmMessage);

        res.status(200).json({ message: 'Notifications sent' });
    }
    catch (err) {
        console.log('Notification Error: ', err);
        res.status(500).json({ message: 'Error sending notifications', error: err.message });
    }
})

module.exports = router