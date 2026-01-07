# 🏗️ SmartGym BLE Architecture - Error-Prevention Design

## 🎯 Core Design Principles

### 1. Single Source of Truth
- **Arduino**: Master state holder (equipment, reps)
- **Website**: Pure reactive UI (no state logic)
- **Communication**: Unidirectional (Arduino → Web via notifications)

### 2. UUID Contract
```
Service UUID:  19b10000-e8f2-537e-4f6c-d104768a1214
Equipment Char: 19b10001-e8f2-537e-4f6c-d104768a1214 (Byte, Notify)
Rep Char:       19b10002-e8f2-537e-4f6c-d104768a1214 (String, Notify+Write)
```

### 3. Data Format
- **Equipment**: Numeric byte (1, 3, 5, 0=disconnect)
- **Reps**: String format "a5", "b12" (letter + count)

---

## 🔌 Arduino Firmware Architecture

### Setup Phase
```cpp
1. Initialize BLE peripheral
2. Create service with UUID
3. Add TWO characteristics to SAME service
4. Set initial values (0, "0")
5. Advertise service UUID explicitly
6. Set connection intervals (30-50ms)
```

### Connection Phase
```cpp
1. Wait for central device
2. Poll BLE immediately on connection
3. Start main loop
4. Monitor RFID
5. Monitor rep counting
```

### State Machine
```
IDLE (no RFID)
  ↓ RFID detected
CONNECTED (equipment active, counting reps)
  ↓ RFID removed + no reps
AUTO-DROP (send disconnect, reset state)
  ↓ RFID removed + has reps
GRACEFUL_DISCONNECT (keep session, send disconnect)
```

### Critical BLE Calls
```cpp
BLE.poll()           // Every loop iteration
BLE.advertise()      // After disconnect
delay() + BLE.poll() // During RFID transitions
```

---

## 🌐 Web Bluetooth Architecture

### Connection Flow
```javascript
1. Check navigator.bluetooth support
2. requestDevice with filters: [{ services: [UUID] }]
3. Add disconnect listener BEFORE connecting
4. Connect to GATT with retry (3 attempts)
5. Get primary service
6. Get both characteristics
7. Add value change listeners
8. Start notifications on both
9. Connection complete
```

### Error Handling Strategy
```javascript
Try-catch at EVERY async step:
  - requestDevice (user cancel)
  - GATT connect (timeout, out of range)
  - getPrimaryService (wrong firmware)
  - getCharacteristic (UUID mismatch)
  - startNotifications (not supported)
```

### Reconnection Logic
```javascript
On disconnect:
  1. Cleanup refs
  2. Auto-drop equipment if no reps
  3. Allow manual reconnect
  4. Do NOT auto-reconnect (user control)
```

---

## 🛡️ Error Prevention Matrix

### ❌ Error 1: Web Bluetooth API Not Supported
**Prevention:**
```javascript
if (!navigator.bluetooth) {
  throw new Error('Web Bluetooth not supported. Use Chrome/Edge on desktop.');
}
```
**Why:** Explicit check before any BLE operation

---

### ❌ Error 2: Connection Attempt Failed
**Prevention:**
```cpp
Arduino: BLE.setConnectionInterval(30, 50);
         BLE.setSupervisionTimeout(5000);
```
```javascript
Web: Retry logic (3 attempts with 1s delay)
```
**Why:** Optimized timing + retry handles RF interference

---

### ❌ Error 3: GATT Server Disconnected
**Prevention:**
```cpp
Arduino: BLE.poll() every 10ms in main loop
         BLE.poll() during ML inference (every 100ms)
```
**Why:** Prevents 5-second supervision timeout

---

### ❌ Error 4: Failed to Execute getPrimaryService
**Prevention:**
```cpp
Arduino: BLE.setAdvertisedService(smartGymService);
         // Service UUID in advertisement packet
```
```javascript
Web: optionalServices: [SERVICE_UUID] in requestDevice
```
**Why:** Explicit permission granted during pairing

---

### ❌ Error 5: Cannot Find Compatible Service
**Prevention:**
```javascript
Web: filters: [{ services: [SERVICE_UUID] }]
     // Only shows devices advertising THIS UUID
```
**Why:** Browser pre-filters incompatible devices

---

### ❌ Error 6: Cannot Find SmartGym Services
**Prevention:**
```cpp
Arduino: smartGymService.addCharacteristic(equipmentChar);
         smartGymService.addCharacteristic(repChar);
         BLE.addService(smartGymService);
         // THEN advertise
```
**Why:** Service fully configured before advertising

---

