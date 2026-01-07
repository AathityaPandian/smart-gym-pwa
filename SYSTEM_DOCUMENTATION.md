# Smart Gym System - Complete Documentation
## Product Overview & Technical Guide

---

## 📋 PART 1 — HIGH-LEVEL EXPLANATION (NON-TECHNICAL)

### What This System Is

The Smart Gym System is an **automatic exercise tracking and equipment management system** for gyms. It uses small electronic devices and artificial intelligence to automatically count your exercise repetitions and manage who is using which equipment - all without requiring you to manually input anything.

Think of it like a "smart assistant" for gym equipment that:
- Knows when someone starts using a machine
- Automatically counts how many repetitions they complete
- Shows this information on a large TV screen or tablet
- Prevents double-booking of equipment
- Manages waiting queues for popular machines

### Why It Is Used in a Gym

**Problems it solves:**

1. **Manual Rep Counting is Distracting** - Athletes lose focus counting their own reps. This system counts for them using motion sensors.

2. **Equipment Availability Confusion** - People waste time checking if a machine is free. The system shows real-time availability on screens.

3. **Unfair Equipment Access** - Without a queue system, stronger people might dominate equipment. This creates a fair first-come-first-served system.

4. **Lost Workout Data** - People forget how many sets/reps they did. This system remembers and displays it.

5. **Gym Staff Workload** - Staff don't need to monitor equipment or resolve disputes about who's next.

### What Happens When...

#### **1. No one is using equipment**
- The equipment card on the screen shows **"Available"** in green
- The small device attached to the equipment is quietly scanning for user ID cards
- Nothing is being recorded or tracked

#### **2. A person taps their RFID card**
- The scanner reads the card instantly (like a hotel room key)
- The screen updates to show **"In Use: [Person's Name]"**
- A 10-minute timer starts
- The equipment is now "locked" to that person - preventing others from accidentally using it
- The system starts watching for movement

#### **3. A person starts exercising**
- Motion sensors detect the up-and-down or push-pull movements
- Artificial intelligence analyzes the motion pattern
- Each valid repetition makes a number on the screen go up: **1... 2... 3...**
- The number updates in real-time with a slight animation for visual feedback
- The person can see their count without losing focus on their form

#### **4. A person stops exercising**
- If they just rest briefly (under 5 seconds with card still present), nothing happens
- If they walk away and take their card (2 seconds without motion), the equipment automatically releases
- Their final rep count stays on screen briefly as a summary
- The equipment shows "Available" again for the next person
- If someone was waiting in queue, they get automatically assigned

---

## 🔧 PART 2 — SYSTEM COMPONENTS (CLEAR SEPARATION)

### Component 1: Arduino Device (The "Sensor Box")

**Physical Device:** Arduino Nano 33 BLE Sense (small computer board the size of a USB stick)

**What sensors it uses:**
1. **RFID Scanner (MFRC522)** - Reads user identification cards (like hotel key cards)
2. **Motion Sensor (BMI270 IMU)** - Detects acceleration and movement in 3D space
3. **Bluetooth Radio** - Sends wireless signals to the website

**What data it sends:**
- **Equipment ID signals**: "User card detected on Chest Press (ID=1)" or "Card removed (ID=0)"
- **Rep detection signals**: "Movement detected and classified as valid rep: a5" 
  - Letter (a, b, c) identifies which exercise
  - Number (5) is just Arduino's internal counter for debugging

**What decisions it does NOT make:**
- ❌ Does NOT decide when to lock equipment
- ❌ Does NOT track session timers
- ❌ Does NOT manage user permissions
- ❌ Does NOT store workout history
- ❌ Does NOT decide when to release equipment

**Its job:** Simply report what it sees - like a security camera that says "I see motion" but doesn't decide what to do about it.

---

### Component 2: Bluetooth (BLE) - The "Wireless Messenger"

**What information flows through BLE:**
1. **Equipment Status Messages** (Byte value)
   - `0` = Card removed / no equipment detected
   - `1` = Chest Press card detected
   - `3` = Lat Pulldown card detected
   - `5` = Bicep Curl motion detected (no card)

2. **Rep Count Messages** (String value)
   - `"a5"` = Chest Press rep detected
   - `"b12"` = Lat Pulldown rep detected  
   - `"c3"` = Bicep Curl rep detected

**How often data is sent:**
- RFID heartbeats: Every 2 seconds while card is present (keeps connection alive)
- Rep notifications: Immediately when detected (with 500ms minimum gap to prevent duplicates)
- Equipment changes: Immediately when card detected or removed

**What triggers BLE events:**
- Card placed on scanner → Sends equipment ID
- Card removed from scanner → Sends ID=0
- Valid exercise motion detected by AI → Sends rep letter+number
- Background heartbeat → Sends equipment ID again every 2 seconds

**Throttling (Rate Limiting):**
- RFID notifications: Maximum one every 52 milliseconds
- Rep notifications: Maximum one every 55 milliseconds
- These different rates prevent one type of message from blocking the other

---

### Component 3: Web Dashboard (The "Brain")

**Why it owns the logic:**

The Arduino is just a "dumb sensor" that reports what it sees. The website makes ALL the important decisions because:
- Websites can handle complex logic better than tiny Arduino chips
- Users can see visual feedback immediately
- Easy to update rules without reprogramming hardware
- Can coordinate multiple pieces of equipment
- Can store user data in the cloud

**How it tracks equipment state:**

The website uses a **state machine** with these conditions:
- `activeEquipmentIdRef` = Which equipment number is currently locked (or `null` if none)
- `rfidPresentRef` = Is the user's card currently on the scanner? (true/false)
- `lastRepTimeRef` = Timestamp of the last movement detected
- `repCountRef` = Current repetition count for this session

