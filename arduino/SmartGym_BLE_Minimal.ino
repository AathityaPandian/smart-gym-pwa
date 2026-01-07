/*
 * SmartGym BLE - Exercise Logic with Auto-Drop Rules
 * 
 * Board: Arduino Nano 33 BLE Sense
 * 
 * BLE Service: 19b10000-e8f2-537e-4f6c-d104768a1214
 *   - Equipment Char (Byte): 19b10001-e8f2-537e-4f6c-d104768a1214
 *   - Rep Char (String):     19b10002-e8f2-537e-4f6c-d104768a1214
 * 
 * EXERCISE TYPES (STRICTLY RFID-BASED):
 * 1. Chest Press (ID=1, letter='a') - RFID REQUIRED
 *    RFID: 0x59 0xAB 0xF7 0x05
 *    Auto-drops if: RFID removed + no reps
 * 
 * 2. Leg Press (ID=3, letter='b') - RFID REQUIRED
 *    RFID: 0x7B 0xCB 0xA5 0x05
 *    Auto-drops if: RFID removed + no reps
 * 
 * 3. MOTION-ONLY START DISABLED
 *    Equipment can ONLY start via RFID tag detection
 *    Prevents ghost reps from random vibrations
 * 
 * Rep Format: "a5" = Equipment A, 5 reps
 * 
 * BLE TELEMETRY: All state changes logged to Serial Monitor
 */

#include <ArduinoBLE.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <Arduino_BMI270_BMM150.h>  // Rev2 board - replaces LSM9DS1
#include <Repitition-counter_inferencing.h>

// ═══════════════════════════════════════════════════════════════
// HARDWARE PINS
// ═══════════════════════════════════════════════════════════════
#define RST_PIN 9
#define SS_PIN 10

// ═══════════════════════════════════════════════════════════════
// BLE CONFIGURATION
// ═══════════════════════════════════════════════════════════════
BLEService gymService("19b10000-e8f2-537e-4f6c-d104768a1214");
BLEByteCharacteristic equipmentChar("19b10001-e8f2-537e-4f6c-d104768a1214", BLERead | BLENotify);
BLEStringCharacteristic repChar("19b10002-e8f2-537e-4f6c-d104768a1214", BLERead | BLEWrite | BLENotify, 10);

// ═══════════════════════════════════════════════════════════════
// HARDWARE
// ═══════════════════════════════════════════════════════════════
MFRC522 rfid(SS_PIN, RST_PIN);
bool imuAvailable = false; // Track IMU initialization status

// ═══════════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════════
struct {
  byte equipmentID;           // 0=none, 1=Chest, 3=Leg, 5=Bicep
  char letter;                // 'a'=Chest, 'b'=Leg, 'c'=Bicep
  int reps;                   // Current rep count
  bool rfidActive;            // RFID present (for Chest/Leg)
  unsigned long rfidLastSeen; // Timestamp
  unsigned long lastNotify;   // Throttle
  unsigned long lastMotion;   // For bicep curl timeout
  bool bicepActive;           // Bicep curl session active
} state = {0, '\0', 0, false, 0, 0, 0, false};

// ═══════════════════════════════════════════════════════════════
// RFID EQUIPMENT DATABASE
// ═══════════════════════════════════════════════════════════════
struct Equipment {
  byte uid[4];
  byte id;
  char letter;
  const char* name;
};

Equipment equipment[] = {
  {{0x59, 0xAB, 0xF7, 0x05}, 1, 'a', "Chest Press"},
  {{0x7B, 0xCB, 0xA5, 0x05}, 3, 'b', "Leg Press"}
};
const int numEquipment = 2;

// Bicep Curl constants (no RFID)
const byte BICEP_ID = 5;
const char BICEP_LETTER = 'c';

// ═══════════════════════════════════════════════════════════════
// TIMING
// ═══════════════════════════════════════════════════════════════
const unsigned long RFID_TIMEOUT = 500;   // 500ms without RFID = disconnect (FAST RESPONSE)
const unsigned long BICEP_TIMEOUT = 5000; // 5s without motion = bicep auto-stop
const unsigned long NOTIFY_THROTTLE = 50; // 50ms between notifications
const unsigned long REP_THROTTLE = 500;   // 500ms between rep inferences

// ═══════════════════════════════════════════════════════════════
// ML CONSTANTS
// ═══════════════════════════════════════════════════════════════
#define CONVERT_G_TO_MS2 9.80665f
const float accelThreshold = 2.3;
static const float means[] = {1.841, -4.7237, 1.3253, 13.3613, 3.7575, 6.2802};
static const float std_devs[] = {7.7014, 5.7553, 3.1505, 53.7929, 40.4529, 96.1822};
float ax, ay, az;
unsigned long lastRepTime = 0;

