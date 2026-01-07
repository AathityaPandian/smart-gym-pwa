/*
 * SmartGym BLE - Stateless Event Emitter (Aligned with Website Logic)
 * 
 * Board: Arduino Nano 33 BLE Sense
 * 
 * BLE Service: 19b10000-e8f2-537e-4f6c-d104768a1214
 *   - Equipment Char (Byte): 19b10001-e8f2-537e-4f6c-d104768a1214
 *   - Rep Char (String):     19b10002-e8f2-537e-4f6c-d104768a1214
 * 
 * ARCHITECTURE:
 * ✅ Arduino = Stateless event emitter (RFID scans + rep detections)
 * ✅ Website = Owns ALL logic (timeouts, validation, switching, session management)
 * 
 * EQUIPMENT:
 * 1. Chest Press (ID=1, letter='a') - RFID: 0x59ABF705
 * 2. Lat Pulldown (ID=3, letter='b') - RFID: 0x7BCBA505
 * 3. Bicep Curl (ID=5, letter='c') - Motion-only, no RFID
 * 
 * CHANGES FROM PREVIOUS VERSION:
 * ✅ Removed Arduino-side timeout logic (website handles adaptive timeout)
 * ✅ Removed auto-drop logic (website decides when to drop)
 * ✅ Continuous RFID scanning (no blocking, website filters)
 * ✅ Simplified rep counting (just emit, don't manage state)
 * ✅ Send Equipment ID=0 when RFID removed (website decides next action)
 * 
 * Rep Format: "a1" = Equipment A, rep #1
 */

#include <ArduinoBLE.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <Arduino_BMI270_BMM150.h>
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
bool imuAvailable = false;

// ═══════════════════════════════════════════════════════════════
// STATELESS TRACKING (for rep counter only, not session management)
// ═══════════════════════════════════════════════════════════════
struct {
  byte lastRFIDSeen;          // Last RFID ID seen (for edge detection)
  unsigned long rfidLastSeen; // Timestamp for 500ms debounce
  unsigned long rfidLastSent; // Last time we sent RFID presence update
  int repCounter;             // Debug counter (numeric suffix in "a5", "b12")
  unsigned long lastRepTime;  // Throttle rep detection
  unsigned long lastEquipmentNotify;  // Throttle RFID notifications
  unsigned long lastRepNotify;        // Throttle rep notifications (separate!)
} tracking = {0, 0, 0, 0, 0, 0, 0};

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

// Bicep Curl constants (motion-only, no RFID)
const byte BICEP_ID = 5;
const char BICEP_LETTER = 'c';

// ═══════════════════════════════════════════════════════════════
// TIMING
// ═══════════════════════════════════════════════════════════════
const unsigned long RFID_DEBOUNCE = 500;  // 500ms debounce for RFID removal
const unsigned long REP_THROTTLE = 500;   // 500ms between rep detections
const unsigned long EQUIPMENT_NOTIFY_THROTTLE = 52; // 52ms between RFID notifications
const unsigned long REP_NOTIFY_THROTTLE = 55;       // 55ms between rep notifications

// ═══════════════════════════════════════════════════════════════
// ML CONSTANTS
// ═══════════════════════════════════════════════════════════════
#define CONVERT_G_TO_MS2 9.80665f
const float accelThreshold = 2.3;
static const float means[] = {1.841, -4.7237, 1.3253, 13.3613, 3.7575, 6.2802};
static const float std_devs[] = {7.7014, 5.7553, 3.1505, 53.7929, 40.4529, 96.1822};
float ax, ay, az;

// ═══════════════════════════════════════════════════════════════
// DIAGNOSTICS
// ═══════════════════════════════════════════════════════════════
unsigned long motionDetectedCount = 0;
unsigned long rfidEventsCount = 0;
unsigned long repEventsCount = 0;

