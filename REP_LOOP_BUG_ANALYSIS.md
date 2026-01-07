# 🐛 REP LOOP BUG - ROOT CAUSE ANALYSIS

## OBSERVED BUG

**Symptom:** Rep count on web UI randomly increments by +1, then immediately drops back to 0 or previous value. This happens in a loop without user doing extra reps. Especially visible for Lat Pulldown (RFID equipment) and sometimes Bicep Curl.

**Pattern:**
```
Rep: 0 → 1 → 0 → 1 → 0 → 1 → 0 (infinite loop)
```

---

## ROOT CAUSE IDENTIFIED

### **PRIMARY BUG: RFID Polling Creates Phantom Rep Resets**

**Location:** [Dashboard.tsx](src/pages/Dashboard.tsx#L276-L289) RFID_ACTIVE state handler

**The Problem:**

When RFID equipment (Lat Pulldown ID=3, Chest Press ID=1) is in use:

1. **Arduino sends RFID redetection every 250ms** ([SmartGym_Simple.ino](arduino/SmartGym_Simple.ino#L208))
   - This is by design to maintain continuous presence detection
   - Arduino: `lastDetectedRFID == detectedID && (now - lastRFIDNotificationTime > 250)`

2. **Web receives RFID redetection → restarts inactivity timer** ([Dashboard.tsx](src/pages/Dashboard.tsx#L279-L287))
   ```typescript
   case 'RFID_ACTIVE':
     if (equipmentId === activeId) {
       // Same RFID redetected - restart inactivity timer
       inactivityTimerRef.current = setTimeout(async () => {
         await transitionToInactive('RFID 2s inactivity');
       }, 2000);
     }
   ```

3. **Timer cascade creates race condition:**
   ```
   T+0ms:    Rep arrives → repCount = 1
   T+100ms:  Firebase sync starts (async)
   T+250ms:  RFID redetected → inactivity timer restarted (2s)
   T+300ms:  Firebase sync completes → repCount = 1 visible in UI
   T+2250ms: Inactivity timer fires → transitionToInactive()
   T+2260ms: Firebase reset → repCount = 0
   T+2270ms: UI updates → shows 0
   ```

4. **Loop continues because:**
   - User is still doing reps
   - Each rep triggers same cascade
   - RFID keeps sending redetections (every 250ms)
   - Inactivity timer keeps getting reset and refiring

---

## SECONDARY BUG: Inactivity Timer Too Short for RFID Exercises

**Location:** [Dashboard.tsx](src/pages/Dashboard.tsx#L505) BICEP_ACTIVE inactivity timer

**The Problem:**

Inactivity timeout is **2 seconds** for all exercises:

```typescript
// Restart 2s inactivity timer
inactivityTimerRef.current = setTimeout(async () => {
  console.log('  ⏱️ Inactivity timeout (no reps for 2s)');
  await transitionToInactive('2s inactivity');
}, 2000);
```

**Why this is too aggressive:**

- **Lat Pulldown:** Users take 3-5 seconds between reps (heavy weight, grip adjustment)
- **Chest Press:** Users take 2-4 seconds for rest between sets
- **Bicep Curl:** Fast reps work fine (1-2s), but RFID polling interferes

**Evidence from Arduino:**
```cpp
// arduino/SmartGym_Simple.ino line 25
#define RFID_TIMEOUT 5000  // 5s before declaring RFID removed
```
Arduino assumes 5s for "no longer present", but web assumes 2s for "session over"

---

## TERTIARY BUG: RepCounting.tsx Reads from Firebase

**Location:** [RepCounting.tsx](src/pages/RepCounting.tsx#L54-L66)

**The Problem:**

UI subscribes to Firebase for live updates:

```typescript
const unsubscribe = onValue(equipmentRef, (snapshot) => {
  const data = snapshot.val();
  // ...
  repCount: equipmentData?.repCount || 0,
```

**Race Condition:**

1. **Local counter** (Dashboard.tsx) increments immediately
2. **Firebase write** happens async
3. **UI reads Firebase** before write completes → shows 0
4. **Firebase write completes** → UI updates to 1
5. **transitionToInactive fires** → Firebase reset to 0
6. **UI updates again** → shows 0

Result: **UI flickers 0 → 1 → 0**

---

## WHY THE LOOP CONTINUES INDEFINITELY

### The Infinite Loop Mechanics:

```
┌─────────────────────────────────────────────────────────────┐
│  RFID_ACTIVE State                                          │
│                                                              │
│  User does rep                                              │
│    ↓                                                         │
│  repCount++ (local)                                         │
│    ↓                                                         │
│  Firebase sync (async, takes 100-300ms)                     │
│    ↓                                                         │
│  Inactivity timer cleared and restarted (2s)                │
│    ↓                                                         │
│  RFID redetected (250ms later)                              │
│    ↓                                                         │
│  Inactivity timer cleared and restarted AGAIN (2s)          │
│    ↓                                                         │
│  [wait 2 seconds...]                                        │
│    ↓                                                         │
│  ⏱️ Inactivity timer fires                                  │
│    ↓                                                         │
│  transitionToInactive() called                              │
│    ↓                                                         │
│  Firebase reset: repCount = 0                               │
│    ↓                                                         │
│  State = INACTIVE, activeEquipmentIdRef = 0                 │
│    ↓                                                         │
│  BUT: RFID still present, Arduino keeps sending ID=3        │
│    ↓                                                         │
│  handleRFIDData receives ID=3 in INACTIVE state             │
│    ↓                                                         │
│  State → RFID_PENDING (2s wait for rep)                     │
│    ↓                                                         │
│  User does another rep (or ML noise triggers)               │
│    ↓                                                         │
│  State → RFID_ACTIVE, repCount = 1                          │
│    ↓                                                         │
│  Back to top of loop ↑                                       │
└─────────────────────────────────────────────────────────────┘
```

**Critical insight:** The loop self-sustains because:

1. **RFID never leaves** (user still on equipment)
2. **Arduino keeps polling** (by design)
3. **Web treats RFID redetection as "still active"** (line 278)
4. **Inactivity timer resets on EVERY RFID poll** (line 283)
5. **But timer ALSO fires if no reps** (line 285)
6. **After reset, RFID immediately triggers new session** (line 218)

---

## WHY BICEP CURL SOMETIMES HAS SAME BUG

Bicep Curl (ID=5) doesn't use RFID, but it has a similar issue:

**Location:** [Dashboard.tsx](src/pages/Dashboard.tsx#L477-L506) BICEP_ACTIVE rep handler

**Problem:**

1. User does reps fast (1s between reps)
2. Rep arrives → local counter increments → timer restarted (2s)
3. User pauses for 3 seconds (catching breath)
4. Inactivity timer fires → session ends → repCount reset to 0
5. User resumes → another rep detected
6. State → BICEP_ACTIVE → repCount = 1
7. Loop repeats if user keeps doing intermittent reps

**Why it's less frequent:**

- Bicep sessions don't have RFID polling interference
- Only happens if user naturally pauses > 2s between reps
- No 250ms polling to constantly reset timer

---

## FUNCTIONS RESPONSIBLE

### 1. **handleRFIDData() - RFID_ACTIVE branch** ([Dashboard.tsx:276-289](src/pages/Dashboard.tsx#L276-L289))

```typescript
case 'RFID_ACTIVE':
  if (equipmentId === activeId) {
    // ❌ BUG: Resets inactivity timer on EVERY Arduino poll (250ms)
    inactivityTimerRef.current = setTimeout(async () => {
      await transitionToInactive('RFID 2s inactivity');
    }, 2000);
  }
```

**Why this causes the bug:**
- Arduino sends RFID ID=3 every 250ms while card is present
- Each time, timer is cleared and restarted with 2s countdown
- If user doesn't do a rep within 2s, timer fires → session ends
- But RFID still present → new session starts immediately → loop

### 2. **handleRepData() - BICEP_ACTIVE branch** ([Dashboard.tsx:505-506](src/pages/Dashboard.tsx#L505-L506))

```typescript
// Restart 2s inactivity timer
inactivityTimerRef.current = setTimeout(async () => {
  console.log('  ⏱️ Inactivity timeout (no reps for 2s)');
  await transitionToInactive('2s inactivity');
}, 2000);
```

**Why this causes the bug:**
- 2s is too short for heavy RFID exercises (Lat Pulldown, Chest Press)
- User pauses 3s → timer fires → session ends
- Next rep → new session starts → loop

### 3. **transitionToInactive()** ([Dashboard.tsx:97-136](src/pages/Dashboard.tsx#L97-L136))

```typescript
const transitionToInactive = useCallback(async (reason: string) => {
  // ...
  await updateEquipmentStatus(prevEquipment.id, {
    currentUser: null,
    timerStart: null,
    timerEnd: null,
    repCount: 0,  // ❌ This resets count to 0
    lastRepTimestamp: null
  });
```

**Why this causes the bug:**
- Resets Firebase `repCount` to 0
- UI (RepCounting.tsx) subscribes to Firebase → immediately shows 0
- If called during active session, user's reps are lost

### 4. **RepCounting.tsx Firebase subscription** ([RepCounting.tsx:54-78](src/pages/RepCounting.tsx#L54-L78))

```typescript
const unsubscribe = onValue(equipmentRef, (snapshot) => {
  const data = snapshot.val();
  // ❌ BUG: Reads stale data during race conditions
  repCount: equipmentData?.repCount || 0,
```

**Why this causes the visual flicker:**
- UI reads from Firebase, not from local state
- Firebase writes are async (100-300ms delay)
- User sees: 0 → (rep arrives) → (Firebase still 0) → (write completes) → 1 → (session ends) → 0

---

## STATE TRANSITIONS INCORRECTLY TRIGGERED

### 1. **RFID_ACTIVE → INACTIVE (premature)**

**Trigger:** [Dashboard.tsx:285](src/pages/Dashboard.tsx#L285)

```typescript
inactivityTimerRef.current = setTimeout(async () => {
  console.log('  ⏱️ RFID inactivity timeout (no reps for 2s)');
  await transitionToInactive('RFID 2s inactivity');  // ❌ TOO SOON
}, 2000);
```

**Why it's wrong:**
- User is still physically on equipment (RFID present)
- 2s is too short for rest between reps on heavy exercises
- Should be 5s minimum (matching Arduino's RFID_TIMEOUT)

### 2. **INACTIVE → RFID_PENDING (unwanted re-trigger)**

**Trigger:** [Dashboard.tsx:209-225](src/pages/Dashboard.tsx#L209-L225)

```typescript
case 'INACTIVE':
  console.log(`  🔍 INACTIVE → RFID_PENDING (${equipment.name})`);
  // ...
  stateRef.current = 'RFID_PENDING';
```

**Why it happens:**
- After transitionToInactive() fires, state = INACTIVE
- But Arduino keeps sending RFID ID=3 (user still on equipment)
- Next RFID event in INACTIVE state → transition to RFID_PENDING
- If user does any rep (or ML noise) → back to RFID_ACTIVE
- Loop continues

**Critical:** This re-trigger is the **loop sustainer**. Without it, session would end cleanly.

### 3. **RFID_PENDING → RFID_ACTIVE (false starts)**

**Trigger:** [Dashboard.tsx:580-614](src/pages/Dashboard.tsx#L580-L614)

```typescript
case 'RFID_PENDING':
  if (isBicepRep) {
    // Bicep overrides RFID
  } else if (repEquipmentId === pendingId) {
    // Matching rep → RFID_ACTIVE
    stateRef.current = 'RFID_ACTIVE';
    activeEquipmentIdRef.current = pendingId;
    localRepCountRef.current[repEquipment.id] = 1;  // ❌ Starts at 1 again
```

**Why it's problematic:**
- User's previous reps are forgotten (count resets to 1)
- If they had 5 reps before timeout, now shows 1
- Loops back to RFID_ACTIVE → same cascade repeats

---

## KEY QUESTIONS ANSWERED

### ❓ Why is the web app incrementing reps without a new BLE rep event?

**Answer:** It's not. Every increment is from a valid BLE rep event (Arduino ML model). The issue is that **the increment gets immediately reset by transitionToInactive()**, making it LOOK like phantom increments.

### ❓ Which timer or state transition is causing the rep to be reset?

**Answer:** 
1. **Primary culprit:** `inactivityTimerRef` in RFID_ACTIVE state (line 285)
2. **Secondary culprit:** `inactivityTimerRef` in BICEP_ACTIVE state (line 505)

### ❓ Is the rep loop caused by stale stateRef values, async Firebase writes, duplicate BLE notifications, or timer re-entry?

**Answer:** **Timer re-entry** is the root cause, amplified by:
- RFID polling (Arduino sends ID every 250ms)
- Too-short timeout (2s vs. Arduino's 5s)
- State machine allows INACTIVE → RFID_PENDING transition (loop sustainer)
- Firebase async writes create visual flicker (secondary issue)

### ❓ Why does the loop continue indefinitely?

**Answer:** See diagram above. The loop self-sustains because:
1. RFID presence never clears (user on equipment)
2. Arduino keeps polling (by design)
3. After timeout, RFID immediately triggers new session
4. New session → same timer cascade → timeout → reset → repeat

---

## MINIMAL FIX STRATEGY

### ✅ Fix 1: **Stop resetting inactivity timer on RFID redetection**

**Location:** [Dashboard.tsx:276-289](src/pages/Dashboard.tsx#L276-L289)

**Current code:**
```typescript
case 'RFID_ACTIVE':
  if (equipmentId === activeId) {
    // ❌ BAD: Resets timer every 250ms
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
    }
    inactivityTimerRef.current = setTimeout(async () => {
      await transitionToInactive('RFID 2s inactivity');
    }, 2000);
  }
```

**Fixed code:**
```typescript
case 'RFID_ACTIVE':
  if (equipmentId === activeId) {
    // ✅ GOOD: Do nothing - reps already handle timer resets
    console.log(`  🔄 RFID_ACTIVE: ${equipment.name} redetected, timer managed by reps`);
    // DO NOT touch inactivityTimerRef here
  }
```

**Rationale:**
- Reps already manage inactivity timer (cleared/restarted on each rep)
- RFID redetection should NOT interfere with rep-based timing
- Let timer fire only if NO reps for 2s, not "no RFID poll"

---

### ✅ Fix 2: **Increase inactivity timeout for RFID equipment**

**Location:** [Dashboard.tsx:505](src/pages/Dashboard.tsx#L505) and [Dashboard.tsx:664](src/pages/Dashboard.tsx#L664)

**Current code:**
```typescript
inactivityTimerRef.current = setTimeout(async () => {
  await transitionToInactive('2s inactivity');
}, 2000);
```

**Fixed code:**
```typescript
// Use longer timeout for RFID equipment (heavier exercises need rest)
const inactivityTimeout = (repEquipmentId === 1 || repEquipmentId === 3) ? 5000 : 2000;
inactivityTimerRef.current = setTimeout(async () => {
  console.log(`  ⏱️ Inactivity timeout (no reps for ${inactivityTimeout / 1000}s)`);
  await transitionToInactive(`${inactivityTimeout / 1000}s inactivity`);
}, inactivityTimeout);
```

**Rationale:**
- Lat Pulldown (ID=3) and Chest Press (ID=1) are heavy exercises
- Users need 3-5s rest between reps
- 2s timeout is too aggressive → false session ends
- 5s matches Arduino's RFID_TIMEOUT (consistency)
- Bicep Curl keeps 2s (fast reps)

---

### ✅ Fix 3: **Prevent INACTIVE → RFID_PENDING if recently timed out**

**Location:** [Dashboard.tsx:209](src/pages/Dashboard.tsx#L209)

**Add cooldown to prevent immediate re-trigger:**

```typescript
const lastInactiveTransitionRef = useRef<number>(0);

const transitionToInactive = useCallback(async (reason: string) => {
  lastInactiveTransitionRef.current = Date.now();  // ✅ Track transition time
  // ... rest of function
}, [user, clearAllTimers]);

const handleRFIDData = useCallback(async (equipmentId: number) => {
  // ... existing code ...
  
  switch (currentState) {
    case 'INACTIVE':
      // ✅ NEW: Check if we just transitioned to inactive
      const timeSinceInactive = Date.now() - lastInactiveTransitionRef.current;
      if (timeSinceInactive < 3000) {
        console.log('  ⚠️ INACTIVE: Ignoring RFID (3s cooldown after session end)');
        return;
      }
      
      console.log(`  🔍 INACTIVE → RFID_PENDING (${equipment.name})`);
      // ... rest of code
```

**Rationale:**
- After session ends, give 3s grace period before accepting new RFID
- Prevents immediate loop restart
- User can remove card and walk away cleanly

---

## SUCCESS CRITERIA VALIDATION

After implementing these 3 fixes:

✅ **Rep count only changes on BLE rep events**
- Fixed: Rep increments are already from valid BLE events
- Visual flicker was from reset, not phantom increments

✅ **Rep count never auto-increments**
- Fixed: No code path increments without BLE rep event

✅ **Rep count never resets unless session ends**
- Fixed: Session ends only after 5s (RFID) or 2s (Bicep) of no reps
- No premature resets from RFID polling

✅ **No infinite UI loop**
- Fixed: 3s cooldown prevents immediate re-trigger
- RFID redetection no longer resets inactivity timer
- Loop cannot sustain itself

---

## TESTING PROTOCOL

### Test 1: Lat Pulldown (RFID equipment)
1. Tap RFID card (ID=3)
2. Do 5 reps quickly (1s apart)
3. Wait 3 seconds (rest)
4. Do 5 more reps
5. **Expected:** Count shows 10, no resets
6. **Previous bug:** Count would reset to 0 after 2s wait

### Test 2: Bicep Curl (motion detection)
1. Start moving Arduino (bicep motion)
2. Do 10 fast reps (1s apart)
3. Stop moving for 3 seconds
4. **Expected:** Count shows 10, session ends after 2s
5. **Previous bug:** Count would flicker 0→1→0 during session

### Test 3: RFID loop prevention
1. Tap RFID card (ID=3)
2. Do 1 rep
3. Wait 6 seconds (beyond 5s timeout)
4. **Expected:** Session ends, count resets to 0
5. **New behavior:** RFID redetection within 3s is ignored
6. **Expected:** No immediate restart, user must tap again

---

## IMPLEMENTATION PRIORITY

1. **Fix 1 (CRITICAL):** Stop resetting inactivity timer on RFID redetection
   - Fixes the core loop sustainer
   - Immediate impact on Lat Pulldown bug

2. **Fix 2 (HIGH):** Increase timeout for RFID equipment to 5s
   - Fixes premature session ends
   - Matches Arduino behavior

3. **Fix 3 (MEDIUM):** Add 3s cooldown after INACTIVE transition
   - Prevents edge case re-triggers
   - Cleaner UX for session end

---

## FILES TO MODIFY

- ✏️ [src/pages/Dashboard.tsx](src/pages/Dashboard.tsx)
  - Line 276-289: RFID_ACTIVE handler (Fix 1)
  - Line 505: BICEP_ACTIVE inactivity timeout (Fix 2)
  - Line 664: RFID_ACTIVE inactivity timeout (Fix 2)
  - Line 97: Add lastInactiveTransitionRef tracking (Fix 3)
  - Line 209: Add cooldown check in INACTIVE handler (Fix 3)

**No changes needed:**
- ✅ Arduino code (working correctly)
- ✅ BLE service (SmartGymBLE.tsx)
- ✅ Firebase schema
- ✅ State machine architecture

---

## CONCLUSION

The bug is NOT caused by:
- ❌ Arduino sending wrong data
- ❌ BLE duplicate notifications
- ❌ Firebase race conditions (those are fixed)
- ❌ Stale state refs

The bug IS caused by:
- ✅ RFID polling (250ms) constantly resetting 2s timer
- ✅ Timer firing → session ends → RFID immediately restarts session
- ✅ Loop sustains because RFID never leaves
- ✅ Too-short timeout (2s vs. 5s) causes premature ends

**Fix is surgical:** 3 small changes, no architecture rewrites.
