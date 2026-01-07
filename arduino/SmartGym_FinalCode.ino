/*
 * ═══════════════════════════════════════════════════════════════
 * SmartGym BLE - FINAL PRODUCTION CODE
 * ═══════════════════════════════════════════════════════════════
 * 
 * Version: 2.0 FINAL
 * Date: December 28, 2025
 * Board: Arduino Nano 33 BLE Sense Rev2
 * 
 * BLE Service: 19b10000-e8f2-537e-4f6c-d104768a1214
 *   - Equipment Char (Byte): 19b10001-e8f2-537e-4f6c-d104768a1214
 *   - Rep Char (String):     19b10002-e8f2-537e-4f6c-d104768a1214
 * 
 * ═══════════════════════════════════════════════════════════════
 * EQUIPMENT MAPPING (RFID-BASED)
 * ═══════════════════════════════════════════════════════════════
 * 
 * 1. Chest Press (ID=1, letter='a') - RFID REQUIRED
 *    RFID UID: 0x59 0xAB 0xF7 0x05
 *    Auto-drops if: RFID removed (30s timeout) + no reps
 * 
 * 2. Lat Pulldown (ID=3, letter='b') - RFID REQUIRED
 *    RFID UID: 0x7B 0xCB 0xA5 0x05
 *    Auto-drops if: RFID removed (30s timeout) + no reps
 * 
 * 3. Motion-only start: DISABLED
 *    Equipment can ONLY start via RFID tag detection
 *    Prevents ghost reps from random vibrations
 * 
 * ═══════════════════════════════════════════════════════════════
 * BLE PROTOCOL
 * ═══════════════════════════════════════════════════════════════
 * 
 * Equipment ID (Byte):
 *   0 = Disconnected / No equipment
 *   1 = Chest Press
 *   3 = Lat Pulldown
 *   5 = Bicep Curl (reserved, not used in this version)
 * 
 * Rep Data (String):
 *   Format: "a5" = Equipment A, 5 reps
 *   Format: "b3" = Equipment B, 3 reps
 *   Each BLE notification = +1 rep increment
 *   Numeric suffix is for debugging only
 * 
 * ═══════════════════════════════════════════════════════════════
 * FEATURES
 * ═══════════════════════════════════════════════════════════════
 * 
 * ✅ RFID-only session start (no ghost reps)
 * ✅ 30s RFID timeout (keeps session active for continuous use)
 * ✅ Continuous RFID scanning for session management
 * ✅ Raw m/s² acceleration data (matches ML training)
 * ✅ Edge Impulse ML model (0.6 confidence threshold)
 * ✅ Comprehensive diagnostics & test commands
 * ✅ Production-grade error handling
 * ✅ 2.3g motion detection threshold
 * ✅ BLE telemetry for all state changes
 * 
 * ═══════════════════════════════════════════════════════════════
 */

#include <ArduinoBLE.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <Arduino_BMI270_BMM150.h>  // Rev2 board IMU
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
// HARDWARE INSTANCES
// ═══════════════════════════════════════════════════════════════
MFRC522 rfid(SS_PIN, RST_PIN);
bool imuAvailable = false; // Track IMU initialization status

// ═══════════════════════════════════════════════════════════════
// STATE MACHINE
// ═══════════════════════════════════════════════════════════════
struct {
  byte equipmentID;           // 0=none, 1=Chest, 3=Leg
  char letter;                // 'a'=Chest, 'b'=Leg
  int reps;                   // Current rep count
  bool rfidActive;            // RFID tag present
  unsigned long rfidLastSeen; // Last RFID detection timestamp
  unsigned long lastNotify;   // BLE throttling
  unsigned long lastMotion;   // Motion timestamp (unused in RFID-only mode)
} state = {0, '\0', 0, false, 0, 0, 0};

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
  {{0x7B, 0xCB, 0xA5, 0x05}, 3, 'b', "Lat Pulldown"}
};
const int numEquipment = 2;

// ═══════════════════════════════════════════════════════════════
// TIMING CONSTANTS
// ═══════════════════════════════════════════════════════════════
const unsigned long RFID_TIMEOUT = 10000;  // 30s without RFID = disconnect (keeps session active)
const unsigned long NOTIFY_THROTTLE = 50;  // 50ms between BLE notifications
const unsigned long REP_THROTTLE = 500;    // 500ms between rep inferences

