# Activity Tracking Integration - Developer Reference

## 🎯 Quick Integration Points

### When To Use Activity Tracking

Add activity tracking in two scenarios:

#### 1. User Login/Authentication
```javascript
// After user is authenticated and token is saved
const { updateCustomerActivity } = require('../../admin/backend/controllers/customerAnalyticsControllers');

await updateCustomerActivity(customer._id, 'login');
```
**Updates**: `lastLogin` field with current timestamp

---

#### 2. Order Creation/Completion
```javascript
// After order is successfully created/completed
const { updateCustomerActivity } = require('../../admin/backend/controllers/customerAnalyticsControllers');

await updateCustomerActivity(customerId, 'order');
```
**Updates**: `lastOrder` field + increments `totalOrders` counter

---

## 📍 Integration Locations (Already Done ✅)

### Authentication Controller
**File**: `main/backend/controllers/authControllers.js`

| Method | Line | Status |
|--------|------|--------|
| `googleCallback()` | ~105 | ✅ Integrated |
| `verifyPhone()` | ~150 | ✅ Integrated |
| `verifyOTP()` | ~240 | ✅ Integrated |

### Order Controller
**File**: `main/backend/controllers/orderControllers.js`

| Method | Line | Status |
|--------|------|--------|
| `orderML()` | ~198 | ✅ Integrated |
| `orderOtherProduct()` | ~338 | ✅ Integrated |

---

## 🔍 Function Signature

```javascript
updateCustomerActivity(customerId, type)

Parameters:
  customerId (ObjectId) - Customer's MongoDB ID
  type (string) - 'login' | 'order'

Returns: Promise (void)

Errors: Logged to console, does NOT throw (safe to ignore)
```

---

## 📋 Where To Add Activity Tracking in NEW Features

### New Login Method Example
```javascript
exports.myNewAuthMethod = async (req, res) => {
    try {
        // ... authentication logic ...
        
        const customer = new Customer({ /* ... */ });
        customer.auth.token = jwtToken;
        await customer.save();
        
        // ✅ Add activity tracking here
        try {
            await updateCustomerActivity(customer._id, 'login');
        } catch (activityError) {
            console.error('Failed to update activity:', activityError);
        }
        
        res.status(200).json({ token: jwtToken });
    } catch (error) {
        res.status(500).json({ error: 'Auth failed' });
    }
}
```

### New Order Method Example
```javascript
exports.myNewOrderMethod = async (req, res) => {
    try {
        // ... order creation logic ...
        
        const newOrder = new Order({ /* ... */ });
        await newOrder.save();
        
        // ✅ Add activity tracking here
        try {
            await updateCustomerActivity(req.customer._id, 'order');
        } catch (activityError) {
            console.error('Failed to update activity:', activityError);
        }
        
        res.status(200).json({ orderId: newOrder._id });
    } catch (error) {
        res.status(500).json({ error: 'Order failed' });
    }
}
```

---

## ✅ Good Practices

✅ **DO:**
- Add in try-catch blocks (activity tracking should not break main flow)
- Call AFTER data is saved to database
- Use `console.error()` for debugging failures
- Handle errors gracefully (log and continue)
- Import from `admin/backend` when in `main/backend`

❌ **DON'T:**
- Throw errors from activity tracking (keep it non-blocking)
- Call before data is saved (timing issues)
- Use in middleware (should be in controllers only)
- Block user response waiting for activity update

---

## 🧪 Testing Activity Tracking

### Manual Test
```javascript
// Login as customer
GET /api/auth/login

// Check if lastLogin is updated
GET /api/admin/customers/search/advanced?search=customer@email.com

// Should show: "lastLogin": "2026-03-22T10:30:00Z"
```

### Order Test
```javascript
// Create order
POST /api/orders/ml

// Check if lastOrder + totalOrders updated
GET /api/admin/customers/search/advanced?search=customer@email.com

// Should show: 
// "lastOrder": "2026-03-22T10:30:00Z"
// "totalOrders": 5
```

### Dashboard Test
```javascript
// Get analytics
GET /api/admin/customers/analytics/dashboard

// Should show user counts:
// "active7": 320
// "active30": 580
// "inactive7": 120
```

---

## 🔄 Import Paths Reference

### From `main/backend` Controllers
```javascript
// To use updateCustomerActivity in main/backend
const { updateCustomerActivity } = require('../../admin/backend/controllers/customerAnalyticsControllers');
```

### From `admin/backend` Controllers
```javascript
// To use updateCustomerActivity in admin/backend (same folder)
const { updateCustomerActivity } = require('./customerAnalyticsControllers');
```

---

## 🐛 Troubleshooting

| Problem | Solution |
|---------|----------|
| "Module not found" error | Check import path matches your location |
| Activity not updating | Verify MongoDB connection is active |
| Console errors | Check logs for "Failed to update activity:" |
| Duplicate tracking | Make sure not called multiple times per action |
| Old users showing as New | They are! They'll get status after first login/order |

---

## 📊 Available Analytics After Tracking

Once activity is tracked, you can use:

```javascript
// Search with activity filters
GET /api/admin/customers/search/advanced?activity=active7

// Get dashboard stats
GET /api/admin/customers/analytics/dashboard

// Get inactive users
GET /api/admin/customers/analytics/inactive?days=7

// Get high-value customers
GET /api/admin/customers/analytics/high-value
```

---

## 🚀 Migration Checklist

- [x] Model fields added (lastLogin, lastOrder, totalOrders)
- [x] Indexes created for performance
- [x] Activity tracking integrated in auth (3 methods)
- [x] Activity tracking integrated in orders (2 methods)
- [x] Analytics controller created and exported
- [x] Analytics routes configured
- [x] Error handling added
- [x] Documentation created

**Status**: Production Ready ✅

---

*Last Updated: 2026-03-22*
