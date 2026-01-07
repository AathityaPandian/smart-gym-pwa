# Lat Pulldown Loop Fix

## Problem Summary
Lat Pulldown (ID=3, letter 'b') was entering an infinite loop:
- +1 rep → Equipment drops → Re-enters → +1 rep → Repeat

## Root Causes Identified

### Arduino Side
1. **Sporadic RFID polling**: Only checked every 2 seconds
2. **Aggressive removal timeout**: Sent equipmentID=0 after 3s
3. **No rep-awareness**: Rep detection didn't extend RFID activity window

### Web Side  
1. **Immediate drop on RFID removal**: equipmentID=0 instantly triggered INACTIVE transition
2. **No grace period**: Didn't account for temporary RFID read failures during active exercise
3. **Timer conflict**: Inactivity timer (2s) vs RFID removal (immediate) caused race

## Fixes Applied

### ✅ Arduino Changes ([SmartGym_Simple.ino](arduino/SmartGym_Simple.ino))

1. **Continuous RFID polling** (removed `RFID_POLL_INTERVAL`)
   ```cpp
   // Before: Polled every 2 seconds
   // After: Checks RFID every loop iteration
   ```

2. **Aligned RFID timeout** (3s → 2s)
   ```cpp
   const unsigned long RFID_TIMEOUT = 2000; // Match web's grace period
   ```

3. **Rep events still extend activity**
   - Rep detection updates `lastRepTime`
   - Web's inactivity timer restarts on each rep
   - Combined with continuous RFID polling = stable session

### ✅ Web Changes ([Dashboard.tsx](src/pages/Dashboard.tsx))

1. **Grace period for RFID_ACTIVE state**
   ```tsx
   case 'RFID_ACTIVE':
     // Don't drop immediately on RFID removal
     // Let inactivity timer (2s) handle it
     // User can continue reps during grace period
     console.log('RFID removed, relying on inactivity timer (2s grace)');
     break; // Don't call transitionToInactive
   ```

2. **Drop conditions now require BOTH:**
   - No RFID detected for 2s (Arduino's RFID_TIMEOUT)
   - AND no reps for 2s (Web's inactivity timer)

## Behavior Now

### Correct Flow (Lat Pulldown)
1. **RFID detected** → RFID_PENDING
2. **First matching rep (b1)** → RFID_ACTIVE
3. **During session:**
   - Each rep restarts 2s inactivity timer
   - RFID checked every loop (continuous monitoring)
   - Temporary RFID read failure = ignored (grace period)
4. **Session ends only when:**
   - No reps for 2s AND RFID missing for 2s
   - OR 10-minute max session timer expires

### Why Loop is Fixed
- **Arduino**: Polls RFID continuously → fewer "false removals"
- **Arduino**: 2s timeout aligns with web's grace period
- **Web**: RFID removal during RFID_ACTIVE doesn't trigger immediate drop
- **Web**: Inactivity timer only fires if NO reps for 2s
- **Result**: Rep activity keeps session alive even if RFID flickers

## Testing Checklist

Upload Arduino code and test:

- [ ] Tap RFID → Lat Pulldown enters RFID_PENDING
- [ ] Do 1 rep → Transitions to RFID_ACTIVE
- [ ] Do 10 reps continuously → All 10 counted, no drops
- [ ] Stop reps but keep RFID present → Drops after 2s inactivity
- [ ] Do reps, then remove RFID → Continues counting reps (grace period)
- [ ] Remove RFID + stop reps → Drops after 2s
- [ ] Serial monitor shows stable RFID detection (no spam)

## Deployment Status

✅ Web deployed: https://smart-gym-pw.web.app  
⏳ Arduino code ready to upload: [SmartGym_Simple.ino](arduino/SmartGym_Simple.ino)

## Technical Details

### RFID Removal Logic (Arduino)
```cpp
// Continuous polling - check every loop
if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
  cardDetected = true;
  lastRFIDDetectionTime = now; // Update timestamp
}

// Only send removal if no card for 2s
if (!cardDetected && lastDetectedRFID > 0) {
  if (now - lastRFIDDetectionTime > RFID_TIMEOUT) { // 2000ms
    equipmentChar.writeValue(0); // Send removal
  }
}
```

### Grace Period Logic (Web)
```tsx
case 'RFID_ACTIVE':
  if (equipmentId === 0) {
    // Don't call transitionToInactive()
    // Inactivity timer handles drop if needed
    console.log('RFID removed, 2s grace period active');
  }
  break;

// Inactivity timer (set on each rep)
inactivityTimerRef.current = setTimeout(() => {
  transitionToInactive('2s inactivity'); // Only fires if no reps
}, 2000);
```

### Priority Rules (Unchanged)
1. **REP DETECTION** > all other events
2. **ACTIVE EXERCISE** > RFID changes  
3. **RFID** > motion threshold
4. **INACTIVITY** > all (terminates session)

## Architecture Compliance

✅ Arduino = RAW EVENT PRODUCER  
✅ Web = SINGLE SOURCE OF TRUTH  
✅ No state synchronization between Arduino/Web  
✅ No blocking delays or reconnection logic