**How it handles inactivity:**

Every **500 milliseconds** (half a second), the website checks:
```
Is anyone using equipment? 
  ↓ YES
Has too much time passed since last activity?
  ↓ YES (5 seconds with card, 2 seconds without)
→ RELEASE EQUIPMENT
```

**Two timeout rules:**
1. **With RFID card present:** 5-second timeout (generous rest time between sets)
2. **Without RFID card:** 2-second timeout (quick release for abandoned equipment)

**Why different timeouts?**
- If your card is still on the scanner, you're probably resting → give more time
- If your card is gone, you likely walked away → release quickly for others

---

### Component 4: Database (Firebase) - The "Memory"

**What data is stored:**

For each piece of equipment (EQP001, EQP002, EQP003):
```
{
  name: "Chest Press",
  currentUser: "John Doe" or null,
  timerStart: 1704225600000 (milliseconds timestamp),
  timerEnd: 1704226200000 (10 minutes later),
  repCount: 15,
  lastRepTimestamp: 1704225650000,
  reservedQueue: ["Jane Smith", "Bob Wilson"]
}
```

**When it is updated:**
- User locks equipment → Write user name, start timer
- Rep detected → Update repCount +1
- Equipment released → Clear currentUser, timers (keep repCount for display)
- Queue changes → Update reservedQueue array

**Why it is the "source of truth":**
- Multiple screens can show the same data simultaneously
- If website refreshes, data persists
- Prevents conflicts when multiple users interact
- Historical data can be analyzed later
- Admin dashboard can view all gym activity

---

## 📍 PART 3 — STEP-BY-STEP EVENT FLOW

### **Step 1: Idle State (Equipment Available)**
- Arduino RFID scanner continuously checks for cards every few milliseconds
- Motion sensor is active but not triggering anything
- Website shows equipment card with green "Available" status
- Database has `currentUser: null`
- No timers are running

### **Step 2: RFID Detected**
- Arduino detects card UID (unique ID like 0x59ABF705)
- Arduino matches UID to equipment ID (Chest Press = 1)
- Arduino sends BLE notification: `equipmentChar = 1`
- Website receives notification
- Website checks: "Is any equipment already active?"
  - If NO → Proceed to Step 3
  - If YES → Check if same equipment (heartbeat) or different (force switch)

### **Step 3: Equipment Locked**
- Website calls `lockEquipment(1, 0)` function
- Website updates state:
  - `activeEquipmentIdRef.current = 1`
  - `repCountRef.current = 0`
  - `lastRepTimeRef.current = NOW`
- Website writes to Firebase:
  ```
  EQP001: {
    currentUser: "John Doe",
    timerStart: [current time],
    timerEnd: [current time + 10 minutes],
    repCount: 0
  }
  ```
- Screen updates: "In Use: John Doe" with countdown timer
- 10-minute hard limit timer starts

### **Step 4: Rep Detected**
- User performs chest press movement
- Arduino motion sensor reads: X=0.5g, Y=1.2g, Z=-0.3g
- Arduino collects 250 samples over 5 seconds (EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE)
- Arduino runs Edge Impulse machine learning model
- ML model returns: "chest_press" with 87% confidence
- Arduino determines equipment letter: 'a' (from last seen RFID)
- Arduino sends BLE notification: `repChar = "a1"`

### **Step 5: Rep Counted**
- Website receives `"a1"` notification
- Website extracts letter 'a' → Maps to Chest Press (ID=1)
- Website checks: "Is Chest Press currently active?"
  - If YES → Proceed
  - If NO → Lock equipment first with 1 rep
- Website increments counter: `repCountRef.current++` (now = 1)
- Website updates `lastRepTimeRef.current = NOW`
- Website queues Firebase write: `EQP001.repCount = 1`
- Screen animates number change: **0 → 1** with green flash
- Inactivity timer resets (fresh 5-second window)

### **Step 6: Inactivity Detected**
- Every 500ms, website checks: `NOW - lastRepTimeRef.current`
- Scenario A: User resting with card still on scanner
  - Time elapsed: 3 seconds → OK (under 5-second limit)
- Scenario B: User walks away, card removed
  - Arduino sends: `equipmentChar = 0`
  - Website sets: `rfidPresentRef.current = false`
  - Timeout changes from 5s → 2s
  - 2.5 seconds pass with no activity → TIMEOUT

### **Step 7: Equipment Released**
- Website calls `dropEquipment("2s inactivity")`
- Website clears state:
  - `activeEquipmentIdRef.current = null`
  - `rfidPresentRef.current = false`
  - Rep count preserved for display
- Website updates Firebase:
  ```
  EQP001: {
    currentUser: null,
    timerStart: null,
    timerEnd: null,
    repCount: 15 (preserved, not reset)
  }
  ```
- 10-minute timer cancelled
- Screen shows: "Available" + last session's rep count fades out
- If someone is in queue, they're automatically assigned

### **Step 8: Ready for Next User**
- System returns to Step 1 (Idle State)
- Arduino continues scanning for next card
- Motion sensor ready for next rep detection
- Website listening for BLE notifications
- Firebase shows equipment available

---

## 🔄 PART 4 — STATE MACHINE EXPLANATION

The system doesn't use explicit state names like "INACTIVE" or "ACTIVE" - instead, it uses **condition-based logic**. Here's how the states work:

### State: INACTIVE (No Equipment in Use)
**Condition:** `activeEquipmentIdRef.current === null`

**Visual:** Equipment card shows "Available" in green

**What triggers entry:**
- System starts up
- User releases equipment
- Timeout expires
- Manual disconnect

**What happens in this state:**
- Arduino continuously scans for RFID cards
- Motion sensor detects movements but doesn't count them yet
- Website shows all equipment as available
- Inactivity checker runs but does nothing (no active equipment)

