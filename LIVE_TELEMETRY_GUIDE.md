# SmartGym - Live BLE Telemetry Guide

**Website:** https://jobless-brake.surge.sh  
**Status:** ✅ Deployed with live telemetry  
**Date:** December 22, 2025

---

## 🎯 What's New

### 1. Live BLE Telemetry Panel

A floating panel in the bottom-right corner displays **real-time BLE events** as they happen:

- **[BLE]** - Connection/disconnection events (blue)
- **[RFID]** - Equipment detection/removal (purple)  
- **[REP]** - Rep counting and ML inference (green)
- **[STATE]** - State transitions (yellow)
- **[CMD]** - Commands from web to Arduino (orange)

### 2. Complete Event Tracking

**Every BLE operation is now visible:**
- Connection requested
- Device selected
- GATT server connected
- Service discovered
- Characteristics ready
- Notifications subscribed
- Equipment connect/disconnect
- Rep detection with count
- Reset commands
- Auto-drop events

### 3. Synchronized with Arduino Serial Monitor

The web telemetry mirrors what you see in Arduino Serial Monitor, giving you complete visibility into the BLE data flow.

---

## 📺 Using the Telemetry Panel

### Panel Controls

```
┌─────────────────────────────────┐
│ 🟢 BLE TELEMETRY (15)           │  ← Live indicator + event count
│                         🗑️  ▼   │  ← Clear events | Collapse/Expand
├─────────────────────────────────┤
│ [BLE] 14:32:45.123             │
│ Connection requested            │
│                                 │
│ [BLE] 14:32:46.789             │
│ Device selected: SmartGym       │
│                                 │
│ [RFID] 14:32:50.456            │
│ Equipment CONNECTED: ID 1       │
│                                 │
│ [REP] 14:33:05.789             │
│ Rep detected: a1                │
└─────────────────────────────────┘
```

### Features:

- **Auto-scroll:** Newest events appear at bottom
- **Color-coded:** Different event types have distinct colors
- **Timestamps:** Millisecond precision for timing analysis
- **Clear button:** Reset event log
- **Collapse/Expand:** Hide panel when not needed
- **Max 50 events:** Keeps memory usage low

---

## 🔍 Telemetry Event Types

### [BLE] - Bluetooth Events (Blue)

```
[BLE] Connection requested
[BLE] Device selected: SmartGym
[BLE] GATT server connected
[BLE] Service discovered
[BLE] Characteristics ready
[BLE] Equipment notifications active
[BLE] Rep notifications active
[BLE] ✅ CONNECTED - System ready
[BLE] ❌ DISCONNECTED
[BLE] Manual disconnect requested
```

### [RFID] - Equipment Detection (Purple)

```
[RFID] Equipment CONNECTED: ID 1
[RFID] Equipment DISCONNECTED
```

### [REP] - Rep Counting (Green)

```
[REP] Rep detected: a1
[REP] Rep detected: a2
[REP] Rep detected: b5
```

### [STATE] - State Changes (Yellow)

```
[STATE] Equipment=1, Reps=0
[STATE] Equipment=a, Reps=1
[STATE] ⚠️ Auto-drop: No reps detected
[STATE] ⚠️ Auto-drop on disconnect (no reps)
```

### [CMD] - Commands (Orange)

```
[CMD] RESET command sent
[CMD] ✓ RESET confirmed
```

---

## 🧪 Testing Scenarios

### Scenario 1: Full Workout Flow

**Actions:**
1. Open website → Click "Connect BLE Device"
2. Select SmartGym device
3. Scan RFID tag on equipment
4. Perform reps
5. Click "Reset Reps"
6. Remove RFID tag

