# iRestoreYT Backend Features Documentation

## Overview
This document outlines three major new features added to the backend:
1. **Preorder System** - Allow customers to pre-order future game releases
2. **Dynamic Game Management** - Easily add/manage games without code changes
3. **Manual Order Processing** - Admin-controlled order completion with full audit trail

---

## 1. Dynamic Game Management

### Purpose
Manage game configurations dynamically without modifying core code. Support different order modes (AUTO, MANUAL, HYBRID) and track preorder eligibility.

### Models
**GameConfig** (`models/GameConfig.js`)
- `code` (unique): Internal identifier for the game
- `name`: Display name
- `publisher`: Game publisher
- `isActive`: Enable/disable game
- `orderMode`: AUTO | MANUAL | HYBRID
- `supportsPreorder`: Allow preorders for this game
- `releaseAt`: Game release date (for preorder games)
- `meta`: Logo, description, category, tags
- `notes`: Admin notes

### API Endpoints

#### Admin Only (Requires `verifyAdmin` middleware)
```
POST   /api/gameconfig
  Create new game config
  Body: { code, name, publisher, orderMode?, supportsPreorder?, releaseAt?, meta, notes }

GET    /api/gameconfig/admin/all
  Get all game configs (with filter)
  Query: ?isActive=true|false

PUT    /api/gameconfig/:configId
  Update game config
  Body: { name?, publisher?, orderMode?, supportsPreorder?, releaseAt?, meta?, notes? }

PATCH  /api/gameconfig/:configId/toggle
  Toggle game active/inactive status

DELETE /api/gameconfig/:configId
  Delete game config (permanent)
```

#### Public (No Auth Required)
```
GET    /api/gameconfig/active
  Get all active game configs

GET    /api/gameconfig/code/:code
  Get single game config by code
```

### Example Usage
```bash
# Create new game config for BGMI
curl -X POST http://localhost:5000/api/gameconfig \
  -H "Authorization: Bearer <admin_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "code": "bgmi",
    "name": "BATTLEGROUNDS MOBILE INDIA",
    "publisher": "Krafton",
    "orderMode": "MANUAL",
    "supportsPreorder": false,
    "meta": {
      "logo": "https://...",
      "category": "Battle Royale"
    }
  }'
```

---

## 2. Manual Order Processing System

### Purpose
Allow admins to manually complete or reject orders (e.g., for games like BGMI where delivery is manual). Full audit trail tracking all actions.

### Models
**Order** (Extended fields)
- `flowType`: INSTANT | PREORDER | MANUAL (default: INSTANT)
- `manual.isManual`: Boolean flag
- `manual.actionStatus`: Status of manual action
- `manual.updatedByAdmin`: Admin who last updated
- `manual.updatedAt`: Timestamp of last action
- `manual.actionReason`: Reason for the action

**ManualOrderActionLog** (`models/ManualOrderActionLog.js`) - Immutable audit trail
- `orderId`: Reference to order
- `adminId`: Admin who performed action
- `action`: COMPLETE | REJECT | REPROCESS
- `fromStatus` / `toStatus`: State transition
- `reason`: Admin's reason
- `source`: ADMIN_PANEL | API
- `ip`: Client IP address
- `userAgent`: Browser/client info

### API Endpoints (All Admin Only)

```
GET    /api/manual-order
  Get all pending manual orders
  Query: ?limit=20&page=1&status=PENDING|PROCESSING|FAILED

GET    /api/manual-order/:orderId
  Get single manual order with full audit trail

POST   /api/manual-order/:orderId/complete
  Mark order as COMPLETED
  Body: { reason: "string (required)" }
  Allowed Transitions: PENDING|PROCESSING → COMPLETED

POST   /api/manual-order/:orderId/reject
  Mark order as FAILED
  Body: { reason: "string (required)" }
  Allowed Transitions: PENDING|PROCESSING → FAILED

POST   /api/manual-order/:orderId/reprocess
  Reprocess failed order
  Body: { reason: "string (required)" }
  Allowed Transitions: FAILED → PROCESSING

GET    /api/manual-order/:orderId/audit
  Get complete audit trail for order
```