**Transition OUT:**
- RFID card detected → Go to RFID_ACTIVE
- OR rep detected for motion-only equipment → Go to ACTIVE

---

### State: RFID_ACTIVE (Card Scanned, Waiting for First Rep)
**Condition:** `activeEquipmentIdRef.current !== null` AND `repCountRef.current === 0`

**Visual:** "In Use: [Name]" shown, timer counting down, rep counter shows 0

**What triggers entry:**
- RFID card detected while system was INACTIVE
- User assigned equipment but hasn't started exercising yet

**What happens in this state:**
- Equipment locked to user in Firebase
- 10-minute session timer started
- 5-second inactivity timeout active (generous because card is present)
- Motion sensor watching for first rep
- 3-second RFID validation window started (for rep-first scenarios)

**Transition OUT:**
- First rep detected → Go to ACTIVE (rep counter becomes 1)
- Card removed for >2 seconds → Go to INACTIVE
- 5 seconds with no activity and card removed → Go to INACTIVE
- 10-minute limit reached → Go to INACTIVE

**Special case - Rep-First Scenario:**
If a rep is detected BEFORE card scan (motion-only equipment or ML misdetection):
- System locks equipment based on rep letter
- Enters ACTIVE with `repCount = 1` 
- Opens 3-second window to accept matching RFID card
- If matching card detected within 3s → Validates session
- If no card detected → Motion-only equipment session continues

---

### State: ACTIVE (Exercising with Rep Count > 0)
**Condition:** `activeEquipmentIdRef.current !== null` AND `repCountRef.current > 0`

**Visual:** Large green box showing growing rep count (1, 2, 3...)

**What triggers entry:**
- First rep detected while in RFID_ACTIVE state
- Rep detected while system was INACTIVE (rep-first path)

**What happens in this state:**
- Each rep increments counter: `repCountRef.current++`
- Each rep resets inactivity timer: `lastRepTimeRef.current = NOW`
- Rep count synced to Firebase after each increment
- Screen animates number changes with green flash
- Adaptive timeout active (5s with card, 2s without)

**Why rep events have higher priority than RFID:**
- Exercise motion is the PRIMARY activity
- RFID is just for identification and validation
- Once exercising, reps matter more than card presence
- Example: If card falls off during set, reps should still count

**Transition OUT:**
- Timeout expires (5s with card / 2s without) → Go to RELEASED
- 10-minute limit reached → Go to RELEASED
- User manually finishes → Go to RELEASED

---

### State: RELEASED (Cleanup After Session Ends)
**Condition:** Transitional state (briefly between ACTIVE and INACTIVE)

**Visual:** Rep count displayed briefly before fading to "Available"

**What triggers entry:**
- Inactivity timeout expired
- 10-minute session limit reached
- User manually clicked "Finish"
- Bluetooth disconnected

**What happens in this state:**
- Rep count preserved in local state for display: `repCountRef.current` NOT reset
- Firebase updated: `currentUser = null`, timers cleared
- All timers cancelled (session timer, validation window)
- State variables cleared: `activeEquipmentIdRef.current = null`
- If queue has next user → Automatically assign them

**Transition OUT:**
- Immediately transitions to INACTIVE
- System ready for next user

---

### How Inactivity Causes Release

**The 500ms Checker Loop:**
```
Every 500 milliseconds:
  ├─ Is equipment active? (activeEquipmentIdRef !== null)
  │  ├─ YES → Check timeout
  │  │  ├─ Is RFID present? (rfidPresentRef === true)
  │  │  │  ├─ YES → Use 5-second timeout
  │  │  │  └─ NO → Use 2-second timeout
  │  │  ├─ Time since last rep: (NOW - lastRepTimeRef)
  │  │  ├─ Is time > timeout threshold?
  │  │  │  ├─ YES → Call dropEquipment("inactivity")
  │  │  │  │       → Transition to RELEASED → INACTIVE
  │  │  │  └─ NO → Keep waiting
  │  └─ NO → Do nothing (system idle)
  └─ Continue loop
```

**Why reps reset the timer:**
- Each rep updates `lastRepTimeRef.current = Date.now()`
- This extends the timeout window by another 5 seconds
- Allows continuous exercise without interruption
- Resting between reps is okay (up to 5 seconds with card)

---

## 📊 PART 5 — FLOWCHART VISUALS (TEXT DESCRIPTIONS)

### Diagram 1: System Architecture

**How to draw this in draw.io / PowerPoint:**

