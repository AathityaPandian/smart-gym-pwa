# SmartGym BLE System Prompt

Use this prompt when debugging or extending the SmartGym prototype. Copy and paste this entire section into your AI assistant.

---

## CONTEXT

You are debugging a **SmartGym BLE prototype** for gym equipment tracking. The system uses:

- **Hardware**: Arduino Nano 33 BLE Sense Rev2 with IMU (BMI270), RFID reader (MFRC522), Edge Impulse ML model
- **Firmware**: Arduino C++ (pure event producer)
- **Web**: React + TypeScript + Firebase + Web Bluetooth API
- **Communication**: BLE Service UUID `19b10000-e8f2-537e-4f6c-d104768a1214`

## ARCHITECTURE RULES (DO NOT VIOLATE)

### 1. Arduino = RAW EVENT PRODUCER ONLY
- **Sends**: Equipment IDs (0, 1, 3, 5) and rep events ("a1", "b2", "c3")
- **NO state decisions**: Never filter events based on current state
- **NO timers**: No session management, no auto-drop logic
- **Example violation**: `if (currentEquipmentID != 5) return;` ❌

### 2. Web = SINGLE SOURCE OF TRUTH
- **All logic here**: State machine, timers, session management
- **4 states**: INACTIVE | BICEP_ACTIVE | RFID_PENDING | RFID_ACTIVE
- **Priority order**: REP DETECTION > ACTIVE EXERCISE > RFID > INACTIVITY

### 3. No State Synchronization
- Arduino and web never sync state
- Each rep event = independent trigger (ignore numeric suffix)
- Web validates all events against current state

## EQUIPMENT MAPPING

```
ID=1, letter='a' → Chest Press (RFID: 59 AB F7 05)
ID=3, letter='b' → Lat Pulldown (RFID: 7B CB A5 05)
ID=5, letter='c' → Bicep Curl (motion-triggered, no RFID)
ID=0 → Equipment removed
```

## BLE DATA CONTRACT

**Equipment Characteristic** (`19b10001`):
- Type: Byte (0-255)
- Values: 0 (removed), 1, 3, 5
- When: RFID detected/removed, motion threshold exceeded

**Rep Characteristic** (`19b10002`):
- Type: String (max 10 chars)
- Format: `<letter><count>` (e.g., "a1", "b12", "c5")
- When: ML model detects rep (bicep only) or manual trigger

## STATE MACHINE (Web Only)

### INACTIVE
- Waiting for first event
- Bicep rep → BICEP_ACTIVE
- RFID (1 or 3) → RFID_PENDING

### BICEP_ACTIVE
- Bicep session in progress
- Each rep extends 2s inactivity timer
- RFID events ignored (bicep has priority)
- Exit: 2s no reps OR 10-min session timeout

### RFID_PENDING
- RFID detected, waiting for matching rep
- 2s timer: if no matching rep → INACTIVE
- Matching rep (a/b) → RFID_ACTIVE
- Bicep rep → BICEP_ACTIVE (overrides)

### RFID_ACTIVE
- RFID equipment session active
- Each rep extends 2s inactivity timer
- RFID removal → grace period (relies on inactivity timer)
- Exit: 2s no reps AND RFID missing OR 10-min timeout

## TIMING CONSTANTS

**Arduino**:
- `REP_DEBOUNCE = 500ms` (ML anti-bounce)
- `RFID_TIMEOUT = 2000ms` (removal confirmation)
- `RFID_READ_INTERVAL = 100ms` (throttle SPI reads)
- `NOTIFICATION_COOLDOWN = 1000ms` (BLE spam prevention)

**Web**:
- `REP_LOCKOUT_MS = 300ms` (BLE deduplication)
- Inactivity timers = 2000ms (all states)
- Session max = 600000ms (10 minutes)

## COMMON ISSUES & FIXES