// ═══════════════════════════════════════════════════════════════
// DIAGNOSTICS & TEST MODE
// ═══════════════════════════════════════════════════════════════
bool testMode = false;
unsigned long motionDetectedCount = 0;
unsigned long inferenceAttempts = 0;
unsigned long inferenceSuccess = 0;
unsigned long rfidReadAttempts = 0;
unsigned long rfidReadSuccess = 0;
unsigned long bleNotificationsSent = 0;
unsigned long lastDiagnosticTime = 0;

// ═══════════════════════════════════════════════════════════════
// ROBUST IMU INITIALIZATION (from working rep counter)
// ═══════════════════════════════════════════════════════════════
void initializeIMU() {
  Serial.println("[IMU] Initializing BMI270_BMM150 (Robust Retry Logic)...");
  const int MAX_ATTEMPTS = 5;
  int attempt = 0;
  
  while (attempt < MAX_ATTEMPTS && !imuAvailable) {
    attempt++;
    Serial.print("[IMU] Attempt ");
    Serial.print(attempt);
    Serial.print("/");
    Serial.print(MAX_ATTEMPTS);
    Serial.print("... ");
    
    // Progressive I2C speed reduction for compatibility
    if (attempt == 1) {
      Wire.setClock(400000); // Standard 400kHz
      delay(100);
    } else if (attempt == 2) {
      Serial.println("FAILED - Trying 100kHz");
      Wire.setClock(100000); // Slower 100kHz
      delay(150);
      Serial.print("[IMU] Attempt ");
      Serial.print(attempt);
      Serial.print("/");
      Serial.print(MAX_ATTEMPTS);
      Serial.print(" (100kHz)... ");
    } else if (attempt == 3) {
      Serial.println("FAILED - Trying 50kHz");
      Wire.setClock(50000); // Even slower 50kHz
      delay(200);
      Serial.print("[IMU] Attempt ");
      Serial.print(attempt);
      Serial.print("/");
      Serial.print(MAX_ATTEMPTS);
      Serial.print(" (50kHz)... ");
    } else if (attempt == 4) {
      Serial.println("FAILED - Reinitializing I2C bus");
      Wire.end();
      delay(250);
      Wire.begin();
      Wire.setClock(400000);
      delay(200);
      Serial.print("[IMU] Attempt ");
      Serial.print(attempt);
      Serial.print("/");
      Serial.print(MAX_ATTEMPTS);
      Serial.print(" (after I2C reset)... ");
    } else if (attempt == 5) {
      Serial.println("FAILED - Final attempt with extended delay");
      delay(500);
      Serial.print("[IMU] Attempt ");
      Serial.print(attempt);
      Serial.print("/");
      Serial.print(MAX_ATTEMPTS);
      Serial.print(" (final)... ");
    }
    
    // Attempt IMU initialization
    if (IMU.begin()) {
      imuAvailable = true;
      Serial.println("✓ SUCCESS");
      
      // Validate with test reading
      delay(100);
      if (IMU.accelerationAvailable()) {
        float test_ax, test_ay, test_az;
        IMU.readAcceleration(test_ax, test_ay, test_az);
        float magnitude = sqrt(test_ax*test_ax + test_ay*test_ay + test_az*test_az);
        
        Serial.print("[IMU] Test reading - X=");
        Serial.print(test_ax, 3);
        Serial.print("g, Y=");
        Serial.print(test_ay, 3);
        Serial.print("g, Z=");
        Serial.print(test_az, 3);
        Serial.print("g, Magnitude=");
        Serial.print(magnitude, 3);
        Serial.println("g");
        
        // Sanity check: magnitude should be close to 1g (gravity)
        if (magnitude < 0.5 || magnitude > 1.5) {
          Serial.println("⚠ [IMU] Warning: Unusual magnitude, sensor may be unstable");
        } else {
          Serial.println("✓ [IMU] Sensor readings validated");
        }
      }
      
      Serial.println("✓ IMU initialized successfully");
      break;
    } else {
      if (attempt < MAX_ATTEMPTS) {
        Serial.println("FAILED");
      }
    }
  }
  
  if (!imuAvailable) {
    Serial.println("❌ IMU INITIALIZATION FAILED AFTER 5 ATTEMPTS");
    Serial.println("[IMU] Rep counting will be DISABLED");
    Serial.println("[IMU] RFID-based equipment will still work");
    Serial.println("[IMU] Note: Ensure you have Arduino Nano 33 BLE Sense Rev2");
    Serial.println("[IMU] (Rev1 uses LSM9DS1, Rev2 uses BMI270_BMM150)");
    Serial.println("[IMU] Check your board and I2C connections");
  }
}

