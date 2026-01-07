# SmartGym Priority-Based State Machine

## State Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                                                                             │
│                              PRIORITY ORDER                                 │
│                    REP DETECTION > RFID > INACTIVE                         │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘


                                   ┌──────────────┐
                                   │  INACTIVE    │
                                   │  (start)     │
                                   └──────────────┘
                                          │
                    ┌─────────────────────┼─────────────────────┐
                    │                     │                     │
        ┌───────────▼──────────┐ ┌────────▼────────┐   RFID     │
        │   BICEP REP ('c')    │ │   RFID EVENT    │   removed  │
        │   detected           │ │   (1 or 3)      │  (ignored) │
        └───────────┬──────────┘ └────────┬────────┘            │
                    │                     │                     │
                    │            ┌────────▼───────────┐          │
                    │            │  RFID_PENDING      │          │
                    │            │  (waiting 2s)      │          │
                    │            │  for matching rep  │          │
                    │            └────────┬───────────┘          │
                    │                     │                     │
                    │         ┌───────────┼───────────┐          │
                    │         │           │           │          │
                    │    Bicep Rep    Matching Rep  No Rep       │
                    │    ('c')        within 2s     in 2s        │
                    │         │           │           │          │
    ┌───────────────┴─────┐   │           │    ┌──────▼─────┐   │
    │  BICEP_ACTIVE       │   │     ┌─────▼─┐  │  INACTIVE  │◄──┘
    │                     │   │     │RFID_  │  │            │
    │  • 2s inactivity    │   └────►│ACTIVE │  │ (reset)    │
    │  • Each rep = +1    │         │       │  └────────────┘
    │  • 10m session timer│         │ • 2s  │
    │                     │         │ inact │
    └──────────┬──────────┘         │ • +1  │
               │                    │ • 10m │
      ┌────────▼────────┐           │ timer │
      │  INACTIVE       │           └───┬───┘
      │  (reset)        │               │
      └─────────────────┘               │
                                        │
                    ┌───────────────────┼───────────────────┐
                    │                   │                   │
                Different RFID        RFID              Same RFID
                within 2s           removed           redetected
                    │                   │                   │
                    │            ┌──────▼────────┐         │
                    │            │  INACTIVE     │◄────────┘
                    └───────────►│  (reset)      │
                                 └───────────────┘


═══════════════════════════════════════════════════════════════════════════════
```

## State Definitions

### 1️⃣ **INACTIVE** (Start State)
- **What**: System waiting for user input
- **Timers**: None
- **Events**:
  - `BICEP REP ('c')` → Go to **BICEP_ACTIVE**
  - `RFID (1 or 3)` → Go to **RFID_PENDING** (wait 2s for rep)

### 2️⃣ **BICEP_ACTIVE** (Motion-Triggered)
- **What**: User doing bicep curls
- **Entry**: When bicep rep detected from INACTIVE
- **Session**: 10-minute timer + auto-assign equipment
- **Rep Counting**: Each notification = +1 increment
- **Inactivity Timer**: 2 seconds
- **Events**:
  - `Bicep Rep ('c')` → Increment count, restart 2s timer
  - `Other Rep` → Ignored (bicep priority)
  - `RFID` → Ignored (bicep has priority)
  - `2s no reps` → Go to **INACTIVE**
  - `10m expired` → Go to **INACTIVE**

### 3️⃣ **RFID_PENDING** (Waiting for Confirmation)
- **What**: RFID card detected, waiting for matching exercise
- **Entry**: When RFID detected (1 or 3) from INACTIVE
- **Wait Timer**: 2 seconds
- **Events**:
  - `Matching Rep` → Go to **RFID_ACTIVE**, start session
  - `Bicep Rep ('c')` → Override to **BICEP_ACTIVE** (bicep priority)
  - `Different RFID` → Switch pending equipment, restart 2s
  - `RFID removed` → Go to **INACTIVE**
  - `2s expired` → Go to **INACTIVE**

### 4️⃣ **RFID_ACTIVE** (Equipment Session)
- **What**: User actively using RFID equipment
- **Entry**: When matching rep confirmed from RFID_PENDING
- **Session**: 10-minute timer + equipment assignment
- **Rep Counting**: Each notification = +1 increment
- **Inactivity Timer**: 2 seconds
- **Events**:
  - `Matching Rep` → Increment count, restart 2s timer
  - `Other Rep` → Ignored
  - `Bicep Rep` → Ignored (continue RFID session)
  - `Same RFID` → Restart 2s inactivity timer
  - `Different RFID` → Go to **RFID_PENDING**
  - `RFID removed` → Go to **INACTIVE**
  - `2s inactivity` → Go to **INACTIVE**
  - `10m expired` → Go to **INACTIVE**

---

## Priority Logic Explanation

```
PRIORITY ORDER: REP DETECTION > RFID EQUIPMENT > INACTIVE

