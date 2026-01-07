# 🎮 SmartGym State Machine - Quick Reference

## 📊 STATE DIAGRAM

```
                    ┌─────────────┐
                    │   INACTIVE  │ ◄──────────┐
                    └──────┬──────┘            │
                           │                   │
           ┌───────────────┼───────────────┐   │
           │               │               │   │
      Bicep Rep        RFID Event         │   │
           │               │               │   │
           ▼               ▼               │   │
    ┌──────────┐    ┌──────────┐          │   │
    │  BICEP   │    │   RFID   │          │   │
    │  ACTIVE  │    │ PENDING  │          │   │
    └────┬─────┘    └────┬─────┘          │   │
         │               │                │   │
         │         Matching Rep           │   │
         │               │                │   │
         │               ▼                │   │
         │        ┌──────────┐            │   │
         │        │   RFID   │            │   │
         │        │  ACTIVE  │            │   │
         │        └────┬─────┘            │   │
         │             │                  │   │
         └─────────────┴──────────────────┘   │
                       │                      │
                  Timeout / RFID Remove       │
                       └─────────────────────►┘
```

## 🎯 PRIORITY ORDER (MUST FOLLOW)

```
1. REP DETECTION         ◄── Highest Priority
   ↓
2. ACTIVE EXERCISE       ◄── Bicep session overrides RFID
   ↓
3. RFID DETECTION        ◄── Secondary to motion
   ↓
4. INACTIVITY TIMEOUT    ◄── Lowest Priority
```

## 📋 STATE TRANSITION TABLE

| From          | Event           | Condition              | To            | Action              |
|---------------|-----------------|------------------------|---------------|---------------------|
| **INACTIVE**  | Bicep Rep       | -                      | BICEP_ACTIVE  | Lock, count=1       |
| **INACTIVE**  | RFID (1 or 3)   | -                      | RFID_PENDING  | Wait 2s for rep     |
| **INACTIVE**  | Other Rep       | -                      | INACTIVE      | Ignore              |
|               |                 |                        |               |                     |
| **BICEP_ACTIVE** | Bicep Rep    | -                      | BICEP_ACTIVE  | count++             |
| **BICEP_ACTIVE** | RFID         | -                      | BICEP_ACTIVE  | Ignore (priority)   |
| **BICEP_ACTIVE** | Other Rep    | -                      | BICEP_ACTIVE  | Ignore              |
| **BICEP_ACTIVE** | 2s Timeout   | -                      | INACTIVE      | Release             |
|               |                 |                        |               |                     |
| **RFID_PENDING** | Bicep Rep    | -                      | BICEP_ACTIVE  | Override, count=1   |
| **RFID_PENDING** | Matching Rep | ID = pending           | RFID_ACTIVE   | Lock, count=1       |
| **RFID_PENDING** | Other Rep    | ID ≠ pending           | RFID_PENDING  | Ignore              |
| **RFID_PENDING** | 2s Timeout   | -                      | INACTIVE      | Release             |
|               |                 |                        |               |                     |
| **RFID_ACTIVE** | Matching Rep  | ID = active            | RFID_ACTIVE   | count++             |
| **RFID_ACTIVE** | Other Rep     | ID ≠ active            | RFID_ACTIVE   | Ignore              |
| **RFID_ACTIVE** | RFID Remove   | equipmentId = 0        | INACTIVE      | Release             |
| **RFID_ACTIVE** | 2s Timeout    | -                      | INACTIVE      | Release             |

## 🔑 KEY VARIABLES

```typescript
// State
stateRef.current               // 'INACTIVE' | 'BICEP_ACTIVE' | 'RFID_PENDING' | 'RFID_ACTIVE'
activeEquipmentIdRef.current   // 0=none, 1=Chest, 3=Lat, 5=Bicep
pendingRFIDRef.current         // RFID waiting for confirmation

// Deduplication
lastRepTimestampRef.current    // Last rep timestamp (ms)
lastRepLetterRef.current       // Last rep letter ('a', 'b', 'c')
REP_LOCKOUT_MS = 500           // Deduplication window

// Timers
rfidWaitTimerRef.current       // 2s wait for rep after RFID
inactivityTimerRef.current     // 2s of no reps
sessionTimerRef.current        // 10-minute hard limit
```

## 🎚️ EQUIPMENT MAPPING

```typescript
const EQUIPMENT_MAP = {
  1: { id: 'EQP001', name: 'Chest Press',  letter: 'a' },
  3: { id: 'EQP002', name: 'Lat Pulldown', letter: 'b' },
  5: { id: 'EQP003', name: 'Bicep Curl',   letter: 'c' }
};
```

## 📡 EVENT FORMATS

### RFID Events
```
equipmentId: 0  → RFID Removed
equipmentId: 1  → Chest Press detected
equipmentId: 3  → Lat Pulldown detected
equipmentId: 5  → (Bicep - no RFID, motion only)
```

### Rep Events
```
repData: "a1"   → Chest Press rep (ignore "1")
repData: "b2"   → Lat Pulldown rep (ignore "2")
repData: "c3"   → Bicep Curl rep (ignore "3")

⚠️ CRITICAL: Numeric suffix is IGNORED
Each notification = +1 increment
```

## 🛡️ DEDUPLICATION LOGIC