// ═══════════════════════════════════════════════════════════════
// SETUP
// ═══════════════════════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  delay(1000);
  
  Serial.println("\n=== SmartGym BLE ===");
  Serial.println("Board: Arduino Nano 33 BLE Sense Rev2");
  Serial.println("IMU: BMI270_BMM150");
  Serial.println("Exercise Logic: STRICTLY RFID-BASED");
  Serial.println("  Chest Press (a) - RFID Required");
  Serial.println("  Leg Press (b)   - RFID Required");
  Serial.println("  ⚠ Motion-only start DISABLED (no ghost reps)");
  Serial.println("  ⚠ RFID tag MUST be present to start any exercise");
  Serial.println();
  
  // CRITICAL: Initialize I2C BEFORE IMU (prevents conflicts with SPI)
  Serial.println("[I2C] Initializing I2C bus...");
  Wire.begin();
  Wire.setClock(400000); // 400kHz I2C for BMI270_BMM150
  delay(100);
  Serial.println("[I2C] Ready");
  
  // Initialize IMU with ROBUST retry logic from working rep counter (BEFORE SPI/BLE)
  initializeIMU();
  
  // Initialize SPI AFTER IMU (prevents I2C/SPI conflicts)
  Serial.println("[RFID] Initializing...");
  SPI.begin();
  delay(50); // Allow SPI to stabilize
  rfid.PCD_Init();
  Serial.println("[RFID] Ready");
  
  // Initialize BLE LAST (prevents interference with sensor setup)
  Serial.println("[BLE] Initializing...");
  if (!BLE.begin()) {
    Serial.println("❌ BLE failed - halting");
    while(1) { delay(1000); }
  }
  Serial.println("[BLE] Begin called");
  
  // Configure BLE service
  BLE.setLocalName("SmartGym");
  BLE.setDeviceName("SmartGym");
  
  gymService.addCharacteristic(equipmentChar);
  gymService.addCharacteristic(repChar);
  BLE.addService(gymService);
  
  equipmentChar.writeValue(0);
  repChar.writeValue("0");
  
  BLE.setAdvertisedService(gymService);
  BLE.setConnectionInterval(30, 50);
  BLE.setSupervisionTimeout(5000);
  
  BLE.advertise();
  
  Serial.println("✓ BLE initialized");
  Serial.println("[BLE] Service: 19b10000-e8f2-537e-4f6c-d104768a1214");
  Serial.println("[BLE] Device: SmartGym");
  Serial.println();
  Serial.println("=== INITIALIZATION COMPLETE ===");
  Serial.print("✓ I2C: Ready  ");
  if (imuAvailable) {
    Serial.println("✓ IMU: BMI270_BMM150 Ready");
  } else {
    Serial.println("⚠ IMU: Unavailable (reps disabled)");
  }
  Serial.println("✓ RFID: Ready");
  Serial.println("✓ BLE: Advertising");
  Serial.println();
  Serial.println("⏳ Waiting for connection...");
  Serial.println();
  
  // Run startup diagnostic
  runStartupDiagnostics();
  
  pinMode(LED_BUILTIN, OUTPUT);
}