### Security Features
✅ **Atomic Updates**: Uses MongoDB `findOneAndUpdate` with status checks to prevent race conditions
✅ **Backend-Only Control**: All status changes validated server-side, frontend cannot manipulate
✅ **Immutable Logs**: Separate `ManualOrderActionLog` collection records every action
✅ **Admin Authentication**: All endpoints require valid admin token
✅ **IP Tracking**: Records client IP and user-agent for each action

### Example Usage
```bash
# Complete a manual order
curl -X POST http://localhost:5000/api/manual-order/ORDER_ID/complete \
  -H "Authorization: Bearer <admin_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "reason": "Diamonds delivered successfully via in-game account"
  }'

# Get pending manual orders
curl -X GET "http://localhost:5000/api/manual-order?status=PENDING&limit=20" \
  -H "Authorization: Bearer <admin_token>"
```

---

## 3. Preorder System

### Purpose
Allow customers to pre-order games/items that will be available in the future. Automatic processing when release date arrives.

### Models
**Order** (Extended fields)
- `flowType`: PREORDER (for preorder orders)
- `game`: { code, name }
- `preorder.isPreorder`: Boolean flag
- `preorder.releaseAt`: When the item becomes available
- `preorder.autoProcessEligible`: Whether to auto-process
- `preorder.autoProcessAttempts`: Count of auto-process attempts
- `preorder.lastAutoProcessAt`: Timestamp of last attempt
- `auditTrail`: Tracks all state transitions and auto-processing

### API Endpoints

#### Customer (Requires `verifyCustomer`)
```
POST   /api/preorder
  Create new preorder
  Body: {
    gameCode: "bgmi",
    product: "product_id",
    name: "pack_name",
    combo: [1234, 5678],
    price: 99.99,
    userid: "player_id",
    zoneid: "server_id"
  }
  Returns: { orderId, gameReleaseDate, status }

GET    /api/preorder/:orderId
  Get preorder status and details
  Returns: { status, gameName, releaseDate, daysUntilRelease, ... }

GET    /api/preorder
  Get all preorders for logged-in customer
  Query: ?status=PENDING|PROCESSING|COMPLETED|FAILED
```

#### Admin (Requires `verifyAdmin`)
```
POST   /api/preorder/admin/auto-process
  Trigger auto-processing for eligible preorders
  Call this via cron job every hour or use manually
  Returns: { processed: 5, failed: 0, total: 5 }

GET    /api/preorder/admin/analytics
  Get preorder statistics
  Query: ?gameCode=bgmi&status=PENDING
  Returns: { totalPreorders, totalValue, breakdown by status }
```

### Auto-Processing Flow
1. **Release Date Arrives**: System detects `preorder.releaseAt <= now`
2. **Atomic Lock**: Order transitioned from `PENDING → PROCESSING` atomically
3. **Fulfillment**: Call actual order fulfillment logic (integrate with existing verify endpoints)
4. **Completion**: Mark as `COMPLETED` and set `topup.delivered = COMPLETED`
5. **Audit Trail**: Every step logged with actor type, action, and timestamps

### Example Usage
```bash
# Create preorder
curl -X POST http://localhost:5000/api/preorder \
  -H "Authorization: Bearer <customer_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "gameCode": "bgmi",
    "product": "bgmi",
    "name": "Royal Pass",
    "combo": ["ROYAL_PASS"],
    "price": 499,
    "userid": "123456789",
    "zoneid": "1"
  }'

# Check preorder status
curl -X GET http://localhost:5000/api/preorder/ORDER_ID \
  -H "Authorization: Bearer <customer_token>"

# Trigger auto-processing (run via cron)
curl -X POST http://localhost:5000/api/preorder/admin/auto-process \
  -H "Authorization: Bearer <admin_token>"
```

---

## Data Flow Diagram

