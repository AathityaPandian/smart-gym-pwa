# 🔍 Serial Monitor Quick Reference
## SmartGym BLE - Expected Output Guide

---

## ✅ Successful Startup (IMU Working)

```
=== SmartGym BLE ===
Exercise Logic:
  Chest Press (a) - RFID Required
  Leg Press (b)   - RFID Required
  Bicep Curl (c)  - Motion Only (5s timeout)

[IMU] Initializing...
[IMU] Attempt 1/3
✓ IMU initialized successfully
✓ RFID
✓ BLE
Service: 19b10000-e8f2-537e-4f6c-d104768a1214

⏳ Waiting for connection...
```

✅ **This is GOOD** - All systems operational

---

## ⚠️ Startup with IMU Failure (Degraded Mode)

```
=== SmartGym BLE ===
Exercise Logic:
  Chest Press (a) - RFID Required
  Leg Press (b)   - RFID Required
  Bicep Curl (c)  - Motion Only (5s timeout)

[IMU] Initializing...
[IMU] Attempt 1/3
[IMU] Initialization failed
[IMU] Retrying in 500ms...
[IMU] Attempt 2/3
[IMU] Initialization failed
[IMU] Retrying in 500ms...
[IMU] Attempt 3/3
[IMU] Initialization failed
✗ IMU UNAVAILABLE - Rep counting disabled
[IMU] RFID-based equipment will still work
[IMU] Bicep Curl (motion-based) will be disabled
✓ RFID
✓ BLE
Service: 19b10000-e8f2-537e-4f6c-d104768a1214

⏳ Waiting for connection...
```

⚠️ **RFID works, but NO rep counting**

---

## 📱 BLE Connection

```
[BLE] Connected
[BLE] Central address: A1:B2:C3:D4:E5:F6
[IMU] Status: Available
```

or (if IMU failed):

```
[BLE] Connected
[BLE] Central address: A1:B2:C3:D4:E5:F6
[IMU] Status: UNAVAILABLE - Reps disabled
```

---

## 💳 Chest Press RFID Session (Full)

### Scan RFID
```
[RFID] Tag: 59 AB F7 05
[RFID] Equipment 1 CONNECTED
[RFID] Name: Chest Press
[BLE] Equipment ID sent: 1 (Chest Press)
[STATE] Equipment=1, Reps=0
```

### Do Reps (if IMU working)
```
[REP] Motion detected: 2.45 (threshold: 1.80)
[REP] Count increment: a1
[BLE] Rep payload sent: "a1" (Equipment: 1, Reps: 1)

[REP] Motion detected: 2.67 (threshold: 1.80)
[REP] Count increment: a2
[BLE] Rep payload sent: "a2" (Equipment: 1, Reps: 2)

[REP] Motion detected: 2.34 (threshold: 1.80)
[REP] Count increment: a3
[BLE] Rep payload sent: "a3" (Equipment: 1, Reps: 3)
```

### Remove RFID
```
[RFID] Tag removed
[RFID] Equipment: 1, Reps: 3
[RFID] DISCONNECTED
[BLE] Equipment ID sent: 0 (DISCONNECT)
```

---

## 🚫 Auto-Drop (RFID Removed, No Reps)

### Scan RFID
```
[RFID] Tag: 59 AB F7 05
[RFID] Equipment 1 CONNECTED
[RFID] Name: Chest Press
[BLE] Equipment ID sent: 1 (Chest Press)
[STATE] Equipment=1, Reps=0
```

### Remove Immediately (No Reps)
```
[RFID] Tag removed
[RFID] Equipment: 1, Reps: 0
[STATE] AUTO-DROP: No reps detected    ← KEY MESSAGE
[RFID] DISCONNECTED
[BLE] Equipment ID sent: 0 (DISCONNECT)
```

---

## 💪 Bicep Curl (Motion-Only, No RFID)

### Motion Detected → Auto-Start
```
[REP] Motion detected: 3.12 (threshold: 1.80)
[STATE] Motion detected - Starting Bicep Curl
[BLE] Equipment ID sent: 5 (Bicep Curl)
[STATE] Equipment=5, Reps=0
```

### Reps Counted
```
[REP] Count increment: c1
[BLE] Rep payload sent: "c1" (Equipment: 5, Reps: 1)

[REP] Motion detected: 2.89 (threshold: 1.80)
[REP] Count increment: c2
[BLE] Rep payload sent: "c2" (Equipment: 5, Reps: 2)
```