### ❌ Error 7: Services Not Discoverable
**Prevention:**
```cpp
Arduino: 
  BLE.setLocalName("SmartGym");
  BLE.setDeviceName("SmartGym");
  BLE.setAdvertisedService(smartGymService);
  BLE.advertise(); // Start advertising
```
**Why:** Complete advertising packet with service UUID

---

### ❌ Error 8: Connected Then Disconnected
**Prevention:**
```cpp
Arduino:
  // During 1-2 second ML inference
  if (ix % 9 == 0) {
    BLE.poll();  // Poll every 100ms
  }
```
**Why:** Prevents timeout during blocking operations

---

### ❌ Error 9: Advertising / Discovery Failure
**Prevention:**
```cpp
Arduino:
  if (central) {
    // ... work
    BLE.poll();      // Ensure disconnect processed
    delay(100);      // Stack cleanup
    BLE.advertise(); // Re-advertise
  }
```
**Why:** Clean state before re-advertising

---

### ❌ Error 10: Loading / Stuck Scanning
**Prevention:**
```javascript
Web:
  const device = await Promise.race([
    navigator.bluetooth.requestDevice(...),
    new Promise((_, reject) => 
      setTimeout(() => reject('Scan timeout'), 30000))
  ]);
```
**Why:** 30-second timeout prevents infinite scan

---

## 🔄 Data Flow Examples

### Example 1: RFID Connect
```
1. User scans RFID tag 0x59ABF705
2. Arduino: state.currentEquipmentID = 1
3. Arduino: equipmentChar.writeValue(1)
4. Web: equipmentChar fires 'characteristicvaluechanged'
5. Web: handleEquipmentChange(1)
6. Web: Updates Firebase: EQP001 → User assigned
```

### Example 2: Rep Detected
```
1. ML inference detects bicep curl (confidence 0.82)
2. Arduino: state.repCount++ (now 5)
3. Arduino: repChar.writeValue("a5")
4. Web: repChar fires 'characteristicvaluechanged'
5. Web: handleRepData("a5")
6. Web: Updates Firebase: EQP001.repCount = 5
```

### Example 3: Auto-Drop
```
1. User removes RFID (2+ seconds)
2. Arduino: if (state.repCount == 0)
3. Arduino: equipmentChar.writeValue(0)
4. Arduino: state reset
5. Web: handleEquipmentChange(0)
6. Web: Firebase: EQP001 → null user
```

---

## ✅ Success Criteria

### Arduino
- [ ] Serial shows "✓ BLE initialized"
- [ ] Serial shows "Ready! Waiting for connection..."
- [ ] No errors during upload
- [ ] LED turns on when connected

### Website
- [ ] "Connect Bluetooth" button visible
- [ ] Device picker shows "SmartGym"
- [ ] Console: "✅ Connection complete!"
- [ ] No red errors in console
- [ ] Equipment appears when RFID scanned
- [ ] Rep count increments

### Integration
- [ ] RFID → Equipment shows in UI within 500ms
- [ ] Rep detected → Count updates within 1s
- [ ] RFID removed + no reps → Equipment clears
- [ ] Disconnect → Reconnect works seamlessly

---

## 🚨 Debug Checklist

### If connection fails:
1. Arduino Serial Monitor shows "Ready!"? 
2. Chrome/Edge on desktop (not mobile)?
3. Device picker shows "SmartGym"?
4. Windows Bluetooth paired? → Unpair it
5. Check UUIDs match (Arduino vs Web)

### If services not found:
1. Re-upload Arduino firmware
2. Press Arduino RESET button
3. Hard refresh website (Ctrl+Shift+R)
4. Try different USB cable/power

### If disconnects randomly:
1. Check BLE.poll() frequency
2. Add polling during ML inference
3. Reduce notification frequency
4. Check 5V power supply stability

---

## 📊 BLE Performance Specs

| Metric | Value | Reason |
|--------|-------|--------|
| Connection Interval | 30-50ms | Balance responsiveness + reliability |
| Supervision Timeout | 5000ms | Allows ML inference time |
| Notification Rate | 50ms min | Prevents buffer overflow |
| GATT MTU | Default (23 bytes) | Compatible with all devices |
| Advertising Interval | Default (100ms) | Standard discoverability |

---

## 🎓 Key Learnings

### Why This Works
1. **Explicit UUID in filter** → Browser knows what to find
2. **Service advertised** → Device discoverable
3. **Frequent BLE.poll()** → Prevents timeout
4. **Retry logic** → Handles RF interference
5. **Auto-drop logic** → Prevents orphaned sessions
6. **Unidirectional flow** → No state conflicts

### Why Old Designs Failed
1. Missing optionalServices → Permission denied
2. Not advertising service → Discovery failed
3. Infrequent poll → Supervision timeout
4. No retry → Single failure = fail
5. No auto-drop → Ghost sessions
6. Bidirectional state → Race conditions