```
┌─────────────────────────────────────────────────────────────────┐
│                         HARDWARE LAYER                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐    │
│  │ RFID Scanner │    │ Motion Sensor│    │ BLE Radio    │    │
│  │  (MFRC522)   │    │  (BMI270)    │    │ (Built-in)   │    │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘    │
│         │                   │                   │             │
│         └───────────┬───────┴───────────────────┘             │
│                     │                                         │
│         ┌───────────▼───────────┐                             │
│         │   Arduino Nano 33     │                             │
│         │   BLE Sense Rev2      │                             │
│         │                       │                             │
│         │  • Edge Impulse ML    │                             │
│         │  • Stateless Design   │                             │
│         │  • Event Emitter      │                             │
│         └───────────┬───────────┘                             │
│                     │                                         │
└─────────────────────┼─────────────────────────────────────────┘
                      │ Bluetooth Low Energy
                      │ (19b10000-xxx UUID)
┌─────────────────────▼─────────────────────────────────────────┐
│                    COMMUNICATION LAYER                         │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  ┌──────────────────────────────────────────────────────┐    │
│  │           BLE Characteristics (2 channels)            │    │
│  ├───────────────────┬──────────────────────────────────┤    │
│  │ equipmentChar     │  repChar                         │    │
│  │ (Byte)            │  (String)                        │    │
│  │ Values: 0,1,3,5   │  Format: "a5", "b12", "c3"      │    │
│  └───────────────────┴──────────────────────────────────┘    │
│                                                                │
└────────────────────────┬───────────────────────────────────────┘
                         │ Web Bluetooth API
┌────────────────────────▼───────────────────────────────────────┐
│                        WEB APP LAYER                           │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  ┌──────────────────────────────────────────────────────┐    │
│  │        Dashboard.tsx (State Machine Logic)            │    │
│  │                                                        │    │
│  │  • Equipment lock/unlock decisions                    │    │
│  │  • Adaptive timeout (5s/2s)                           │    │
│  │  • Rep counting logic                                 │    │
│  │  • Inactivity checker (500ms loop)                    │    │
│  │  • 10-minute session timer                            │    │
│  │  • Cross-equipment switching                          │    │
│  └────────────┬───────────────────────────────────────────┘    │
│               │                                                │
│  ┌────────────▼───────────────────────────────────────┐       │
│  │         SmartGymBLE.tsx (BLE Handler)              │       │
│  │                                                     │       │
│  │  • Connection management                           │       │
│  │  • Notification subscriptions                      │       │
│  │  • Error recovery                                  │       │
│  │  • Disconnect handling                             │       │
│  └────────────┬────────────────────────────────────────┘       │
│               │                                                │
└───────────────┼────────────────────────────────────────────────┘
                │ Firebase SDK
┌───────────────▼────────────────────────────────────────────────┐
│                      DATABASE LAYER                            │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  ┌──────────────────────────────────────────────────────┐    │
│  │          Firebase Realtime Database                   │    │
│  │                                                        │    │
│  │  /equipments                                          │    │
│  │    ├─ EQP001 (Chest Press)                           │    │
│  │    │   ├─ currentUser: "John"                        │    │
│  │    │   ├─ repCount: 15                               │    │
│  │    │   ├─ timerStart: 1704225600000                  │    │
│  │    │   └─ timerEnd: 1704226200000                    │    │
│  │    ├─ EQP002 (Lat Pulldown)                          │    │
│  │    └─ EQP003 (Bicep Curl)                            │    │
│  └────────────┬───────────────────────────────────────────┘    │
│               │                                                │
└───────────────┼────────────────────────────────────────────────┘
                │ Real-time Sync
┌───────────────▼────────────────────────────────────────────────┐
│                         UI LAYER                               │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  ┌──────────────────┐  ┌──────────────────┐                  │
│  │ Equipment Cards  │  │ Rep Counting     │                  │
│  │                  │  │ Dashboard        │                  │
│  │ • Availability   │  │                  │                  │
│  │ • Current user   │  │ • Large counter  │                  │
│  │ • Timer display  │  │ • Animated +1    │                  │
│  │ • Queue status   │  │ • AI badge       │                  │
│  └──────────────────┘  └──────────────────┘                  │
│                                                                │
└────────────────────────────────────────────────────────────────┘

Legend:
  ─── Data flow direction (top to bottom)
  ┌─┐ Component boxes
  •   Feature bullets
```

**Colors to use:**
- Hardware Layer: Blue background
- Communication Layer: Purple background
- Web App Layer: Green background
- Database Layer: Orange background
- UI Layer: Cyan background
- Arrows: Black with directional indicators

---

### Diagram 2: State Machine Flowchart

**How to draw this:**

```
                    ┌─────────────────┐
                    │   SYSTEM START  │
                    └────────┬────────┘
                             │
                             ▼
        ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
        ┃         STATE: INACTIVE            ┃
        ┃  • activeEquipmentIdRef = null     ┃
        ┃  • No timers running               ┃
        ┃  • UI shows "Available"            ┃
        ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
                  │                    │
           RFID   │                    │   Rep Detected
          Detected│                    │   (Motion-only
                  │                    │    equipment)
                  ▼                    ▼
    ┏━━━━━━━━━━━━━━━━━━━━━┓   ┏━━━━━━━━━━━━━━━━━━━━━┓
    ┃  STATE: RFID_ACTIVE  ┃   ┃   STATE: ACTIVE     ┃
    ┃  • Equipment locked  ┃   ┃   • Equipment locked┃
    ┃  • repCount = 0      ┃   ┃   • repCount ≥ 1    ┃
    ┃  • Waiting for reps  ┃   ┃   • Counting reps   ┃
    ┃  • 5s timeout        ┃   ┃   • 5s/2s timeout   ┃
    ┃  • 10min hard limit  ┃   ┃   • 10min hard limit┃
    ┗━━━━━━━━━━━━━━━━━━━━━┛   ┗━━━━━━━━━━━━━━━━━━━━━┛
              │                           │
        First │                     Each │
        Rep   │                     Rep  │
              ▼                           │
    ┏━━━━━━━━━━━━━━━━━━━━━┓             │
    ┃   STATE: ACTIVE     ┃             │
    ┃   • repCount ≥ 1    ┃◄────────────┘
    ┃   • Counting reps   ┃   Rep Counter
    ┃   • Timer resets    ┃   Increments
    ┃   • 5s/2s timeout   ┃
    ┗━━━━━━━━━━━━━━━━━━━━━┛
              │
              │  ANY OF:
              │  • Timeout (5s/2s)
              │  • 10min limit
              │  • Manual finish
              │  • BLE disconnect
              ▼
    ┏━━━━━━━━━━━━━━━━━━━━━┓
    ┃  STATE: RELEASED    ┃
    ┃  • Clear timers     ┃
    ┃  • Preserve repCount┃
    ┃  • Update Firebase  ┃
    ┃  • Assign next user?┃
    ┗━━━━━━━━━━━━━━━━━━━━━┛
              │
              │ Cleanup
              │ Complete
              ▼
        Back to INACTIVE

PRIORITY RULES:
═══════════════════════════════════════════
When ACTIVE:
  1. Rep events → Reset timer (highest priority)
  2. RFID removal → Change timeout (5s → 2s)
  3. Timeout check → Release equipment
  4. 10min limit → Force release

When INACTIVE:
  1. RFID → Lock equipment immediately
  2. Rep → Lock + count (rep-first path)

Cross-Equipment Switch:
  • Different RFID while ACTIVE → Force switch
  • Drops current, locks new (handles ML errors)
```