// ═══════════════════════════════════════════════════════════════
// ROBUST IMU INITIALIZATION
// ═══════════════════════════════════════════════════════════════
void initializeIMU() {
  Serial.println("[IMU] Initializing BMI270_BMM150...");
  const int MAX_ATTEMPTS = 5;
  int attempt = 0;
  
  while (attempt < MAX_ATTEMPTS && !imuAvailable) {
    attempt++;
    Serial.print("[IMU] Attempt ");
    Serial.print(attempt);
    Serial.print("/");
    Serial.print(MAX_ATTEMPTS);
    Serial.print("... ");
    
    if (attempt == 1) {
      Wire.setClock(400000);
      delay(100);
    } else if (attempt == 2) {
      Serial.println("FAILED - Trying 100kHz");
      Wire.setClock(100000);
      delay(150);
      Serial.print("[IMU] Attempt ");
      Serial.print(attempt);
      Serial.print("/");
      Serial.print(MAX_ATTEMPTS);
      Serial.print(" (100kHz)... ");
    } else if (attempt == 3) {
      Serial.println("FAILED - Trying 50kHz");
      Wire.setClock(50000);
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
      Serial.println("FAILED - Final attempt");
      delay(500);
      Serial.print("[IMU] Attempt ");
      Serial.print(attempt);
      Serial.print("/");
      Serial.print(MAX_ATTEMPTS);
      Serial.print(" (final)... ");
    }
    
    if (IMU.begin()) {
      imuAvailable = true;
      Serial.println("✓ SUCCESS");
      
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
        
        if (magnitude < 0.5 || magnitude > 1.5) {
          Serial.println("⚠ [IMU] Warning: Unusual magnitude");
        } else {
          Serial.println("✓ [IMU] Sensor validated");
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
    Serial.println("❌ IMU INITIALIZATION FAILED");
    Serial.println("[IMU] Rep counting will be DISABLED");
    Serial.println("[IMU] RFID equipment will still work");
  }
}

// ═══════════════════════════════════════════════════════════════
// SETUP
// ═══════════════════════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  delay(1000);
  
  Serial.println("\n=== SmartGym BLE - Stateless Event Emitter ===");
  Serial.println("Board: Arduino Nano 33 BLE Sense Rev2");
  Serial.println("Architecture: STATELESS (website owns all logic)");
  Serial.println("Equipment:");
  Serial.println("  • Chest Press (ID=1, 'a') - RFID 0x59ABF705");
  Serial.println("  • Lat Pulldown (ID=3, 'b') - RFID 0x7BCBA505");
  Serial.println("  • Bicep Curl (ID=5, 'c') - Motion-only");
  Serial.println();
  
  // Initialize I2C BEFORE IMU
  Serial.println("[I2C] Initializing...");
  Wire.begin();
  Wire.setClock(400000);
  delay(100);
  Serial.println("[I2C] Ready");
  
  // Initialize IMU
  initializeIMU();
  
  // Initialize SPI AFTER IMU
  Serial.println("[RFID] Initializing...");
  SPI.begin();
  delay(50);
  rfid.PCD_Init();
  Serial.println("[RFID] Ready");
  
  // Initialize BLE LAST
  Serial.println("[BLE] Initializing...");
  if (!BLE.begin()) {
    Serial.println("❌ BLE failed - halting");
    while(1) { delay(1000); }
  }
  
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
  Serial.println("✓ I2C: Ready");
  Serial.print("✓ IMU: ");
  Serial.println(imuAvailable ? "Ready" : "Unavailable (reps disabled)");
  Serial.println("✓ RFID: Ready");
  Serial.println("✓ BLE: Advertising");
  Serial.println();
  Serial.println("⏳ Waiting for connection...");
  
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
    Serial.print("[BLE] Central: ");
    Serial.println(central.address());
    Serial.println("✅ System ready - emitting RFID and rep events");
    Serial.println("═══════════════════════════════════════════════\n");
    
    digitalWrite(LED_BUILTIN, HIGH);
    
    // Wait for subscriptions
    unsigned long subStart = millis();
    while (millis() - subStart < 5000) {
      BLE.poll();
      if (equipmentChar.subscribed() && repChar.subscribed()) {
        Serial.println("✓ [BLE] Both characteristics subscribed!");
        break;
      }
      delay(100);
    }
    
    while (central.connected()) {
      BLE.poll();
      
      // Continuous RFID scanning (website handles all logic)
      scanRFID();
      
      // Continuous rep detection (website handles all logic)
      detectReps();
      
      delay(10);
    }
    
    // ═══════════════════════════════════════════════════════════════
    // ROBUST DISCONNECT HANDLING - Ensure re-advertising always works
    // ═══════════════════════════════════════════════════════════════
    Serial.println("\n[BLE] ══════════════════════════════════════════");
    Serial.println("[BLE] CONNECTION LOST - Cleaning up...");
    Serial.println("[BLE] ══════════════════════════════════════════");
    
    digitalWrite(LED_BUILTIN, LOW);
    
    // Reset tracking on disconnect
    tracking.lastRFIDSeen = 0;
    tracking.rfidLastSeen = 0;
    tracking.repCounter = 0;
    
    Serial.println("[BLE] Reset tracking data");
    
    // Force BLE cleanup
    BLE.poll();
    delay(200);
    
    // Restart advertising (multiple calls are safe)
    Serial.println("[BLE] Restarting advertisement...");
    BLE.advertise();
    delay(100);
    Serial.println("[BLE] ✓ Advertisement restarted");
    
    Serial.println("[BLE] ✅ Ready for new connection");
    Serial.println("[BLE] ══════════════════════════════════════════\n");
    
    // Additional delay to ensure cleanup completes
    delay(300);
  }
  
  // Small delay when not connected to prevent tight loop
  delay(100);
}