**Expected Telemetry:**
```
[BLE] Connection requested
[BLE] Device selected: SmartGym
[BLE] GATT server connected
[BLE] Service discovered
[BLE] Characteristics ready
[BLE] Equipment notifications active
[BLE] Rep notifications active
[BLE] ✅ CONNECTED - System ready

[RFID] Equipment CONNECTED: ID 1
[STATE] Equipment=1, Reps=0

[REP] Rep detected: a1
[STATE] Equipment=a, Reps=1

[REP] Rep detected: a2
[STATE] Equipment=a, Reps=2

[CMD] RESET command sent
[CMD] ✓ RESET confirmed
[STATE] Equipment=0, Reps=0

[RFID] Equipment DISCONNECTED
```

### Scenario 2: Single Equipment Rule Test

**Actions:**
1. Connect BLE
2. Scan RFID tag A (Chest Press)
3. Without removing A, scan RFID tag B (Leg Press)

**Expected Telemetry:**
```
[RFID] Equipment CONNECTED: ID 1
[STATE] Equipment=1, Reps=0

[RFID] Equipment DISCONNECTED        ← Auto-disconnect A
[RFID] Equipment CONNECTED: ID 3     ← Connect B
[STATE] Equipment=3, Reps=0
```

**Arduino Serial should show:**
```
[RFID] ══════════════════════════════════════
[STATE] ⚠️  SINGLE EQUIPMENT RULE: Disconnecting previous equipment 1
[STATE] Previous equipment had 0 reps
[BLE] ✓ Equipment notification SENT: 0
[RFID] TAG DETECTED - NEW EQUIPMENT
[RFID] Equipment: Leg Press
[RFID] ID: 3
[STATE] Equipment=3, Reps=0
[BLE] ✓ Equipment notification SENT: 3
```

### Scenario 3: Auto-Drop (No Reps)

**Actions:**
1. Scan RFID tag
2. Immediately remove tag (no reps)
3. Wait 2 seconds

**Expected Telemetry:**
```
[RFID] Equipment CONNECTED: ID 1
[STATE] Equipment=1, Reps=0

[RFID] Equipment DISCONNECTED
[STATE] ⚠️ Auto-drop: No reps detected
```

**Arduino Serial should show:**
```
[STATE] Final rep count: 0
[STATE] ⚠️  AUTO-DROP: No reps detected
[RFID] Sending DISCONNECT notification...
[BLE] ✓ Equipment notification SENT: 0
```

---

## 🐛 Debugging with Telemetry

### Problem: Equipment Not Connecting

**Check Telemetry For:**
```
❌ Missing: [BLE] ✅ CONNECTED - System ready
❌ Missing: [BLE] Equipment notifications active
```

**Solution:** Connection failed. Check Arduino Serial for UUID mismatch.

---

### Problem: Reps Not Counting

**Check Telemetry For:**
```
✅ Present: [RFID] Equipment CONNECTED: ID 1
❌ Missing: [REP] Rep detected: a1
```

**Check Arduino Serial For:**
```
[REP] Motion detected - Running ML inference...
[REP] No exercise detected above threshold  ← Confidence too low
```

**Solutions:**
- Perform more deliberate motion
- Check IMU connection
- Verify ML model threshold (0.6)

---

### Problem: Reset Not Working

**Check Telemetry For:**
```
✅ Present: [CMD] RESET command sent
❌ Missing: [CMD] ✓ RESET confirmed
```

**Check Arduino Serial For:**
```
[CMD] Received: RESET
[CMD] RESET - Clearing ALL state...
[CMD] ✓ RESET COMPLETE  ← Should be here
```

**Solution:** If Arduino doesn't show RESET received, check BLE write characteristic permission.

---

## 📊 Telemetry vs Serial Monitor

### Web Telemetry Shows:
- High-level BLE events
- User-facing actions
- Connection state
- Data received by web app

### Arduino Serial Shows:
- Low-level BLE stack operations
- Hardware sensor readings
- ML inference details
- Timing and throttling

### Together They Provide:
- **End-to-end visibility**
- **Timing correlation**
- **State synchronization verification**
- **Complete debugging picture**

---

## 🎨 Telemetry Panel Customization

### Change Max Events

Edit `Dashboard.tsx`:
```tsx
<BLETelemetry maxEvents={100} />  // Show last 100 events
```