Example Scenarios:
═══════════════════════════════════════════════════════════════════════════════

Scenario 1: Bicep Overrides RFID
─────────────────────────────────
User touches Chest Press RFID → RFID_PENDING (waiting 2s)
User starts bicep curls (within 2s) → BICEP_ACTIVE
Result: Bicep has priority, RFID ignored ✓


Scenario 2: Equipment Switching
─────────────────────────────────
Using Chest Press → RFID_ACTIVE
User moves to Lat Pulldown (new RFID) → RFID_PENDING
User does lat pull → RFID_ACTIVE (new equipment)
Result: Equipment switched successfully ✓


Scenario 3: Auto-Drop on Inactivity
─────────────────────────────────────
Using Bicep → BICEP_ACTIVE
No reps for 2 seconds → INACTIVE (reset)
Result: Session auto-dropped ✓


Scenario 4: RFID Confirmation Window
──────────────────────────────────────
Touch Chest Press RFID → RFID_PENDING
Wait 2 seconds without exercising → INACTIVE
Result: No false equipment assignment ✓
```

---

## Event Mapping

```
BLE INPUT → STATE TRANSITION

Rep Events (from Motion ML):
  'c1', 'c2', 'c3' (etc) → Bicep rep
    ├─ INACTIVE → BICEP_ACTIVE (start)
    ├─ BICEP_ACTIVE → increment
    ├─ RFID_PENDING + matching → RFID_ACTIVE
    └─ RFID_ACTIVE + matching → increment

RFID Events (from RFID sensor):
  ID=1 (Chest Press) → RFID detected
    ├─ INACTIVE → RFID_PENDING
    ├─ RFID_PENDING → restart timer
    └─ RFID_ACTIVE → switch to RFID_PENDING

  ID=3 (Lat Pulldown) → RFID detected
    ├─ INACTIVE → RFID_PENDING
    ├─ RFID_PENDING → restart timer
    └─ RFID_ACTIVE → switch to RFID_PENDING

  ID=0 (Removed) → RFID removed
    ├─ RFID_PENDING → INACTIVE
    ├─ RFID_ACTIVE → INACTIVE
    └─ BICEP_ACTIVE/INACTIVE → ignored
```

---

## Timers Summary

```
Timer Name              | Duration | Triggers When              | Resets When
───────────────────────┼──────────┼────────────────────────────┼─────────────────
Bicep Inactivity      │ 2 sec    │ No bicep reps             │ New bicep rep
RFID Wait             │ 2 sec    │ RFID pending              │ Rep confirms/removed
RFID Inactivity       │ 2 sec    │ No matching reps          │ New matching rep
Session               │ 10 min   │ Session starts            │ Never (expires)
───────────────────────┴──────────┴────────────────────────────┴─────────────────
```

---

## Console Log Examples

```javascript
// Bicep Start
📡 BLE Rep: c1 | State: INACTIVE | Equipment: 0
🏋️ INACTIVE → BICEP_ACTIVE (bicep rep detected)
✓ Bicep Curl session started with 1 rep

// Bicep Continue
📡 BLE Rep: c2 | State: BICEP_ACTIVE | Equipment: 5
🏋️ BICEP_ACTIVE: Incrementing bicep rep
✓ Bicep Curl rep count: 2

// RFID Detection
📡 BLE RFID: 1 | State: INACTIVE | Current: 0
🏷️ INACTIVE → RFID_PENDING (Chest Press detected, waiting for rep)

// RFID Confirmation
📡 BLE Rep: a1 | State: RFID_PENDING | Equipment: 0
✅ RFID_PENDING → RFID_ACTIVE (Chest Press rep confirmed)
✓ Chest Press session started with 1 rep

// RFID Inactivity
⏱️ RFID 2s inactivity
RFID_ACTIVE → INACTIVE (RFID 2s inactivity)
```

---

## Key Design Principles

✅ **Bicep Priority**: Motion always overrides RFID  
✅ **Confirmation Window**: RFID equipment requires rep within 2s  
✅ **Automatic Cleanup**: Sessions auto-drop after 2s inactivity or 10m timeout  
✅ **No State Pollution**: Equipment changes properly release previous equipment  
✅ **Incremental Counting**: Each rep notification = +1 (simpler than validation)  
✅ **Robust Transitions**: All edge cases handled (RFID removal, switching, timeouts)
