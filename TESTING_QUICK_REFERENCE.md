# 🧪 SmartGym Testing Quick Reference
## Web App + Arduino Integration

---

## 🌐 Live URL
**https://jobless-brake.surge.sh**

---

## ✅ Pre-Test Checklist

### Arduino
- [ ] Arduino Nano 33 BLE Sense connected via USB
- [ ] `SmartGym_BLE_Minimal.ino` uploaded successfully
- [ ] Serial Monitor open at 115200 baud
- [ ] Serial Monitor shows:
  ```
  === SmartGym BLE ===
  ✓ IMU
  ✓ RFID
  ✓ BLE
  ⏳ Waiting for connection...
  ```

### Web Browser
- [ ] Using **Chrome** or **Edge** (Desktop or Android)
- [ ] Not using Firefox or Safari (Web Bluetooth unsupported)
- [ ] Open Developer Console (F12) for debug logs
- [ ] Navigate to https://jobless-brake.surge.sh

---

## 🔵 Test 1: BLE Connection

### Steps
1. Click **"Connect Bluetooth"** button
2. Device selector appears
3. Select **"SmartGym"** from list
4. Click **"Pair"**

### Expected Web App
- ✅ Button changes to green "Connected: SmartGym"
- ✅ Console shows:
  ```
  🔵 Requesting device...
  ✓ Device: SmartGym
  🔌 Connecting GATT...
  ✓ GATT connected
  ✓ Service found
  ✓ Characteristics found
  ✓ Equipment notifications
  ✓ Rep notifications
  ✅ BLE Connected
  ```

### Expected Arduino Serial
```
[BLE] Connected
```

### If It Fails
- Arduino not powered? → Check USB connection
- Device not appearing? → Reset Arduino (press RESET button)
- "Service not found"? → Re-upload firmware
- Still stuck? → Unpair from Windows Bluetooth settings, try again

---

## 🏋️ Test 2: Chest Press (RFID Required)

### Steps
1. Ensure BLE connected
2. Place RFID tag **0x59ABF705** on RFID reader
3. Do 5 chest press reps
4. Remove RFID tag

### Expected Web App
- ✅ Shows **"Chest Press"** equipment card
- ✅ Rep count increments: "a1", "a2", "a3", "a4", "a5"
- ✅ Equipment clears after RFID removed

### Expected Arduino Serial
```
[RFID] Tag: 59 AB F7 05
[RFID] Equipment 1 CONNECTED
[STATE] Equipment=1, Reps=0
[REP] Motion: 2.45 (threshold: 1.80)
[REP] a1
[REP] a2
[REP] a3
[REP] a4
[REP] a5
[RFID] Tag removed
[RFID] Equipment: 1, Reps: 5
[RFID] DISCONNECTED
```

### If It Fails
- No equipment shows? → Check RFID wiring
- Wrong equipment name? → Check `EQUIPMENT_MAP` in Dashboard.tsx
- Reps not counting? → Check IMU is working (`✓ IMU` in Serial)

---

## 🦵 Test 3: Leg Press (RFID Required)

### Steps
1. Ensure BLE connected
2. Place RFID tag **0x7BCBA505** on RFID reader
3. Do 3 leg press reps
4. Remove RFID tag

### Expected Web App
- ✅ Shows **"Leg Press"** equipment card
- ✅ Rep count increments: "b1", "b2", "b3"
- ✅ Equipment clears after RFID removed

### Expected Arduino Serial
```
[RFID] Tag: 7B CB A5 05
[RFID] Equipment 3 CONNECTED
[STATE] Equipment=3, Reps=0
[REP] b1
[REP] b2
[REP] b3
[RFID] Tag removed
[RFID] Equipment: 3, Reps: 3
[RFID] DISCONNECTED
```

---

## 💪 Test 4: Bicep Curl (NO RFID, Motion-Based)

### Steps
1. Ensure BLE connected
2. **Do NOT scan RFID**
3. Just start doing bicep curl motion
4. Do 4 reps
5. Stop moving for 5+ seconds

### Expected Web App
- ✅ Shows **"Bicep Curl"** equipment card automatically
- ✅ Rep count increments: "c1", "c2", "c3", "c4"
- ✅ Equipment clears after 5 seconds of inactivity

### Expected Arduino Serial
```
[REP] Motion: 3.12 (threshold: 1.80)
[STATE] Motion detected - Starting Bicep Curl
[STATE] Equipment=5, Reps=0
[REP] c1
[REP] c2
[REP] c3
[REP] c4
[STATE] Bicep Curl timeout - No motion for 5 seconds
[STATE] Final reps: 4
[STATE] AUTO-STOP: Bicep Curl session ended
```

---

## 🔄 Test 5: Reset Button

### Steps
1. Scan Chest Press RFID
2. Do 3 reps
3. Click **"Reset"** button in web app
4. Observe results

### Expected Web App
- ✅ Equipment clears immediately
- ✅ Rep count resets to 0
- ✅ Console shows: `✓ Reset command sent successfully`

### Expected Arduino Serial
```
[CMD] RESET received
[STATE] Dropping equipment: 1
[STATE] Reset complete
```

### Error Cases to Test

#### Reset When Not Connected
1. **Don't connect** to Arduino
2. Try clicking Reset button
3. Expected: Error message "Not connected to device"