**Box styling:**
- State boxes: Rounded rectangles with double borders (━)
- Arrows: Solid lines with ▼ arrows
- Labels on arrows: Italicized trigger conditions
- Different colors for each state (green=active, yellow=inactive, red=released)

---

### Diagram 3: Inactivity Detection Loop

**How to draw this:**

```
    ┌─────────────────────────────────────────┐
    │    500ms Interval Timer (Always runs)   │
    └────────────────┬────────────────────────┘
                     │
                     ▼
         ┌───────────────────────┐
         │ Check: Is equipment   │
         │ currently active?     │
         │ (activeEquipmentIdRef)│
         └───────┬───────────────┘
                 │
        ┌────────┴────────┐
        │                 │
      NO│               YES│
        │                 │
        ▼                 ▼
    ┌───────┐    ┌────────────────────┐
    │ Skip  │    │ Check: RFID present?│
    │ (Idle)│    │ (rfidPresentRef)   │
    └───┬───┘    └────────┬───────────┘
        │                 │
        │        ┌────────┴────────┐
        │      YES│              NO│
        │        │                 │
        │        ▼                 ▼
        │  ┌──────────┐      ┌──────────┐
        │  │ Timeout: │      │ Timeout: │
        │  │ 5 seconds│      │ 2 seconds│
        │  └────┬─────┘      └────┬─────┘
        │       │                 │
        │       └────────┬────────┘
        │                │
        │                ▼
        │    ┌────────────────────────┐
        │    │ Calculate time since   │
        │    │ last activity:         │
        │    │ NOW - lastRepTimeRef   │
        │    └────────────┬───────────┘
        │                 │
        │        ┌────────┴────────┐
        │        │                 │
        │  Time  │           Time  │
        │  < limit│         > limit│
        │        │                 │
        │        ▼                 ▼
        │   ┌─────────┐      ┌──────────────┐
        │   │ Continue│      │ TIMEOUT!     │
        │   │ waiting │      │ dropEquipment│
        │   └────┬────┘      └──────┬───────┘
        │        │                  │
        │        │                  ▼
        │        │           ┌──────────────┐
        │        │           │ Clear state: │
        │        │           │ • activeId=null│
        │        │           │ • rfidFlag=false│
        │        │           │ • lastRep=0  │
        │        │           └──────┬───────┘
        │        │                  │
        │        │                  ▼
        │        │           ┌──────────────┐
        │        │           │ Update DB:   │
        │        │           │ currentUser=null│
        │        │           │ timers=null  │
        │        │           └──────┬───────┘
        │        │                  │
        │        │                  ▼
        │        │           ┌──────────────┐
        │        │           │ UI: Show     │
        │        │           │ "Available"  │
        │        │           └──────────────┘
        │        │
        └────────┴──────────────────┐
                 │                  │
                 ▼                  │
          ┌──────────┐              │
          │ Wait     │              │
          │ 500ms    │◄─────────────┘
          └────┬─────┘
               │
               └──────► Loop continues forever

REP EVENTS RESET THE TIMER:
══════════════════════════════════════════
When rep detected:
  1. Increment repCount
  2. Update lastRepTimeRef = NOW  ← Resets timer!
  3. Timer starts counting from 0 again
  4. User gets fresh 5-second window

This allows continuous exercise without interruption
```

**Flowchart elements:**
- Diamond shapes: Decision points (YES/NO)
- Rectangles: Process steps
- Rounded rectangles: Actions/functions
- Arrows: Flow direction
- Colors: Green path = continue, Red path = timeout, Yellow = decision

---

### Diagram 4: Rep Counting Flow (ML Pipeline)

**How to draw this:**