### 5-Second Timeout
```
[STATE] Bicep Curl timeout - No motion for 5 seconds
[STATE] Final reps: 2
[STATE] AUTO-STOP: Bicep Curl session ended
[BLE] Equipment ID sent: 0 (DISCONNECT)
```

---

## 🔄 Reset Command from Web App

```
[CMD] RESET received
[STATE] Dropping equipment: 1
[BLE] Equipment ID sent: 0 (DISCONNECT)
[STATE] Reset complete
```

---

## 🔌 BLE Disconnection

```
[BLE] Disconnected
[STATE] Clearing equipment on disconnect: 1
[BLE] Re-advertising...
```

---

## 🚨 Error Messages to Watch For

### Cannot Send BLE (Not Subscribed)
```
[BLE] Cannot send equipment - not connected or not subscribed
```
**Meaning**: Web app hasn't subscribed to notifications yet  
**Action**: Wait for web app to finish connecting

### Cannot Send BLE (Disconnected)
```
[BLE] Cannot send rep - not connected or not subscribed
```
**Meaning**: Device disconnected during operation  
**Action**: Reconnect from web app

---

## 📊 Log Prefixes Explained

| Prefix | Category | Examples |
|--------|----------|----------|
| `[IMU]` | IMU Initialization | `[IMU] Attempt 1/3` |
| `[RFID]` | RFID Detection | `[RFID] Tag: 59 AB F7 05` |
| `[BLE]` | Bluetooth | `[BLE] Equipment ID sent: 1` |
| `[STATE]` | State Changes | `[STATE] AUTO-DROP: No reps` |
| `[REP]` | Rep Counting | `[REP] Motion detected: 2.45` |
| `[CMD]` | Web Commands | `[CMD] RESET received` |

---

## 🔍 Debugging Scenarios

### Scenario: IMU Failed, But RFID Works
```
✗ IMU UNAVAILABLE - Rep counting disabled
✓ RFID
✓ BLE
[BLE] Connected
[RFID] Tag: 59 AB F7 05
[RFID] Equipment 1 CONNECTED
[BLE] Equipment ID sent: 1 (Chest Press)
```
✅ Equipment detection works  
❌ No rep counting (no motion logs)

---

### Scenario: Motion Too Low (Below Threshold)
```
[REP] Motion detected: 1.23 (threshold: 1.80)
```
❌ Motion value (1.23) is below threshold (1.80)  
**Action**: Increase motion intensity or lower threshold in code

---

### Scenario: Equipment Switch
```
[RFID] Tag: 59 AB F7 05
[RFID] Equipment 1 CONNECTED
[STATE] Equipment=1, Reps=0

(User scans different RFID)

[RFID] Tag: 7B CB A5 05
[STATE] Switching: 1 → 3
[BLE] Equipment ID sent: 0 (DISCONNECT)
[RFID] Equipment 3 CONNECTED
[RFID] Name: Leg Press
[BLE] Equipment ID sent: 3 (Leg Press)
[STATE] Equipment=3, Reps=0
```

---

## ✅ Health Check (Copy & Test)

After uploading firmware, verify you see:

- [x] `=== SmartGym BLE ===` header
- [x] `[IMU] Initializing...` with attempt count
- [x] Either `✓ IMU initialized successfully` OR `✗ IMU UNAVAILABLE`
- [x] `✓ RFID`
- [x] `✓ BLE`
- [x] `Service: 19b10000-e8f2-537e-4f6c-d104768a1214`
- [x] `⏳ Waiting for connection...`

**If missing any**: Re-upload firmware

---

## 🎯 Quick Troubleshooting

| You See | Meaning | Action |
|---------|---------|--------|
| `✗ IMU failed` (old) | Old firmware | Re-upload new firmware |
| `✗ IMU UNAVAILABLE` | New firmware, IMU failed | Check wiring or accept degraded mode |
| No `[BLE]` logs after connect | Firmware not running | Check USB power, re-upload |
| Motion detected but no reps | ML model not detecting | Increase motion intensity |
| RFID not detected | Wrong UID or wiring | Check RFID connections |
| `Cannot send BLE` | Not subscribed | Normal during connection, should resolve |

---

**Baud Rate**: 115200  
**Arduino Board**: Nano 33 BLE Sense  
**File**: SmartGym_BLE_Minimal.ino