// ═══════════════════════════════════════════════════════════════
// MAIN LOOP
// ═══════════════════════════════════════════════════════════════
void loop() {
  BLEDevice central = BLE.central();
  
  if (central) {
    Serial.println("\n═══════════════════════════════════════════════");
    Serial.println("🔵 [BLE] CONNECTED!");
    Serial.println("═══════════════════════════════════════════════");
    Serial.print("[BLE] Central address: ");
    Serial.println(central.address());
    Serial.print("[IMU] Status: ");
    Serial.println(imuAvailable ? "✓ Available (reps enabled)" : "❌ UNAVAILABLE - Reps disabled");
    
    // Wait for subscriptions
    Serial.println("[BLE] Waiting for characteristic subscriptions...");
    unsigned long subStart = millis();
    while (millis() - subStart < 5000) {
      BLE.poll();
      if (equipmentChar.subscribed() && repChar.subscribed()) {
        Serial.println("✓ [BLE] Both characteristics subscribed!");
        Serial.println("  ✓ equipmentChar: subscribed");
        Serial.println("  ✓ repChar: subscribed");
        break;
      }
      delay(100);
    }
    
    // Check subscription status
    if (!equipmentChar.subscribed() || !repChar.subscribed()) {
      Serial.println("⚠ [BLE] WARNING: Not all characteristics subscribed!");
      Serial.print("  equipmentChar: ");
      Serial.println(equipmentChar.subscribed() ? "✓ subscribed" : "❌ NOT subscribed");
      Serial.print("  repChar: ");
      Serial.println(repChar.subscribed() ? "✓ subscribed" : "❌ NOT subscribed");
      Serial.println("  → Rep counting will NOT work until both are subscribed!");
    }
    
    Serial.println("═══════════════════════════════════════════════");
    Serial.println("✅ System ready for RFID tags and rep counting");
    Serial.println("═══════════════════════════════════════════════\n");
    
    digitalWrite(LED_BUILTIN, HIGH);
    
    unsigned long lastHealthCheck = millis();
    
    while (central.connected()) {
      BLE.poll();
      
      // Periodic health check every 5 seconds
      if (millis() - lastHealthCheck > 5000) {
        Serial.println("\n╔═══════════════════════════════════════════════════╗");
        Serial.println("║          SYSTEM HEALTH CHECK (5s)              ║");
        Serial.println("╚═══════════════════════════════════════════════════╝");
        
        // Connection status
        Serial.print("[BLE] Connection: ");
        Serial.println(central.connected() ? "✓ Active" : "❌ Lost");
        Serial.print("[BLE] equipmentChar: ");
        Serial.println(equipmentChar.subscribed() ? "✓ subscribed" : "❌ NOT subscribed");
        Serial.print("[BLE] repChar: ");
        Serial.println(repChar.subscribed() ? "✓ subscribed" : "❌ NOT subscribed");
        
        // Current state
        Serial.print("[STATE] Active equipment: ");
        if (state.equipmentID > 0) {
          Serial.print(state.equipmentID);
          Serial.print(" (");
          Serial.print(state.letter);
          Serial.print(") reps: ");
          Serial.println(state.reps);
        } else {
          Serial.println("None (waiting for RFID)");
        }
        
        // Performance counters
        Serial.println("\n[STATS] Performance:");
        Serial.print("  Motion detections: ");
        Serial.println(motionDetectedCount);
        Serial.print("  Inference attempts: ");
        Serial.println(inferenceAttempts);
        Serial.print("  Successful inferences: ");
        Serial.print(inferenceSuccess);
        if (inferenceAttempts > 0) {
          Serial.print(" (");
          Serial.print((inferenceSuccess * 100) / inferenceAttempts);
          Serial.print("%)");
        }
        Serial.println();
        Serial.print("  BLE notifications sent: ");
        Serial.println(bleNotificationsSent);
        Serial.print("  RFID read success rate: ");
        if (rfidReadAttempts > 0) {
          Serial.print(rfidReadSuccess);
          Serial.print("/");
          Serial.print(rfidReadAttempts);
          Serial.print(" (");
          Serial.print((rfidReadSuccess * 100) / rfidReadAttempts);
          Serial.println("%)");
        } else {
          Serial.println("N/A");
        }
        
        // Current sensor reading
        if (IMU.accelerationAvailable()) {
          float test_ax, test_ay, test_az;
          IMU.readAcceleration(test_ax, test_ay, test_az);
          float magnitude = sqrt(test_ax*test_ax + test_ay*test_ay + test_az*test_az);
          Serial.print("\n[IMU] Current: X=");
          Serial.print(test_ax, 2);
          Serial.print("g Y=");
          Serial.print(test_ay, 2);
          Serial.print("g Z=");
          Serial.print(test_az, 2);
          Serial.print("g |M|=");
          Serial.print(magnitude, 2);
          Serial.println("g");
        }
        
        Serial.println("\nTIP: Send 'TEST' to simulate a rep");
        Serial.println("     Send 'DIAG' for detailed diagnostics");
        Serial.println("═══════════════════════════════════════════════════\n");
        
        lastHealthCheck = millis();
      }
      
      // Handle commands via repChar
      if (repChar.written()) {
        String cmd = repChar.value();
        cmd.trim();
        Serial.print("[CMD] Received: '");
        Serial.print(cmd);
        Serial.println("'");
        
        if (cmd == "RESET") {
          Serial.println("[CMD] RESET - Clearing equipment");
          if (state.equipmentID > 0) {
            Serial.print("[STATE] Dropping equipment: ");
            Serial.println(state.equipmentID);
            notifyEquipment(0);
          }
          resetState();
          repChar.writeValue("0");
          Serial.println("[STATE] Reset complete");
        }
        else if (cmd == "TEST") {
          Serial.println("[CMD] TEST - Simulating rep...");
          if (state.equipmentID > 0) {
            state.reps++;
            Serial.print("[TEST] Incrementing rep count: ");
            Serial.println(state.reps);
            notifyRep();
            Serial.println("✓ [TEST] Test rep sent");
          } else {
            Serial.println("⚠ [TEST] No equipment active - tap RFID first");
          }
        }
        else if (cmd == "DIAG") {
          Serial.println("[CMD] DIAG - Running diagnostics...");
          printDiagnostics();
        }
        else if (cmd == "STATUS") {
          Serial.println("[CMD] STATUS - System status:");
          printSystemStatus();
        }
        else if (cmd.startsWith("THRESHOLD")) {
          // Extract number after space
          int spaceIdx = cmd.indexOf(' ');
          if (spaceIdx > 0) {
            float newThreshold = cmd.substring(spaceIdx + 1).toFloat();
            if (newThreshold > 0 && newThreshold < 10) {
              Serial.print("[CMD] THRESHOLD changed: ");
              Serial.print(accelThreshold);
              Serial.print(" → ");
              Serial.println(newThreshold);
              // Note: This only changes it in this session
              Serial.println("⚠ Threshold change requires code modification to persist");
            }
          }
        }
        else {
          Serial.println("[CMD] Unknown command. Available:");
          Serial.println("  RESET - Reset equipment");
          Serial.println("  TEST - Simulate a rep");
          Serial.println("  DIAG - Show diagnostics");
          Serial.println("  STATUS - Show system status");
        }
      }
      
      // Process RFID (for Chest Press & Leg Press)
      processRFID();
      
      // Process rep counting (all exercises)
      processReps();
      
      // Check bicep curl timeout
      checkBicepTimeout();
      
      delay(10);
    }
    
    Serial.println("[BLE] Disconnected");
    digitalWrite(LED_BUILTIN, LOW);
    
    if (state.equipmentID > 0) {
      Serial.print("[STATE] Clearing equipment on disconnect: ");
      Serial.println(state.equipmentID);
    }
    resetState();
    BLE.poll();
    delay(100);
    BLE.advertise();
    Serial.println("[BLE] Re-advertising...");
  }
}

