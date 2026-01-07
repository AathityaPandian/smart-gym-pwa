# Smart Gym State Machine Implementation Plan

## States

### INACTIVE
- No equipment active
- No reps being counted
- Waiting for either:
  - Rep detection → BICEP_ACTIVE
  - RFID detection → RFID_PENDING

### BICEP_ACTIVE (Highest Priority)
- Triggered by: First rep detected (letter 'c')
- Equipment: Bicep Curl (ID=5)
- Count: EVERY BLE rep notification = +1 rep
- Ignore: All RFID notifications
- Exit: 2 seconds no rep → INACTIVE

### RFID_PENDING
- Triggered by: RFID detected (Lat/Chest)
- Store: RFID equipment ID temporarily
- Wait: 2 seconds for rep confirmation
- If rep within 2s → RFID_ACTIVE
- If no rep within 2s → INACTIVE

### RFID_ACTIVE
- Triggered by: Rep during RFID_PENDING
- Equipment: Stored RFID equipment
- Count: EVERY matching rep notification = +1 rep
- Ignore: Non-matching reps, Bicep reps
- Exit: 2s no rep OR RFID removed → INACTIVE

## Handler Functions

### handleRepData(repData)
1. Extract prefix letter (a/b/c)
2. Check current state:
   - INACTIVE:
     - If 'c' → BICEP_ACTIVE, assign equipment, count +1
     - If 'a'/'b' → Ignore (need RFID first)
   - BICEP_ACTIVE:
     - If 'c' → count +1, reset timer
     - If 'a'/'b' → Ignore (bicep has priority)
   - RFID_PENDING:
     - If matches pending RFID → RFID_ACTIVE, count +1
     - If 'c' → BICEP_ACTIVE (priority override)
     - If doesn't match → Ignore
   - RFID_ACTIVE:
     - If matches current → count +1, reset timer
     - If 'c' → Ignore (RFID active)
     - If doesn't match → Ignore

### handleEquipmentChange(equipmentId)
1. Check current state:
   - INACTIVE:
     - If 1/3 → RFID_PENDING, start 2s timer
     - If 5 → Ignore (wait for rep)
     - If 0 → Stay INACTIVE
   - BICEP_ACTIVE:
     - If 0 → Ignore (let timer handle)
     - If 1/3 → Ignore (bicep priority)
   - RFID_PENDING:
     - If 0 → INACTIVE
     - If different 1/3 → Update pending, restart timer
   - RFID_ACTIVE:
     - If 0 → INACTIVE
     - If different 1/3 → RFID_PENDING with new

## Implementation Steps

1. ✅ Add state machine variables to Dashboard
2. ✅ Update clearAllTimers for new timer refs
3. Create transitionToInactive()
4. Rewrite handleRepData() with state machine
5. Rewrite handleEquipmentChange() with state machine
6. Test thoroughly
7. Deploy