```
┌─────────────────────────────────────────────────────────────┐
│                    USER PERFORMS MOTION                     │
│                    (Push, Pull, Curl)                       │
└──────────────────────────┬──────────────────────────────────┘
                           │
                           ▼
┌───────────────────────────────────────────────────────────────┐
│                  STEP 1: MOTION DETECTION                     │
├───────────────────────────────────────────────────────────────┤
│  Arduino IMU (BMI270) Sensor:                                │
│  • Reads acceleration: X, Y, Z axes                          │
│  • Sampling rate: 62.5 Hz (every 16ms)                       │
│  • Converts to m/s² units                                    │
│  • Checks threshold: motion > 2.3g?                          │
│  • If YES → Trigger ML pipeline                              │
└──────────────────────────┬────────────────────────────────────┘
                           │ Motion > 2.3g
                           ▼
┌───────────────────────────────────────────────────────────────┐
│              STEP 2: DATA COLLECTION (5 seconds)              │
├───────────────────────────────────────────────────────────────┤
│  Collect full exercise sample:                               │
│  • 250 data points (EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE)      │
│  • 3 values per point (X, Y, Z)                              │
│  • Duration: ~5 seconds                                      │
│  • Buffer fills sequentially: [x1,y1,z1, x2,y2,z2, ...]    │
│  • BLE.poll() called every 15 samples (keep connection)     │
│  • Missing samples: Copy previous or use default            │
└──────────────────────────┬────────────────────────────────────┘
                           │ Buffer full (750 values)
                           ▼
┌───────────────────────────────────────────────────────────────┐
│          STEP 3: MACHINE LEARNING INFERENCE                   │
├───────────────────────────────────────────────────────────────┤
│  Edge Impulse TinyML Model:                                  │
│  • Input: 750-value float array                              │
│  • Preprocessing: Normalize with means/std_devs              │
│  • Neural network: Trained on exercise patterns              │
│  • Output classes:                                           │
│    - chest_press (pushing motion)                            │
│    - lat_pulldown (pulling down)                             │
│    - bicep_curl (curling up)                                 │
│    - idle (no exercise)                                      │
│    - noise (random movement)                                 │
│  • Confidence scores: 0.0 to 1.0 for each class             │
└──────────────────────────┬────────────────────────────────────┘
                           │ Inference complete (~200ms)
                           ▼
┌───────────────────────────────────────────────────────────────┐
│             STEP 4: CLASSIFICATION DECISION                   │
├───────────────────────────────────────────────────────────────┤
│  Find highest confidence class:                              │
│  • chest_press: 87% ✓ (highest)                             │
│  • bicep_curl: 8%                                            │
│  • idle: 3%                                                  │
│  • lat_pulldown: 2%                                          │
│                                                               │
│  Validation:                                                  │
│  • Is max confidence > 50%? YES → Valid rep                  │
│  • Is class "idle" or "noise"? NO → Valid rep               │
│  • Decision: REP DETECTED ✓                                  │
└──────────────────────────┬────────────────────────────────────┘
                           │ Valid rep confirmed
                           ▼
┌───────────────────────────────────────────────────────────────┐
│            STEP 5: EQUIPMENT LETTER DETERMINATION             │
├───────────────────────────────────────────────────────────────┤
│  Check last RFID seen (tracking.lastRFIDSeen):               │
│  • If ID=1 → letter='a' (Chest Press)                       │
│  • If ID=3 → letter='b' (Lat Pulldown)                      │
│  • If ID=0 → letter='c' (Bicep Curl, motion-only)           │
│                                                               │
│  Increment counter: tracking.repCounter++                     │
│  • This number is Arduino's internal debug counter           │
│  • Website IGNORES this number                               │
└──────────────────────────┬────────────────────────────────────┘
                           │ Format: "a5"
                           ▼
┌───────────────────────────────────────────────────────────────┐
│              STEP 6: BLE NOTIFICATION SEND                    │
├───────────────────────────────────────────────────────────────┤
│  Check throttle: lastRepNotify > 55ms ago?                   │
│  • If YES → Send notification                                │
│  • If NO → Skip (prevent duplicate)                          │
│                                                               │
│  Send via BLE:                                                │
│  • Characteristic: repChar (UUID: 19b10002...)              │
│  • Value: "a5" (string)                                      │
│  • Format: letter + number                                   │
│  • Call BLE.poll() after send                                │
└──────────────────────────┬────────────────────────────────────┘
                           │ BLE transmission (~5ms)
                           ▼
┌───────────────────────────────────────────────────────────────┐
│               STEP 7: WEBSITE RECEIVES DATA                   │
├───────────────────────────────────────────────────────────────┤
│  handleRepNotification() triggered:                           │
│  • Decode BLE bytes to string: "a5"                          │
│  • Extract letter: 'a'                                       │
│  • Ignore number: 5 (Arduino internal)                       │
│  • Map letter to equipment:                                  │
│    'a' → Chest Press (ID=1, EQP001)                         │
└──────────────────────────┬────────────────────────────────────┘
                           │ Parsed equipment ID
                           ▼
┌───────────────────────────────────────────────────────────────┐
│             STEP 8: WEBSITE VALIDATION LOGIC                  │
├───────────────────────────────────────────────────────────────┤
│  handleRepData() checks:                                      │
│  • Is Chest Press currently active? (activeEquipmentIdRef)   │
│    - If NO → Lock equipment with repCount=1                  │
│    - If YES → Check if same equipment                        │
│  • Is different equipment active?                            │
│    - Ignore rep (wrong equipment)                            │
│  • Is same equipment active?                                 │
│    - Proceed to increment                                    │
└──────────────────────────┬────────────────────────────────────┘
                           │ Validation passed
                           ▼
┌───────────────────────────────────────────────────────────────┐
│               STEP 9: INCREMENT REP COUNT                     │
├───────────────────────────────────────────────────────────────┤
│  Local state update:                                          │
│  • repCountRef.current++                                     │
│  • lastRepTimeRef.current = Date.now()                       │
│  • Inactivity timer RESET (fresh 5-second window)            │
│                                                               │
│  Queued Firebase update:                                      │
│  • EQP001.repCount = 15                                      │
│  • EQP001.lastRepTimestamp = [now]                           │
│  • Queue prevents race conditions                            │
└──────────────────────────┬────────────────────────────────────┘
                           │ Database syncing
                           ▼
┌───────────────────────────────────────────────────────────────┐
│                  STEP 10: UI UPDATE                           │
├───────────────────────────────────────────────────────────────┤
│  Screen animation:                                            │
│  • Rep counter animates: 14 → 15                             │
│  • Green flash effect (scale 1.3 → 1.0)                      │
│  • Color transition: #10b981 → #4ade80                       │
│  • Duration: 300ms                                            │
│  • Sound: Optional beep/vibration                            │
│                                                               │
│  User sees immediate feedback without looking away!           │
└───────────────────────────────────────────────────────────────┘
                           │
                           ▼
                  USER CONTINUES EXERCISE
                  (Return to Step 1)

TIMING BREAKDOWN:
═══════════════════════════════════════════
• Motion detection: ~1ms
• Data collection: 5000ms (5 seconds)
• ML inference: ~200ms
• BLE transmission: ~5ms
• Website processing: ~2ms
• Firebase sync: ~50ms (async, doesn't block UI)
• UI animation: 300ms

Total latency (motion → screen): ~5.5 seconds
```