```typescript
// Block duplicate if:
// - Same letter AND
// - Within 500ms of last rep

if (
  repLetter === lastRepLetterRef.current &&
  (now - lastRepTimestampRef.current) < 500
) {
  return; // Duplicate blocked
}

// Update tracking
lastRepTimestampRef.current = now;
lastRepLetterRef.current = repLetter;
```

## ⏱️ TIMER RULES

### Timer Types
```
rfidWaitTimer      → Only in RFID_PENDING (2s)
inactivityTimer    → In BICEP_ACTIVE or RFID_ACTIVE (2s)
sessionTimer       → In BICEP_ACTIVE or RFID_ACTIVE (10min)
```

### Clear Rules
```
✅ ALWAYS clear ALL timers before state transition
✅ Restart inactivity timer after each rep
✅ Session timer runs continuously (10min max)
```

## 🐛 TROUBLESHOOTING

### Problem: Reps not counting
**Check:** Deduplication blocking legitimate reps
**Console:** `⚠️ Duplicate rep blocked (XXXms < 500ms)`
**Fix:** Reduce `REP_LOCKOUT_MS` or wait longer between reps

### Problem: Wrong equipment incremented
**Check:** Equipment validation failing
**Console:** `⚠️ [State]: [Equipment] rep ignored`
**Verify:** Rep letter matches active equipment

### Problem: RFID ignored
**Check:** State is BICEP_ACTIVE (bicep has priority)
**Console:** `⚠️ BICEP_ACTIVE: RFID ignored (bicep has priority)`
**Fix:** Wait for bicep session to timeout (2s)

### Problem: State stuck
**Check:** Timers not firing
**Console:** Look for `⏱️` timer logs
**Fix:** Check timer start/clear logic

## 📝 CONSOLE LOG PATTERNS

### Normal Operation
```
📡 BLE Rep: c1 | State: INACTIVE | Active: 0
  🔍 Rep: 'c' → Bicep Curl (ID: 5)
  🏋️ INACTIVE → BICEP_ACTIVE (bicep rep detected)
  ✓ Bicep Curl locked with 1 rep
```

### Deduplication
```
📡 BLE Rep: c2 | State: BICEP_ACTIVE | Active: 5
  ⚠️ Duplicate rep blocked (250ms < 500ms lockout)
```

### Priority Override
```
📡 BLE RFID: 1 | State: BICEP_ACTIVE | Active: 5
  ⚠️ BICEP_ACTIVE: Chest Press RFID ignored (bicep has priority)
```

### Equipment Mismatch
```
📡 BLE Rep: a1 | State: BICEP_ACTIVE | Active: 5
  🔍 Rep: 'a' → Chest Press (ID: 1)
  ⚠️ BICEP_ACTIVE: Chest Press rep ignored (bicep has priority)
```

## ✅ SUCCESS CRITERIA CHECKLIST

- [x] 1 physical rep = 1 UI increment
- [x] Bicep reps never count as Lat Pulldown
- [x] RFID always detected after inactivity
- [x] No infinite loops
- [x] Stable demo-ready behavior

## 🚦 STATE FLOW EXAMPLES

### Example 1: Bicep Session
```
State: INACTIVE
Event: Bicep rep "c1"
  → BICEP_ACTIVE, count=1, start timers

Event: Bicep rep "c2"
  → count=2, restart inactivity timer

Event: 2s timeout
  → INACTIVE, release equipment
```

### Example 2: RFID Equipment
```
State: INACTIVE
Event: RFID 1 (Chest)
  → RFID_PENDING, wait 2s

Event: Chest rep "a1"
  → RFID_ACTIVE, count=1, start timers

Event: Chest rep "a2"
  → count=2, restart inactivity timer

Event: RFID removed (0)
  → INACTIVE, release equipment
```

### Example 3: Priority Override
```
State: INACTIVE
Event: RFID 3 (Lat Pulldown)
  → RFID_PENDING, wait 2s

Event: Bicep rep "c1" (before timeout)
  → BICEP_ACTIVE, count=1 (Bicep overrides!)
  → RFID forgotten

Event: RFID 3 again
  → Ignored (bicep has priority)
```

## 🔧 MAINTENANCE NOTES

### To Adjust Lockout Window
```typescript
const REP_LOCKOUT_MS = 500;  // Change to 300, 700, etc.
```

### To Change Timeout Durations
```typescript
// Inactivity timeout (currently 2s)
inactivityTimerRef.current = setTimeout(() => {
  transitionToInactive('2s inactivity');
}, 2000);  // Change to 3000 for 3s, etc.

// Session timeout (currently 10min)
sessionTimerRef.current = setTimeout(() => {
  transitionToInactive('10-minute timer expired');
}, 10 * 60 * 1000);  // Change to 15 * 60 * 1000 for 15min
```

### To Add New Equipment
```typescript
const EQUIPMENT_MAP = {
  1: { id: 'EQP001', name: 'Chest Press',  letter: 'a' },
  3: { id: 'EQP002', name: 'Lat Pulldown', letter: 'b' },
  5: { id: 'EQP003', name: 'Bicep Curl',   letter: 'c' },
  7: { id: 'EQP004', name: 'New Equipment', letter: 'd' }  // Add here
};
```

---

**Quick Reference Version 1.0**  
**Last Updated**: December 27, 2025