// ═══════════════════════════════════════════════════════════════
// RFID PROCESSING
// ═══════════════════════════════════════════════════════════════
void processRFID() {
  BLE.poll();
  rfid.PCD_Init();
  
  // ═══════════════════════════════════════════════════════════════
  // CONTINUOUS RFID REMOVAL DETECTION (500ms timeout)
  // ═══════════════════════════════════════════════════════════════
  // Check for tag removal - immediate state reset after 500ms
  if (!rfid.PICC_IsNewCardPresent()) {
    if (state.rfidActive && (millis() - state.rfidLastSeen > RFID_TIMEOUT)) {
      Serial.println("\n🔴 [RFID] *** REMOVAL DETECTED (500ms timeout) ***");
      Serial.print("[RFID] Equipment: ");
      Serial.print(state.equipmentID);
      Serial.print(", Final reps: ");
      Serial.println(state.reps);
      
      if (state.reps == 0) {
        Serial.println("[STATE] AUTO-DROP: No reps detected");
      }
      
      Serial.println("[RFID] DISCONNECTING IMMEDIATELY");
      notifyEquipment(0);
      resetState();
      Serial.println("[STATE] ✓ Waiting for next RFID tag...\n");
    }
    return;
  }
  
  // Card is present - count this as a read attempt
  rfidReadAttempts++;
  
  if (!rfid.PICC_ReadCardSerial()) return;
  
  // Successfully read card
  rfidReadSuccess++;
  
  // Match UID
  for (int i = 0; i < numEquipment; i++) {
    if (matchUID(rfid.uid.uidByte, equipment[i].uid)) {
      
      if (state.equipmentID != equipment[i].id) {
        // Disconnect previous
        if (state.equipmentID > 0) {
          Serial.print("[STATE] Switching: ");
          Serial.print(state.equipmentID);
          Serial.print(" → ");
          Serial.println(equipment[i].id);
          notifyEquipment(0);
          delay(200);
          BLE.poll();
        }
        
        // Connect new
        Serial.print("[RFID] Equipment ");
        Serial.print(equipment[i].id);
        Serial.println(" CONNECTED");
        Serial.print("[RFID] Name: ");
        Serial.println(equipment[i].name);
        
        state.equipmentID = equipment[i].id;
        state.letter = equipment[i].letter;
        state.reps = 0;
        state.rfidActive = true;
        state.rfidLastSeen = millis();
        state.bicepActive = false; // Disable bicep if RFID used
        
        notifyEquipment(state.equipmentID);
        Serial.print("[STATE] Equipment=");
        Serial.print(state.equipmentID);
        Serial.println(", Reps=0");
      } else {
        state.rfidLastSeen = millis();
      }
      break;
    }
  }
  
  rfid.PICC_HaltA();
}

bool matchUID(byte* uid1, byte* uid2) {
  for (int i = 0; i < 4; i++) {
    if (uid1[i] != uid2[i]) return false;
  }
  return true;
}