**Diagram elements:**
- 10 sequential boxes connected by arrows
- Each box has title (STEP X) and bullet points
- Timing annotations on arrows
- Decision diamonds for validation steps
- Color coding: Blue=hardware, Purple=ML, Green=website, Orange=database, Cyan=UI

---

## 🖥️ PART 6 — UI BEHAVIOR EXPLANATION

### What the User Sees When Equipment is Locked

**Equipment Card View (Main Dashboard):**

1. **Card Border Changes:**
   - Before: Gray border, semi-transparent background
   - After: Cyan/purple glowing border with pulse animation
   - Background gradient becomes more vibrant

2. **Status Text:**
   ```
   Before: "Available" (green text)
   After:  "In Use: John Doe" (purple text)
          "9:45 left" (cyan timer, counts down)
   ```

3. **Rep Counter Box (if supported equipment):**
   - Green box appears below status
   - Shows "Reps Completed: 0"
   - Yellow badge: "💪 AI-powered rep counting active"
   - Counter is large and bold for visibility

4. **Queue Section (if others waiting):**
   - Appears at bottom of card
   - "Next: Jane Smith, Bob Wilson"
   - Purple text with separator

**Rep Counting Page (Full-Screen View):**

1. **Large Card Display:**
   - Equipment card expands to 1/3 screen width
   - Border glows green if it's your equipment
   - Gray if someone else is using it
   - Faded if available