// ═══════════════════════════════════════════════════════════════
// CONTINUOUS RFID SCANNING (Stateless)
// ═══════════════════════════════════════════════════════════════
void scanRFID() {
  BLE.poll();
  rfid.PCD_Init();
  
  // Check for RFID presence
  if (!rfid.PICC_IsNewCardPresent()) {
    // No card present - check if we need to send ID=0 (removal event)
    if (tracking.lastRFIDSeen != 0 && (millis() - tracking.rfidLastSeen > RFID_DEBOUNCE)) {
      Serial.println("\n📡 [RFID EVENT] Tag removed → Sending ID=0");
      notifyEquipment(0);
      tracking.lastRFIDSeen = 0;
      rfidEventsCount++;
    }
    return;
  }
  
  if (!rfid.PICC_ReadCardSerial()) return;
  
  // Match UID to equipment
  for (int i = 0; i < numEquipment; i++) {
    if (matchUID(rfid.uid.uidByte, equipment[i].uid)) {
      tracking.rfidLastSeen = millis();
      
      // Send equipment ID on first detection OR every 2 seconds as heartbeat
      // This keeps website informed that RFID is still present
      bool isNewRFID = (tracking.lastRFIDSeen != equipment[i].id);
      bool needsHeartbeat = (millis() - tracking.rfidLastSent > 2000);
      
      if (isNewRFID || needsHeartbeat) {
        if (isNewRFID) {
          Serial.print("\n📡 [RFID EVENT] ");
          Serial.print(equipment[i].name);
          Serial.print(" detected → Sending ID=");
          Serial.println(equipment[i].id);
        } else {
          Serial.print("📡 [RFID HEARTBEAT] ");
          Serial.print(equipment[i].name);
          Serial.println(" still present");
        }
        
        notifyEquipment(equipment[i].id);
        tracking.lastRFIDSeen = equipment[i].id;
        tracking.rfidLastSent = millis();
        rfidEventsCount++;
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
// CONTINUOUS REP DETECTION (Stateless) - Uses buffer approach like working code
// ═══════════════════════════════════════════════════════════════
void detectReps() {
  if (!imuAvailable) return;
  if (!IMU.accelerationAvailable()) return;
  if (millis() - tracking.lastRepTime < REP_THROTTLE) return;
  
  IMU.readAcceleration(ax, ay, az);
  float motion = fabs(ax) + fabs(ay) + fabs(az);
  
  if (motion >= accelThreshold) {
    motionDetectedCount++;
    
    Serial.println("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    Serial.print("🏋️ [MOTION] Detected: ");
    Serial.print(motion, 2);
    Serial.print("g (threshold: ");
    Serial.print(accelThreshold, 2);
    Serial.println("g)");
    Serial.println("[ML] Collecting samples...");
    unsigned long inferenceStart = millis();
    
    // Pre-collect ALL samples into buffer (like working code)
    float buffer[EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE] = {0};
    int successful_samples = 0;
    
    for (size_t ix = 0; ix < EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE; ix += 3) {
      // Keep BLE alive during sampling
      if (ix % 15 == 0) BLE.poll();
      
      uint64_t next_tick = micros() + (EI_CLASSIFIER_INTERVAL_MS * 1000);
      
      // Try to get sample with simple retry
      bool got_sample = false;
      for (int retry = 0; retry < 2; retry++) {
        if (IMU.accelerationAvailable()) {
          if (IMU.readAcceleration(ax, ay, az)) {
            buffer[ix + 0] = ax * CONVERT_G_TO_MS2;
            buffer[ix + 1] = ay * CONVERT_G_TO_MS2;
            buffer[ix + 2] = az * CONVERT_G_TO_MS2;
            got_sample = true;
            successful_samples++;
            break;
          }
        }
        if (!got_sample && retry == 0) delay(1);
      }
      
      // Use previous or default if failed
      if (!got_sample) {
        if (ix > 0) {
          buffer[ix + 0] = buffer[ix - 3];
          buffer[ix + 1] = buffer[ix - 2];
          buffer[ix + 2] = buffer[ix - 1];
        } else {
          buffer[ix + 0] = 0;
          buffer[ix + 1] = 0;
          buffer[ix + 2] = -9.8;
        }
      }
      
      while (micros() < next_tick) { /* wait */ }
    }
    
    Serial.print("[ML] Collected ");
    Serial.print(successful_samples);
    Serial.println(" samples");
    
    // Run ML inference on pre-collected buffer
    if (runInference(buffer)) {
      unsigned long inferenceTime = millis() - inferenceStart;
      Serial.print("[ML] Inference completed in ");
      Serial.print(inferenceTime);
      Serial.println("ms");
      tracking.repCounter++;
      
      // Determine equipment letter based on last RFID seen
      char repLetter = BICEP_LETTER;
      for (int i = 0; i < numEquipment; i++) {
        if (tracking.lastRFIDSeen == equipment[i].id) {
          repLetter = equipment[i].letter;
          break;
        }
      }
      
      Serial.println("\n✅ [REP EVENT] Rep detected!");
      Serial.print("[REP] Letter: ");
      Serial.print(repLetter);
      Serial.print(", Counter: ");
      Serial.println(tracking.repCounter);
      Serial.println("[REP] Sending to website...");
      
      notifyRep(repLetter, tracking.repCounter);
      tracking.lastRepTime = millis();
      repEventsCount++;
      
      Serial.println("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    } else {
      Serial.println("\n❌ [ML] No rep detected");
      Serial.println("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// ML INFERENCE - Uses pre-collected buffer (like working code)
// ═══════════════════════════════════════════════════════════════
bool runInference(float *buffer) {
  // Create signal from pre-collected buffer
  signal_t signal;
  int err = numpy::signal_from_buffer(buffer, EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE, &signal);
  if (err != 0) {
    Serial.print("[ML] Signal creation failed: ");
    Serial.println(err);
    return false;
  }
  
  // Keep BLE alive before inference
  BLE.poll();
  
  // Run classifier on pre-collected data
  ei_impulse_result_t result = {0};
  EI_IMPULSE_ERROR res = run_classifier(&signal, &result, false);
  
  // Keep BLE alive after inference
  BLE.poll();
  
  if (res != EI_IMPULSE_OK) {
    Serial.print("[ML] ERROR: ");
    Serial.println(res);
    return false;
  }
  
  Serial.println("[ML] Inference results:");
  for (size_t ix = 0; ix < EI_CLASSIFIER_LABEL_COUNT; ix++) {
    Serial.print("  ");
    Serial.print(result.classification[ix].label);
    Serial.print(": ");
    Serial.print(result.classification[ix].value * 100, 2);
    Serial.println("%");
  }
  
  // Check for rep detection
  float maxConfidence = 0;
  int maxIndex = -1;
  
  for (size_t ix = 0; ix < EI_CLASSIFIER_LABEL_COUNT; ix++) {
    if (result.classification[ix].value > maxConfidence) {
      maxConfidence = result.classification[ix].value;
      maxIndex = ix;
    }
  }
  
  // Rep detected if confidence > 0.5 and not "idle" class
  if (maxConfidence > 0.5 && maxIndex >= 0) {
    const char* label = result.classification[maxIndex].label;
    if (strcmp(label, "idle") != 0 && strcmp(label, "noise") != 0) {
      Serial.print("[ML] ✓ Rep confirmed: ");
      Serial.print(label);
      Serial.print(" (confidence: ");
      Serial.print(maxConfidence * 100, 2);
      Serial.println("%)");
      return true;
    }
  }
  
  return false;
}

// ═══════════════════════════════════════════════════════════════
// BLE NOTIFICATIONS
// ═══════════════════════════════════════════════════════════════
void notifyEquipment(byte id) {
  if (millis() - tracking.lastEquipmentNotify < EQUIPMENT_NOTIFY_THROTTLE) {
    Serial.println("  ⚠️ Equipment notification throttled");
    return;
  }
  
  equipmentChar.writeValue(id);
  tracking.lastEquipmentNotify = millis();
  BLE.poll();
  Serial.println("  ✓ Equipment notification sent");
}

void notifyRep(char letter, int count) {
  if (millis() - tracking.lastRepNotify < REP_NOTIFY_THROTTLE) {
    Serial.println("  ⚠️ Rep notification throttled");
    return;
  }
  
  char buffer[10];
  snprintf(buffer, sizeof(buffer), "%c%d", letter, count);
  repChar.writeValue(buffer);
  tracking.lastRepNotify = millis();
  BLE.poll();
  Serial.print("  ✓ Rep notification sent: ");
  Serial.println(buffer);
}