### ❌ Problem: "+1 → drop → +1 → drop" loop
**Cause**: Arduino sending removal too aggressively OR web dropping immediately
**Fix**: 
- Arduino: Continuous RFID polling, only send removal after 2s
- Web: Grace period in RFID_ACTIVE (don't drop immediately on ID=0)

### ❌ Problem: "Bicep reps increment Lat Pulldown"
**Cause**: Web not validating equipment ID against active equipment
**Fix**: `if (repEquipmentId !== activeEquipmentIdRef.current) { ignore }`

### ❌ Problem: RFID shows "removed" immediately when present
**Cause**: Missing `rfid.PICC_HaltA()` and `rfid.PCD_StopCrypto1()`
**Fix**: Call after each successful read to allow re-detection

### ❌ Problem: Never-ending loop during inactivity
**Cause**: Missing `BLE.poll()`, continuous SPI hammering
**Fix**: Add `BLE.poll()` in loop, throttle RFID reads to 100ms

## DEBUGGING GUIDELINES

### When analyzing code:
1. ✅ **Preserve architecture**: Arduino = events, Web = logic
2. ✅ **Check timer lifecycle**: Created where? Cleared when?
3. ✅ **Validate state transitions**: All cases handled?
4. ✅ **Verify deduplication**: Same event within lockout?
5. ✅ **Trace event flow**: Arduino → BLE → Web → Firebase

### When proposing fixes:
1. ❌ **Don't** add state tracking to Arduino
2. ❌ **Don't** add decision logic to Arduino
3. ❌ **Don't** add delays or blocking operations
4. ❌ **Don't** reset BLE connection mid-session
5. ✅ **Do** add throttling/debouncing where needed
6. ✅ **Do** preserve event stream integrity
7. ✅ **Do** test edge cases (rapid events, disconnection)

## FILE STRUCTURE

**Arduino**: `/arduino/SmartGym_Simple.ino`
- `checkRFID()` - RFID polling, sends ID on change/removal
- `checkMotion()` - Motion threshold, sends bicep ID (5)
- `runMLInference()` - Edge Impulse model, sends rep events

**Web**: `/src/pages/Dashboard.tsx`
- `handleEquipmentChange()` - Processes equipment ID changes
- `handleRepData()` - Processes rep events, validates against state
- `transitionToInactive()` - Cleanup and reset
- `clearAllTimers()` - Timer management

**Firebase**: `/src/services/firebaseService.ts`
- `updateEquipmentStatus()` - Update DB

## VALIDATION CHECKLIST

Before considering a bug "fixed":
- [ ] 10 physical reps → 10 UI reps (no drops)
- [ ] Bicep reps never increment wrong equipment
- [ ] RFID stays locked during active session
- [ ] RFID removal after 2s silence only
- [ ] No false removals while card present
- [ ] Queue advances only after valid drop
- [ ] Serial monitor shows stable behavior
- [ ] BLE connection remains stable
- [ ] No race conditions on rapid events
- [ ] Timer cleanup on all exit paths

## CURRENT STATUS (Last updated: Dec 27, 2025)

✅ **Fixed**:
- Arduino transformed to pure event producer
- Web grace period for RFID removal
- RFID continuous detection with proper halt/stop
- BLE.poll() added for proper event handling
- RFID read throttling (100ms intervals)
- RFFT warnings suppressed

⏳ **Ready for testing**:
- Web deployed: https://smart-gym-pw.web.app
- Arduino code ready to upload
- All timing constants aligned (2s grace periods)

## INSTRUCTIONS FOR AI ASSISTANT

When the user reports a bug:

1. **Ask for evidence**: Serial monitor logs, console logs, video
2. **Identify layer**: Is this Arduino (event) or Web (logic)?
3. **Check architecture**: Does proposed fix violate rules above?
4. **Propose minimal fix**: Target specific function/state
5. **Explain trade-offs**: Why this approach vs alternatives
6. **Request validation**: How to test the fix

**Default stance**: Fix logic bugs, not architecture. The event producer pattern is intentional and correct.

---

## USAGE

Paste this entire prompt into your AI assistant, then say:

> "I'm seeing [describe bug]. Here's the [serial log / console output / code snippet]. What's wrong and how do I fix it without violating the architecture?"

The AI will analyze within these constraints and suggest targeted fixes.