2. **Giant Rep Counter:**
   - Massive number (6xl font size)
   - Green color (#4ade80)
   - Centered in green gradient box
   - Visible from across the room

3. **Session Info:**
   - Timer countdown at top
   - Last rep timestamp at bottom
   - User name displayed prominently

---

### What Changes When Reps Increase

**Animation Sequence (300ms):**

1. **Scale Animation:**
   - Number scales up to 130% size
   - Creates "pop" effect

2. **Color Flash:**
   - Starts bright green (#10b981)
   - Fades to lighter green (#4ade80)
   - Creates pulse of light

3. **Number Update:**
   - Old number: 14
   - Brief transition
   - New number: 15

4. **Ripple Effect (optional):**
   - Subtle border pulse
   - Green glow intensifies briefly

**Example progression:**
```
Rep 1 detected  → "1" appears (scale up + flash)
Rep 2 detected  → "1" → "2" (animate)
Rep 3 detected  → "2" → "3" (animate)
...continues...
Rep 15 detected → "14" → "15" (animate)
```

**No Manual Input Required:**
- User performs exercise → Number updates automatically
- No buttons to press
- No need to look at screen during reps
- Can glance between sets to check progress

---

### What Happens Visually When Equipment is Released

**Sequence of Events (2-3 seconds total):**

1. **Immediate Changes (0ms):**
   - Border color: Cyan/purple → Gray
   - Pulse animation stops
   - Status text updates: "In Use" → "Available"

2. **Rep Counter Fade (500ms):**
   - Green box stays visible briefly
   - Final number displayed: "15 reps completed"
   - Slowly fades to 50% opacity

3. **Timer Disappears (500ms):**
   - Countdown "0:00" blinks red
   - Fades out completely

4. **Card Reset (1000ms):**
   - Background returns to semi-transparent
   - Rep counter box slides down and disappears
   - Card shrinks slightly (scale 1.05 → 1.0)

5. **Queue Promotion (if applicable):**
   - If next user exists: New name appears in "In Use"
   - Timer resets to "10:00"
   - Card stays active with new user
   - Notification sound plays

6. **Final State:**
   - "Available" status in green
   - Last session's rep count visible for 10 seconds
   - Then fades completely to blank slate

**Database Behavior:**
- `currentUser: null` (equipment released)
- `repCount: 15` (preserved in database for history)
- `timerStart: null` (no active session)

---

### How This Works Without Manual User Input

**The "Invisible Magic":**

1. **RFID Card is the "Key"**
   - User taps card once at start
   - System remembers: "This equipment belongs to John"
   - No need to tap again during workout
   - Walking away with card automatically releases equipment

2. **Motion Sensor is the "Counter"**
   - Watches for up-down or push-pull movements
   - Machine learning identifies valid reps
   - Ignores random movements (scratching, adjusting)
   - No wearable devices needed

3. **Bluetooth is the "Messenger"**
   - Arduino talks to website wirelessly
   - Happens in background, invisible to user
   - Website updates screen automatically
   - No internet required for rep counting (BLE is local)

4. **Adaptive Logic is the "Brain"**
   - System knows: "Card present = user resting between sets"
   - System knows: "No card + no motion = user left"
   - Automatically releases equipment after timeout
   - No "logout" button needed

**User Experience Flow:**
```
Tap card → Start exercising → See reps count up → Finish → Walk away
   ↓            ↓                    ↓              ↓          ↓
 Locks      ML detects          Screen updates   Timer    Auto-
equipment   movements           automatically    ends    release
```

**What user does NOT need to do:**
- ❌ Press start/stop buttons
- ❌ Manually count reps
- ❌ Input numbers on screen
- ❌ Unlock equipment when done
- ❌ Tell system they're resting
- ❌ Wear fitness tracker
- ❌ Use phone app

**What system does automatically:**
- ✅ Detects who's using equipment
- ✅ Counts reps using AI
- ✅ Updates screen in real-time
- ✅ Manages timeouts
- ✅ Releases equipment when done
- ✅ Assigns next person in queue

---

## 🎓 TECHNICAL SUMMARY FOR DOCUMENTATION

### Architecture Overview

**Design Pattern:** Stateless Sensor → Stateful Controller

- **Arduino (Sensor):** Dumb observer that reports raw events
- **Website (Controller):** Smart decision-maker with all business logic
- **Firebase (State):** Shared truth between all clients
- **Bluetooth (Protocol):** Real-time wireless communication

### Key Technical Decisions

1. **Why Arduino doesn't manage state:**
   - Limited memory (256KB)
   - Difficult to update firmware remotely
   - Can't handle complex timeout scenarios
   - Better separation of concerns

2. **Why website owns timeouts:**
   - Can use user-specific rules (premium users = longer time)
   - Easy to adjust without hardware changes
   - Can coordinate across multiple equipment
   - Better debugging and logging

3. **Why two separate throttle timers:**
   - RFID heartbeats (52ms) vs Rep notifications (55ms)
   - Prevents one type of event from blocking the other
   - Prime numbers reduce collision probability
   - Ensures rep events aren't delayed by RFID spam

4. **Why rep-first path exists:**
   - Handles ML model errors (wrong equipment detected)
   - Allows motion-only equipment (Bicep Curl, no RFID)
   - More flexible user experience (start exercising immediately)
   - 3-second validation window for retroactive card scans

5. **Why adaptive timeout (5s vs 2s):**
   - With card = user is resting → generous timeout
   - Without card = user abandoned → quick cleanup
   - Prevents equipment hogging
   - Optimizes gym flow

### Performance Characteristics

**Latency:**
- RFID detection → Screen update: ~100ms
- Rep motion → Screen update: ~5.5 seconds (5s sampling + 0.5s processing)
- Firebase sync: ~50ms (async, non-blocking)

**Throughput:**
- BLE notifications: Max ~20 per second (throttled)
- Firebase writes: Queued to prevent race conditions
- UI animations: 60fps (smooth transitions)

**Reliability:**
- BLE reconnection: Automatic with 3-retry logic
- Missed samples: Interpolated from previous values
- Network outage: Local state preserved, syncs when back online
- Equipment conflicts: Cross-equipment force switch prevents deadlocks

### Data Flow Summary

```
Physical World → Hardware → Wireless → Software → Database → UI
    (Motion)   → (Arduino) → (BLE)   → (Website) → (Firebase) → (Screen)
      ↓              ↓          ↓          ↓            ↓          ↓
   Push bar    IMU sensor   Packets   State       JSON data   Numbers
   Up/down    + RFID scan   sent    machine      persisted   animated
```

---

## 📚 APPENDIX: EQUIPMENT MAPPING REFERENCE

### Equipment Database

| Equipment Name | Arduino ID | Firebase ID | BLE Letter | RFID UID       | Sensor Type |
|---------------|-----------|-------------|-----------|----------------|-------------|
| Chest Press   | 1         | EQP001      | a         | 0x59ABF705     | RFID + IMU  |
| Lat Pulldown  | 3         | EQP002      | b         | 0x7BCBA505     | RFID + IMU  |
| Bicep Curl    | 5         | EQP003      | c         | None           | IMU only    |

### BLE Service Specification

**Service UUID:** `19b10000-e8f2-537e-4f6c-d104768a1214`

**Characteristics:**

1. **Equipment Characteristic**
   - UUID: `19b10001-e8f2-537e-4f6c-d104768a1214`
   - Type: Byte (0-255)
   - Properties: Read, Notify
   - Values: 0 (disconnect), 1, 3, 5 (equipment IDs)

2. **Rep Characteristic**
   - UUID: `19b10002-e8f2-537e-4f6c-d104768a1214`
   - Type: String (max 10 bytes)
   - Properties: Read, Write, Notify
   - Format: Letter + Number ("a5", "b12", "c3")

### Firebase Schema

```json
{
  "equipments": {
    "EQP001": {
      "name": "Chest Press",
      "currentUser": "John Doe" | null,
      "timerStart": 1704225600000 | null,
      "timerEnd": 1704226200000 | null,
      "repCount": 15,
      "lastRepTimestamp": 1704225650000 | null,
      "reservedQueue": ["Jane", "Bob"]
    },
    "EQP002": { /* Lat Pulldown */ },
    "EQP003": { /* Bicep Curl */ }
  }
}
```

---

## 🎯 USE CASES FOR THIS DOCUMENTATION

### For Non-Technical Stakeholders
- Understand what the system does without code knowledge
- See the business value and problem-solving approach
- Visualize the user experience flow

### For Demo Presentations
- Use flowcharts to explain system architecture
- Show state transitions during live demo
- Explain why certain design decisions were made

### For Professors / Reviewers
- Complete technical documentation
- Clear separation of hardware vs software logic
- Design patterns and architecture decisions explained

### For First-Time Developers
- Step-by-step event flow to understand codebase
- Visual diagrams to recreate in documentation tools
- Plain English explanations before diving into code

---

## 📝 CONCLUSION

The Smart Gym System is a **distributed IoT application** where:
- **Hardware** (Arduino) acts as a stateless sensor reporting raw events
- **Software** (Website) acts as the intelligent decision-maker
- **Database** (Firebase) acts as the shared source of truth
- **Communication** (BLE) enables real-time wireless coordination

This architecture creates a **seamless, automatic experience** where users simply tap their card and start exercising - the system handles everything else invisibly in the background.

---

**Document Version:** 1.0  
**Last Updated:** January 5, 2026  
**System Version:** SmartGym BLE - Stateless Architecture  
**Hardware:** Arduino Nano 33 BLE Sense Rev2  
**Software:** React + TypeScript + Firebase  
**License:** Proprietary
