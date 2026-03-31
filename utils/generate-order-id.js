function generateOrderId(length = 13) {
    const chars = '0123456789';
    let orderId = '';
    for (let i = 0; i < length; i++) {
        orderId += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return orderId;
}

module.exports = generateOrderId