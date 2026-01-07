# Arduino BLE Sense Setup Guide

## ✅ YOU HAVE THE RIGHT HARDWARE!

Arduino Nano 33 BLE Sense is perfect for this project - it has built-in BLE (Bluetooth Low Energy) which works great with Web Bluetooth API.

---

## 📋 STEP-BY-STEP SETUP

### 1️⃣ Install Required Libraries in Arduino IDE

Open Arduino IDE → Tools → Manage Libraries → Install these:

1. **ArduinoBLE** (by Arduino)
2. **MFRC522** (by GithubCommunity)

---

### 2️⃣ Upload the Correct Arduino Code

**File to upload:** `arduino/SmartGym_BLE_Sense.ino` ← **USE THIS ONE!**

**DO NOT USE:**
- ❌ `SmartGym_Final.ino` (this is for HC-05, not BLE)
- ❌ `SmartGym_RFID_Bluetooth.ino` (HC-05 version)

**How to upload:**
1. Open Arduino IDE
2. File → Open → Select `SmartGym_BLE_Sense.ino`
3. Tools → Board → Arduino Mbed OS Nano Boards → **Arduino Nano 33 BLE**
4. Tools → Port → Select your Arduino's COM port
5. Click **Upload** button (→)
6. Wait for "Done uploading" message

---

### 3️⃣ Get Your RFID Tag UIDs

After uploading, open **Serial Monitor** (9600 baud):

1. Scan each of your 6 RFID tags one by one
2. Note down the UID shown (example: `A1 B2 C3 D4`)
3. You'll see something like:

```
UID: 04 52 D2 12 → UNKNOWN TAG
UID: AB CD EF 01 → UNKNOWN TAG
...
```

---

### 4️⃣ Update UIDs in Arduino Code

Open `SmartGym_BLE_Sense.ino` and find this section (around line 72):

```cpp
Equipment equipment[] = {
  {{0xA1, 0xB2, 0xC3, 0xD4}, 1, "Treadmill"},      // ← Change these!
  {{0xE1, 0xE2, 0xE3, 0xE4}, 2, "Bike"},
  {{0xF1, 0xF2, 0xF3, 0xF4}, 3, "Elliptical"},
  {{0x11, 0x22, 0x33, 0x44}, 4, "Rowing Machine"},
  {{0x55, 0x66, 0x77, 0x88}, 5, "Bench Press"},
  {{0x99, 0xAA, 0xBB, 0xCC}, 6, "Leg Press"}
};
```

**Replace with YOUR tag UIDs:**

Example: If Serial Monitor shows `UID: 04 52 D2 12`, change line to:
```cpp
  {{0x04, 0x52, 0xD2, 0x12}, 1, "Treadmill"},
```

Do this for all 6 tags, then **re-upload** the code.

---

### 5️⃣ Verify Arduino is Advertising

Open Serial Monitor (9600 baud). You should see:

```
╔════════════════════════════════════════╗
║   SMART GYM BLE - Starting...         ║
╚════════════════════════════════════════╝
✓ RFID Reader initialized
✓ BLE initialized
✓ Device name: SmartGym
✓ Ready to connect!

═══════════════════════════════════════
  Waiting for BLE connection...
═══════════════════════════════════════
```

The built-in LED should flash 3 times quickly.

✅ **Arduino is now ready!**

---

## 📱 CONNECT FROM PWA

### 1️⃣ Open PWA on Your Phone

Visit: **https://smart-gym-pwa.netlify.app** (in Chrome)

### 2️⃣ Tap "Connect Bluetooth"

You should see a device picker showing:
- **SmartGym** ← Your Arduino!

Select it and tap "Pair"

### 3️⃣ Watch for Connection

When connected:
- ✅ PWA button turns GREEN and GLOWS
- ✅ Arduino Serial Monitor shows: `✓ Connected to: [device address]`
- ✅ Arduino built-in LED turns ON

### 4️⃣ Test with RFID Tags

1. Scan an RFID tag on the reader
2. Arduino Serial Monitor shows: `📤 BLE TX: 1` (or 2, 3, etc.)
3. PWA should update the equipment status instantly!
4. Remove tag for 3+ seconds → Arduino sends: `📤 BLE TX: 0 (RELEASED)`

---

## 🎯 BLE Service Details

For reference (already configured in the code):

- **Device Name:** SmartGym
- **Service UUID:** `19B10000-E8F2-537E-4F6C-D104768A1214`
- **Characteristic UUID:** `19B10001-E8F2-537E-4F6C-D104768A1214`
- **Data Format:** Single byte (0-6)
  - `0` = Equipment released
  - `1-6` = Equipment 1-6 in use

---

## ⚠️ IMPORTANT NOTES

1. **NO PAIRING NEEDED** in Android Settings!
   - BLE works differently than classic Bluetooth
   - Just click "Connect Bluetooth" in the PWA

2. **Arduino must be powered on** before connecting PWA

3. **Chrome only** - Web Bluetooth doesn't work in other browsers on Android

4. If connection fails, check:
   - Arduino is powered on
   - Correct sketch uploaded (`SmartGym_BLE_Sense.ino`)
   - Bluetooth is enabled on phone
   - Using Chrome browser

---

## 🔥 WHAT'S DIFFERENT FROM HC-05 VERSION?

| Feature | HC-05 (Old) | Arduino BLE Sense (New) |
|---------|-------------|------------------------|
| Technology | Bluetooth Classic (SPP) | Bluetooth Low Energy (BLE) |
| Web Bluetooth Support | ❌ No | ✅ Yes |
| Pairing Required | ✅ Yes (in Android Settings) | ❌ No |
| PWA Compatible | ❌ No | ✅ Yes |
| Power Consumption | Higher | Much Lower |
| Range | ~10m | ~10m |
| Data Transfer | Serial stream | GATT notifications |

---

## 🎉 YOU'RE ALL SET!

Upload the BLE code, test with tags, and enjoy your Smart Gym PWA with glowing Bluetooth status! 🌟