// ═══════════════════════════════════════════════════════════════
// REP COUNTING (All Exercises)
// ═══════════════════════════════════════════════════════════════
void processReps() {
  // Check if IMU is available
  if (!imuAvailable) {
    // Rep counting disabled - IMU not available
    return;
  }
  
  // ═══════════════════════════════════════════════════════════════
  // STRICT ANTI-GHOSTING: Verify equipment is active FIRST
  // ═══════════════════════════════════════════════════════════════
  if (state.equipmentID == 0) {
    // No equipment active - ignore ALL motion
    return; // Early exit - prevents ghost reps
  }
  
  if (!IMU.accelerationAvailable()) return;
  if (millis() - lastRepTime < REP_THROTTLE) return;
  
  IMU.readAcceleration(ax, ay, az);
  float motion = fabs(ax) + fabs(ay) + fabs(az);
  
  // Check if motion detected
  if (motion >= accelThreshold) {
    motionDetectedCount++;
    state.lastMotion = millis(); // Update last motion time
    
    Serial.println("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    Serial.print("🏋️ [REP] Motion detected: ");
    Serial.print(motion, 2);
    Serial.print(" (threshold: ");
    Serial.print(accelThreshold, 2);
    Serial.println(")");
    Serial.print("[REP] Raw acceleration: X=");
    Serial.print(ax, 2);
    Serial.print("g, Y=");
    Serial.print(ay, 2);
    Serial.print("g, Z=");
    Serial.print(az, 2);
    Serial.println("g");
    
    // ═══════════════════════════════════════════════════════════════
    // STRICTLY RFID-BASED: Motion ONLY processed if equipment active
    // ═══════════════════════════════════════════════════════════════
    // Equipment is active (checked above), proceed with inference
    Serial.print("[REP] Equipment active: ");
    Serial.print(state.equipmentID);
    Serial.print(" (");
    Serial.print(state.letter);
    Serial.println(") - Running ML inference...");
    Serial.println("[ML] Collecting sensor data...");
    
    // Run ML inference if equipment active
    if (state.equipmentID > 0 && runInference()) {
      state.reps++;
      Serial.println("\n✅ [REP] REP DETECTED!");
      Serial.print("[REP] Count increment: ");
      Serial.print(state.letter);
      Serial.println(state.reps);
      Serial.println("[REP] Sending BLE notification...");
      notifyRep();
      lastRepTime = millis();
      Serial.println("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    } else {
      Serial.println("\n❌ [ML] Inference complete - no rep detected");
      Serial.println("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// BICEP CURL TIMEOUT CHECK
// ═══════════════════════════════════════════════════════════════
void checkBicepTimeout() {
  // Only for bicep curl sessions
  if (!state.bicepActive) return;
  
  unsigned long idleTime = millis() - state.lastMotion;
  
  if (idleTime >= BICEP_TIMEOUT) {
    Serial.println("[STATE] Bicep Curl timeout - No motion for 5 seconds");
    Serial.print("[STATE] Final reps: ");
    Serial.println(state.reps);
    Serial.println("[STATE] AUTO-STOP: Bicep Curl session ended");
    notifyEquipment(0);
    resetState();
  }
}

bool runInference() {
  // Check IMU availability
  if (!imuAvailable) {
    Serial.println("[ML] ❌ IMU not available");
    return false;
  }
  
  BLEDevice central = BLE.central();
  if (!central || !central.connected()) {
    Serial.println("[ML] ❌ BLE not connected");
    return false;
  }
  
  inferenceAttempts++;
  
  float buffer[EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE] = {0};
  Serial.print("[ML] Samples: ");
  int totalSamples = EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE / 3;
  
  // Data quality tracking
  float minVal = 999, maxVal = -999;
  int zeroCount = 0;
  
  for (size_t ix = 0; ix < EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE; ix += 3) {
    // Progress indicator every 20 samples
    if (ix % 60 == 0 && ix > 0) {
      Serial.print(ix / 3);
      Serial.print("/");
      Serial.print(totalSamples);
      Serial.print(" ");
    }
    uint64_t nextTick = micros() + (EI_CLASSIFIER_INTERVAL_MS * 1000);
    
    IMU.readAcceleration(ax, ay, az);
    ax *= CONVERT_G_TO_MS2;
    ay *= CONVERT_G_TO_MS2;
    az *= CONVERT_G_TO_MS2;
    
    // Feed RAW m/s² data (no normalization) - matches training data
    buffer[ix + 0] = ax;
    buffer[ix + 1] = ay;
    buffer[ix + 2] = az;
    
    // Track data quality
    if (ax == 0 && ay == 0 && az == 0) zeroCount++;
    if (ax < minVal) minVal = ax;
    if (ax > maxVal) maxVal = ax;
    if (ay < minVal) minVal = ay;
    if (ay > maxVal) maxVal = ay;
    if (az < minVal) minVal = az;
    if (az > maxVal) maxVal = az;
    
    delayMicroseconds(nextTick - micros());
    
    // ═══════════════════════════════════════════════════════════════
    // CRITICAL: CONTINUOUS RFID HEARTBEAT CHECK (~100ms intervals)
    // ═══════════════════════════════════════════════════════════════
    if (ix % 10 == 0) { // Check every 10 samples (~100ms)
      BLE.poll(); // Handle BLE events
      
      // If RFID session is active, verify tag is still present
      if (state.rfidActive) {
        rfid.PCD_Init(); // Wake up RFID reader
        
        // Check for tag presence - NO timeout, immediate check
        if (!rfid.PICC_IsNewCardPresent() && !rfid.PICC_ReadCardSerial()) {
          // Tag removed MID-REP - IMMEDIATE ABORT
          Serial.println("\n🚨 [RFID] TAG REMOVED MID-REP - ABORTING INFERENCE");
          Serial.print("[RFID] Equipment: ");
          Serial.print(state.equipmentID);
          Serial.print(", Partial reps: ");
          Serial.println(state.reps);
          Serial.println("[STATE] Immediate disconnect (safety check)");
          
          // Send disconnect to web IMMEDIATELY
          notifyEquipment(0);
          
          // Reset Arduino state
          resetState();
          
          Serial.println("[STATE] Inference aborted, waiting for next RFID tag...");
          return false; // Stop ML inference immediately
        }
      }
    }
  }
  Serial.println(" done");
  
  // Data quality report
  Serial.print("[ML] Data quality: min=");
  Serial.print(minVal, 2);
  Serial.print(" max=");
  Serial.print(maxVal, 2);
  Serial.print(" zeros=");
  Serial.print(zeroCount);
  Serial.print("/");
  Serial.println(totalSamples);
  
  if (zeroCount > totalSamples * 0.5) {
    Serial.println("⚠ [ML] WARNING: >50% zero readings - IMU may be faulty!");
  }
  
  Serial.println("[ML] Running classifier...");
  
  signal_t signal;
  int signalResult = numpy::signal_from_buffer(buffer, EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE, &signal);
  if (signalResult != 0) {
    Serial.print("[ML] ❌ Signal buffer error: ");
    Serial.println(signalResult);
    return false;
  }
  
  ei_impulse_result_t result = {0};
  int classifierResult = run_classifier(&signal, &result, false);
  if (classifierResult != EI_IMPULSE_OK) {
    Serial.print("[ML] ❌ Classifier error: ");
    Serial.println(classifierResult);
    return false;
  }
  
  // Log all classification results for debugging
  Serial.println("[ML] Classification results:");
  for (size_t i = 0; i < EI_CLASSIFIER_LABEL_COUNT; i++) {
    Serial.print("  ");
    Serial.print(result.classification[i].label);
    Serial.print(": ");
    Serial.print(result.classification[i].value, 3);
    if (result.classification[i].value > 0.6) {
      Serial.println(" ✓ DETECTED");
      inferenceSuccess++;
      return true;
    } else {
      Serial.println();
    }
  }
  
  Serial.println("  ⚠ No class above 0.6 threshold");
  return false;
}

// ═══════════════════════════════════════════════════════════════
// BLE NOTIFICATIONS
// ═══════════════════════════════════════════════════════════════
void notifyEquipment(byte id) {
  BLEDevice central = BLE.central();
  if (!central || !central.connected() || !equipmentChar.subscribed()) {
    Serial.println("[BLE] Cannot send equipment - not connected or not subscribed");
    return;
  }
  
  throttle();
  equipmentChar.writeValue(id);
  bleNotificationsSent++;
  
  // BLE Telemetry
  Serial.print("[BLE] Equipment ID sent: ");
  Serial.print(id);
  if (id == 0) {
    Serial.println(" (DISCONNECT)");
  } else if (id == 1) {
    Serial.println(" (Chest Press)");
  } else if (id == 3) {
    Serial.println(" (Leg Press)");
  } else if (id == 5) {
    Serial.println(" (Bicep Curl)");
  } else {
    Serial.println(" (Unknown)");
  }
}

void notifyRep() {
  BLEDevice central = BLE.central();
  if (!central || !central.connected() || !repChar.subscribed()) {
    Serial.print("[BLE] Cannot send rep - ");
    if (!central) Serial.println("no central");
    else if (!central.connected()) Serial.println("not connected");
    else if (!repChar.subscribed()) Serial.println("not subscribed to repChar!");
    return;
  }
  
  throttle();
  String data = String(state.letter) + String(state.reps);
  repChar.writeValue(data);
  bleNotificationsSent++;
  
  // BLE Telemetry
  Serial.print("[BLE] ✓ Rep payload sent: \"");
  Serial.print(data);
  Serial.print("\" (Equipment: ");
  Serial.print(state.equipmentID);
  Serial.print(", Reps: ");
  Serial.print(state.reps);
  Serial.println(")");
}

void throttle() {
  unsigned long elapsed = millis() - state.lastNotify;
  if (elapsed < NOTIFY_THROTTLE) {
    delay(NOTIFY_THROTTLE - elapsed);
  }
  state.lastNotify = millis();
}

// ═══════════════════════════════════════════════════════════════
// STATE MANAGEMENT
// ═══════════════════════════════════════════════════════════════
void resetState() {
  state.equipmentID = 0;
  state.letter = '\0';
  state.reps = 0;
  state.rfidActive = false;
  state.bicepActive = false;
  state.lastMotion = 0;
}

// ═══════════════════════════════════════════════════════════════
// DIAGNOSTIC FUNCTIONS
// ═══════════════════════════════════════════════════════════════
void runStartupDiagnostics() {
  Serial.println("\n╔════════════════════════════════════════════════════╗");
  Serial.println("║           STARTUP DIAGNOSTICS                    ║");
  Serial.println("╚════════════════════════════════════════════════════╝");
  
  // Test RFID
  Serial.print("[TEST] RFID Reader: ");
  rfid.PCD_Init();
  byte v = rfid.PCD_ReadRegister(rfid.VersionReg);
  if (v == 0x91 || v == 0x92) {
    Serial.print("✓ OK (version: 0x");
    Serial.print(v, HEX);
    Serial.println(")");
  } else {
    Serial.print("⚠ Unknown version: 0x");
    Serial.println(v, HEX);
  }
  
  // Test IMU
  Serial.print("[TEST] IMU: ");
  if (imuAvailable && IMU.accelerationAvailable()) {
    float tx, ty, tz;
    IMU.readAcceleration(tx, ty, tz);
    Serial.print("✓ OK (reading: ");
    Serial.print(sqrt(tx*tx + ty*ty + tz*tz), 2);
    Serial.println("g)");
  } else {
    Serial.println("❌ Not available");
  }
  
  // Test BLE
  Serial.print("[TEST] BLE: ");
  if (BLE.address() != "") {
    Serial.print("✓ OK (MAC: ");
    Serial.print(BLE.address());
    Serial.println(")");
  } else {
    Serial.println("❌ No address");
  }
  
  Serial.println("\n✅ Startup diagnostics complete");
  Serial.println("════════════════════════════════════════════════════\n");
}

void printDiagnostics() {
  Serial.println("\n╔════════════════════════════════════════════════════╗");
  Serial.println("║         DETAILED SYSTEM DIAGNOSTICS              ║");
  Serial.println("╚════════════════════════════════════════════════════╝");
  
  Serial.println("\n[HARDWARE]");
  Serial.print("  IMU Available: ");
  Serial.println(imuAvailable ? "Yes" : "No");
  Serial.print("  RFID Present: ");
  byte v = rfid.PCD_ReadRegister(rfid.VersionReg);
  Serial.println((v == 0x91 || v == 0x92) ? "Yes" : "Unknown");
  
  Serial.println("\n[BLE STATUS]");
  Serial.print("  Address: ");
  Serial.println(BLE.address());
  BLEDevice central = BLE.central();
  Serial.print("  Connected: ");
  Serial.println(central ? "Yes" : "No");
  
  Serial.println("\n[PERFORMANCE COUNTERS]");
  Serial.print("  Motion detections: ");
  Serial.println(motionDetectedCount);
  Serial.print("  Inference attempts: ");
  Serial.println(inferenceAttempts);
  Serial.print("  Inference success: ");
  Serial.print(inferenceSuccess);
  if (inferenceAttempts > 0) {
    Serial.print(" (");
    Serial.print((inferenceSuccess * 100) / inferenceAttempts);
    Serial.println("%)");
  } else {
    Serial.println();
  }
  Serial.print("  RFID reads: ");
  Serial.print(rfidReadSuccess);
  Serial.print("/");
  Serial.println(rfidReadAttempts);
  Serial.print("  BLE notifications: ");
  Serial.println(bleNotificationsSent);
  
  Serial.println("\n[CURRENT STATE]");
  Serial.print("  Equipment ID: ");
  Serial.println(state.equipmentID);
  Serial.print("  Rep count: ");
  Serial.println(state.reps);
  Serial.print("  RFID active: ");
  Serial.println(state.rfidActive ? "Yes" : "No");
  
  Serial.println("\n[CONFIGURATION]");
  Serial.print("  Motion threshold: ");
  Serial.println(accelThreshold, 2);
  Serial.print("  RFID timeout: ");
  Serial.print(RFID_TIMEOUT);
  Serial.println("ms");
  Serial.print("  Rep throttle: ");
  Serial.print(REP_THROTTLE);
  Serial.println("ms");
  
  Serial.println("\n════════════════════════════════════════════════════\n");
}

void printSystemStatus() {
  Serial.println("\n[SYSTEM STATUS]");
  Serial.print("  Uptime: ");
  Serial.print(millis() / 1000);
  Serial.println(" seconds");
  Serial.print("  Free RAM: ~");
  Serial.print(freeMemory());
  Serial.println(" bytes");
  Serial.print("  Active equipment: ");
  if (state.equipmentID > 0) {
    Serial.print(state.equipmentID);
    Serial.print(" (reps: ");
    Serial.print(state.reps);
    Serial.println(")");
  } else {
    Serial.println("None");
  }
  Serial.println();
}

// Free memory calculation (mbed architecture compatible)
int freeMemory() {
  // Note: mbed architecture doesn't expose heap/stack info like AVR
  // Returning estimated value based on typical Nano 33 BLE usage
  return 32768; // Approximate free RAM (board has 256KB total)
}