### Manual Order Flow
```
Customer/System → Order Created (flowType=MANUAL, status=PENDING)
                    ↓
              Admin Reviews
                    ↓
         Complete ←→ Reject ←→ Reprocess (from FAILED)
                    ↓
           COMPLETED / FAILED
                    ↓
         Immutable Log Written
```

### Preorder Flow
```
Customer → Preorder Created (status=PENDING, flowType=PREORDER)
              ↓
     Game Release Date Arrives
              ↓
   Auto-Process Triggered (if eligible)
              ↓
   Status: PENDING → PROCESSING → COMPLETED
              ↓
   Audit Trail + System Logs
```

---

## Database Indexes

For optimal performance, ensure these indexes exist:

```javascript
// GameConfig
db.gameconfigs.createIndex({ code: 1 }, { unique: true })
db.gameconfigs.createIndex({ isActive: 1 })

// ManualOrderActionLog
db.manualorderactionlogs.createIndex({ orderId: 1, createdAt: -1 })
db.manualorderactionlogs.createIndex({ adminId: 1 })

// Order (new indexes for preorder/manual)
db.orders.createIndex({ flowType: 1 })
db.orders.createIndex({ "preorder.releaseAt": 1 })
db.orders.createIndex({ "manual.isManual": 1 })
```

---

## Logging

All critical operations log to the structured logger with these types:
- `GAME_CONFIG_CREATED` / `UPDATED` / `DELETED`
- `MANUAL_ORDER_COMPLETED` / `REJECTED` / `REPROCESSED`
- `PREORDER_CREATED` / `AUTO_PROCESSED`
- Various error types for debugging

Example log entry:
```json
{
  "type": "MANUAL_ORDER_COMPLETED",
  "adminId": "507f1f77bcf86cd799439011",
  "orderId": "507f191e810c19729de860ea",
  "previousStatus": "PROCESSING",
  "reason": "Delivery verified"
}
```

---

## Integration with Existing Systems

### Existing Order Flow (INSTANT)
No changes needed. Orders without `flowType` default to `INSTANT` behavior.

### Verification Endpoints
Existing verify endpoints remain unchanged. Preorder/Manual orders use separate flows.

### Wallet & Customer Systems
Full compatibility. Manual/Preorder orders can trigger wallet updates same as instant orders.

---

## Testing Checklist

### Game Config
- [ ] Create game config with AUTO mode
- [ ] Create game config with MANUAL mode
- [ ] Toggle game active/inactive
- [ ] Update preorder eligibility and release date
- [ ] Delete game config
- [ ] Fetch active configs via public API

### Manual Order
- [ ] Create manual order (via test data or existing order modification)
- [ ] Complete pending manual order
- [ ] Reject processing manual order
- [ ] Reprocess failed manual order
- [ ] View audit trail with all details
- [ ] Verify immutable logs written correctly
- [ ] Confirm frontend cannot override status

### Preorder
- [ ] Create preorder for future game
- [ ] Fail creation if game released already
- [ ] Check preorder status as customer
- [ ] List all customer preorders
- [ ] Trigger auto-process and verify completion
- [ ] Verify audit trail tracking
- [ ] Test with both AUTO and MANUAL order modes

---

## Deployment Notes

1. **Database Migration**: Add new models and ensure indexes are created
2. **Environment**: No new env variables required
3. **Cache**: GameConfig queries can be cached if many configs
4. **Cron Job**: Set up recurring job to call `/api/preorder/admin/auto-process` hourly
5. **Monitoring**: Alert on failed manual orders and preorder auto-processing failures

---

## Future Enhancements

1. **Bulk Manual Processing**: Process multiple orders at once
2. **Preorder Notifications**: Email/SMS when game is released
3. **Preorder Cancellation**: Allow customers to cancel before processing
4. **Admin Dashboard**: Visual interface for manual order management
5. **Webhooks**: Notify external systems of status changes
6. **Rate Limiting**: Prevent API abuse for auto-process endpoint

---

*Last Updated: 2026-03-22*
*Maintained by: Development Team*