### Hide Panel by Default

Edit `BLETelemetry.tsx`:
```tsx
const [isExpanded, setIsExpanded] = useState(false);  // Start collapsed
```

### Change Position

Edit `BLETelemetry.tsx`:
```tsx
// Current: bottom-right
className="fixed bottom-4 right-4 ..."

// Alternative positions:
// Top-right: "fixed top-4 right-4 ..."
// Bottom-left: "fixed bottom-4 left-4 ..."
// Top-left: "fixed top-4 left-4 ..."
```

---

## 🚀 Quick Start

### 1. Upload Arduino Firmware
```
Arduino IDE → Open SmartGym_RFID_RepCounter_Dual.ino
Upload to Arduino Nano 33 BLE
Serial Monitor (115200 baud)
```

### 2. Open Website
```
https://jobless-brake.surge.sh
```

### 3. Connect BLE
```
Click "Connect BLE Device"
Select "SmartGym"
Watch telemetry panel populate with events
```

### 4. Test Workflow
```
Scan RFID → See [RFID] Equipment CONNECTED
Perform reps → See [REP] Rep detected: a1, a2, a3
Click Reset → See [CMD] RESET command sent
Remove RFID → See [RFID] Equipment DISCONNECTED
```

---

## 📝 Event Log Example

Complete workout session telemetry:

```
14:30:12.123 [BLE] Connection requested
14:30:13.456 [BLE] Device selected: SmartGym
14:30:14.789 [BLE] GATT server connected
14:30:15.012 [BLE] Service discovered
14:30:15.234 [BLE] Characteristics ready
14:30:15.456 [BLE] Equipment notifications active
14:30:15.678 [BLE] Rep notifications active
14:30:15.890 [BLE] ✅ CONNECTED - System ready

14:30:20.123 [RFID] Equipment CONNECTED: ID 1
14:30:20.124 [STATE] Equipment=1, Reps=0

14:30:35.456 [REP] Rep detected: a1
14:30:35.457 [STATE] Equipment=a, Reps=1

14:30:40.789 [REP] Rep detected: a2
14:30:40.790 [STATE] Equipment=a, Reps=2

14:30:45.012 [REP] Rep detected: a3
14:30:45.013 [STATE] Equipment=a, Reps=3

14:30:50.234 [CMD] RESET command sent
14:30:50.456 [CMD] ✓ RESET confirmed
14:30:50.457 [RFID] Equipment DISCONNECTED
14:30:50.458 [STATE] Equipment=0, Reps=0

14:35:10.678 [BLE] ❌ DISCONNECTED
```

---

## 🎯 Benefits

### For Users:
- **Transparency:** See exactly what's happening with BLE
- **Confidence:** Verify data is flowing correctly
- **Debugging:** Identify issues instantly

### For Developers:
- **Real-time monitoring:** No need to open browser console
- **End-to-end visibility:** Web + Arduino logs in sync
- **Quick diagnosis:** Color-coded events highlight issues
- **Performance analysis:** Millisecond timestamps for timing

### For Testing:
- **Automated verification:** Check expected events appear
- **State tracking:** Verify state machine transitions
- **Command confirmation:** Ensure commands reach Arduino
- **Data flow validation:** Rep counts match between systems

---

## 🔗 Related Files

- **Telemetry Component:** [BLETelemetry.tsx](../src/components/BLETelemetry.tsx)
- **BLE Service:** [CleanBluetoothService.tsx](../src/components/CleanBluetoothService.tsx)
- **Dashboard:** [Dashboard.tsx](../src/pages/Dashboard.tsx)
- **Arduino Firmware:** [SmartGym_RFID_RepCounter_Dual.ino](SmartGym_RFID_RepCounter_Dual.ino)
- **Application Fixes:** [FIXES_APPLIED.md](FIXES_APPLIED.md)

---

**Status:** ✅ Live and ready to use  
**Website:** https://jobless-brake.surge.sh  
**Next Step:** Upload firmware and watch the telemetry in action! 🚀