#### Reset After Disconnect
1. Connect to Arduino
2. Power off Arduino
3. Try clicking Reset button
4. Expected: Error message "Device disconnected"

---

## 🚫 Test 6: Auto-Drop (No Reps Scenario)

### Steps
1. Ensure BLE connected
2. Scan Chest Press RFID
3. **Do NOT do any reps**
4. Remove RFID tag immediately
5. Wait 2+ seconds

### Expected Web App
- ✅ Equipment appears briefly
- ✅ Equipment **auto-clears** after 2 seconds

### Expected Arduino Serial
```
[RFID] Tag: 59 AB F7 05
[RFID] Equipment 1 CONNECTED
[STATE] Equipment=1, Reps=0
[RFID] Tag removed
[RFID] Equipment: 1, Reps: 0
[STATE] AUTO-DROP: No reps detected
[RFID] DISCONNECTED
```

**Why?** Arduino firmware detects RFID removed AND zero reps, automatically drops equipment.

---

## 🔌 Test 7: Disconnect/Reconnect

### Steps
1. Connect successfully
2. Power off Arduino (or unplug USB)
3. Observe web app
4. Power on Arduino again
5. Click "Connect Bluetooth" again
6. Verify reconnection works

### Expected Web App (After Disconnect)
- ✅ Green "Connected" button disappears
- ✅ Red error panel appears: "Device disconnected. You can reconnect anytime."
- ✅ Console shows: `🔴 Device disconnected`

### Expected Web App (After Reconnect)
- ✅ Device selector appears again
- ✅ "SmartGym" still in device list
- ✅ Connection succeeds without page refresh
- ✅ **No need to reload page**

---

## 📊 Test Results Table

| Test | Status | Notes |
|------|--------|-------|
| BLE Connection | [ ] | Device name: SmartGym |
| Chest Press (RFID) | [ ] | ID=1, letter='a' |
| Leg Press (RFID) | [ ] | ID=3, letter='b' |
| Bicep Curl (Motion) | [ ] | ID=5, letter='c' |
| Reset Button | [ ] | Clears equipment |
| Auto-Drop | [ ] | RFID removed + 0 reps |
| Disconnect/Reconnect | [ ] | No page reload needed |

---

## 🐛 Common Issues

### "SmartGym" Not Appearing in Device List
**Cause**: Arduino not advertising or already paired  
**Fix**:
1. Reset Arduino (press RESET button)
2. Unpair from Windows Bluetooth settings
3. Wait 5 seconds, try again

### "Service Not Found" Error
**Cause**: Wrong firmware or UUID mismatch  
**Fix**:
1. Re-upload `SmartGym_BLE_Minimal.ino`
2. Check Serial Monitor shows `✓ BLE`
3. Verify service UUID: `19b10000-e8f2-537e-4f6c-d104768a1214`

### Equipment Shows Wrong Name
**Cause**: `EQUIPMENT_MAP` doesn't match firmware  
**Fix**:
1. Open `src/pages/Dashboard.tsx`
2. Verify mapping:
   - `1: 'Chest Press'`
   - `3: 'Leg Press'`
   - `5: 'Bicep Curl'`

### Reps Not Counting
**Cause**: IMU not initialized or threshold too high  
**Fix**:
1. Check Serial Monitor shows `✓ IMU`
2. Check motion logs: `[REP] Motion: X.XX`
3. If motion value < 1.80, increase motion intensity

### Reset Button Does Nothing
**Cause**: Device disconnected or characteristic unavailable  
**Fix**:
1. Check green "Connected" indicator still showing
2. Check browser console for errors
3. Disconnect and reconnect
4. Try reset again

---

## 🎓 Debug Console Commands

Open browser console and try these:

### Check Bluetooth API
```javascript
navigator.bluetooth ? "✅ Supported" : "❌ Not Supported"
```

### Check Current Device
```javascript
// After connecting, check device ref exists
console.log(device.name); // Should be "SmartGym"
```

---

## 📞 Equipment Database Reference

| ID | Equipment | Letter | RFID Tag | Type |
|----|-----------|--------|----------|------|
| 1 | Chest Press | a | 0x59ABF705 | RFID Required |
| 3 | Leg Press | b | 0x7BCBA505 | RFID Required |
| 5 | Bicep Curl | c | N/A | Motion Only |

---

## ✅ Success Criteria

All tests pass when:
- [x] Connection succeeds in under 5 seconds
- [x] All 3 equipment types detected correctly
- [x] Rep counting works for all exercises
- [x] Reset button clears equipment and reps
- [x] Auto-drop works (RFID removed, 0 reps)
- [x] Bicep curl auto-starts on motion
- [x] Bicep curl auto-stops after 5s
- [x] Disconnect shows friendly message
- [x] Reconnect works without reload

---

## 🚀 Next Steps After Testing

1. **All tests pass?** → Ready for production use
2. **Some tests fail?** → Check Serial Monitor for Arduino-side issues
3. **BLE errors?** → Review [WEB_APP_UPDATES.md](WEB_APP_UPDATES.md) error prevention section
4. **Need to add equipment?** → Update both Arduino firmware AND `Dashboard.tsx`

---

**Happy Testing! 🎉**