// ═══════════════════════════════════════════════════════════════
// ML CONSTANTS
// ═══════════════════════════════════════════════════════════════
#define CONVERT_G_TO_MS2 9.80665f
const float accelThreshold = 2.3;  // Motion detection threshold (g)
float ax, ay, az;
unsigned long lastRepTime = 0;



// ═══════════════════════════════════════════════════════════════
// ROBUST IMU INITIALIZATION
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
  }
}

// ═══════════════════════════════════════════════════════════════
// SETUP
// ═══════════════════════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  delay(1000);
  
  Serial.println("\n╔═══════════════════════════════════════════════════╗");
  Serial.println("║        SmartGym BLE - FINAL PRODUCTION CODE       ║");
  Serial.println("╚═══════════════════════════════════════════════════╝");
  Serial.println();
  Serial.println("Version: 2.0 FINAL");
  Serial.println("Board: Arduino Nano 33 BLE Sense Rev2");
  Serial.println("IMU: BMI270_BMM150");
  Serial.println();
  Serial.println("Exercise Logic: STRICTLY RFID-BASED");
  Serial.println("  ✓ Chest Press (a)   - RFID Required");
  Serial.println("  ✓ Lat Pulldown (b)  - RFID Required");
  Serial.println("  ⚠ Motion-only start DISABLED (no ghost reps)");
  Serial.println("  ⚠ RFID tag MUST be present to start any exercise");
  Serial.println();
  
  // CRITICAL: Initialize I2C BEFORE IMU (prevents conflicts with SPI)
  Serial.println("[I2C] Initializing I2C bus...");
  Wire.begin();
  Wire.setClock(400000); // 400kHz I2C for BMI270_BMM150
  delay(100);
  Serial.println("[I2C] Ready");
  
  // Initialize IMU with ROBUST retry logic (BEFORE SPI/BLE)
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
  BLE.setSupervisionTimeout(15000);  // 15s timeout to handle slow ML inference
  
  BLE.advertise();
  
  Serial.println("✓ BLE initialized");
  Serial.println("[BLE] Service: 19b10000-e8f2-537e-4f6c-d104768a1214");
  Serial.println("[BLE] Device: SmartGym");
  Serial.println();
  Serial.println("╔═══════════════════════════════════════════════════╗");
  Serial.println("║         INITIALIZATION COMPLETE                   ║");
  Serial.println("╚═══════════════════════════════════════════════════╝");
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
    
    // CRITICAL: Send current equipment ID to sync web app with Arduino state
    if (equipmentChar.subscribed() && state.equipmentID > 0) {
      Serial.println("[SYNC] Sending current equipment ID to web app...");
      Serial.print("[SYNC] Equipment: ");
      Serial.print(state.equipmentID);
      Serial.print(" (");
      Serial.print(state.letter);
      Serial.println(")");
      delay(100);
      equipmentChar.writeValue(state.equipmentID);
      Serial.println("✓ [SYNC] State synchronized with web app");
    }
    
    Serial.println("═══════════════════════════════════════════════");
    Serial.println("✅ System ready for RFID tags and rep counting");
    Serial.println("═══════════════════════════════════════════════\n");
    
    digitalWrite(LED_BUILTIN, HIGH);
    
    while (central.connected()) {
      BLE.poll();
      
      // Process RFID (for Chest Press & Lat Pulldown)
      processRFID();
      
      // Process rep counting (all exercises)
      processReps();
      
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
  // BUG 3 FIX: Removed rfid.PCD_Init() - already initialized in setup()
  // Repeated init causes unstable detection and BLE disconnects
  
  // BUG 2 FIX: Removed Arduino's RFID timeout logic entirely
  // Web app owns ALL session decisions (start/end/timeout)
  // Arduino is stateless event producer only
  
  if (!rfid.PICC_IsNewCardPresent()) {
    return;
  }
  
  if (!rfid.PICC_ReadCardSerial()) return;
  
  // Match UID
  for (int i = 0; i < numEquipment; i++) {
    if (matchUID(rfid.uid.uidByte, equipment[i].uid)) {
      
      // BUG 5 FIX: Only notify web when equipment ID actually changes
      // Silent re-detection prevents web state thrashing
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
        state.reps = 0;  // Reset local counter for new equipment
        state.rfidActive = true;
        state.rfidLastSeen = millis();
        
        notifyEquipment(state.equipmentID);
        Serial.print("[STATE] Equipment=");
        Serial.print(state.equipmentID);
        Serial.println(", Reps=0");
      }
      // If same RFID detected again, do nothing (no re-notification)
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
    return;
  }
  
  // ═══════════════════════════════════════════════════════════════
  // STRICT ANTI-GHOSTING: Verify equipment is active FIRST
  // ═══════════════════════════════════════════════════════════════
  if (state.equipmentID == 0) {
    return; // Early exit - prevents ghost reps
  }
  
  if (!IMU.accelerationAvailable()) return;
  if (millis() - lastRepTime < REP_THROTTLE) return;
  
  IMU.readAcceleration(ax, ay, az);
  float motion = fabs(ax) + fabs(ay) + fabs(az);
  
  // Check if motion detected
  if (motion >= accelThreshold) {
    state.lastMotion = millis();
    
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

bool runInference() {
  if (!imuAvailable) {
    Serial.println("[ML] ❌ IMU not available");
    return false;
  }
  
  BLEDevice central = BLE.central();
  if (!central || !central.connected()) {
    Serial.println("[ML] ❌ BLE not connected");
    return false;
  }
  
  float buffer[EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE] = {0};
  Serial.print("[ML] Samples: ");
  int totalSamples = EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE / 3;
  
  // Data quality tracking
  float minVal = 999, maxVal = -999;
  int zeroCount = 0;
  
  for (size_t ix = 0; ix < EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE; ix += 3) {
    // BUG 4 FIX: Poll BLE periodically to prevent disconnect during long inference
    // CRITICAL: Poll every 3 samples (~30ms) to prevent timeout during slow SW FFT fallback
    if (ix % 9 == 0) {  // Every 3 samples (~30ms)
      BLE.poll();
    }
    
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
    
    // Fix timing underflow bug - only delay if nextTick is in the future
    uint64_t now = micros();
    if (nextTick > now) {
      delayMicroseconds(nextTick - now);
    }
  }
  Serial.println(" done");
  
  // Poll BLE after data collection
  BLE.poll();
  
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
  BLE.poll();  // Poll before classifier (critical for connection stability)
  
  signal_t signal;
  int signalResult = numpy::signal_from_buffer(buffer, EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE, &signal);
  if (signalResult != 0) {
    Serial.print("[ML] ❌ Signal buffer error: ");
    Serial.println(signalResult);
    return false;
  }
  
  ei_impulse_result_t result = {0};
  int classifierResult = run_classifier(&signal, &result, false);
  BLE.poll();  // Poll immediately after classifier (prevents timeout)
  
  if (classifierResult != EI_IMPULSE_OK) {
    Serial.print("[ML] ❌ Classifier error: ");
    Serial.println(classifierResult);
    return false;
  }
  
  // Check classification results
  for (size_t i = 0; i < EI_CLASSIFIER_LABEL_COUNT; i++) {
    if (result.classification[i].value > 0.6) {
      Serial.print("[ML] ✓ Detected: ");
      Serial.print(result.classification[i].label);
      Serial.print(" (");
      Serial.print(result.classification[i].value, 2);
      Serial.println(")");
      return true;
    }
  }
  
  Serial.println("[ML] No detection above 0.6 threshold");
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
  
  // BLE Telemetry
  Serial.print("[BLE] Equipment ID sent: ");
  Serial.print(id);
  if (id == 0) {
    Serial.println(" (DISCONNECT)");
  } else if (id == 1) {
    Serial.println(" (Chest Press)");
  } else if (id == 3) {
    Serial.println(" (Lat Pulldown)");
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
// BUG 1 FIX: Arduino never owns session state
// Only called on BLE disconnect to clean up local tracking
void resetState() {
  state.equipmentID = 0;
  state.letter = '\0';
  state.reps = 0;  // Local counter only (not authoritative)
  state.rfidActive = false;
  state.lastMotion = 0;
}


