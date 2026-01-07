/*
 * SmartGym BLE - SIMPLIFIED (Prototype)
 * 
 * Design: Arduino sends RAW events only. Web handles ALL logic.
 * 
 * Board: Arduino Nano 33 BLE Sense Rev2
 * 
 * BLE Service: 19b10000-e8f2-537e-4f6c-d104768a1214
 *   - Equipment Char (Byte): 19b10001 (sends: 0=none, 1, 3, 5)
 *   - Rep Char (String):     19b10002 (sends: "a1", "b2", "c3")
 * 
 * EQUIPMENT:
 * 1 = Chest Press     (RFID: 59 AB F7 05) → letter 'a'
 * 3 = Lat Pulldown   (RFID: 7B CB A5 05) → letter 'b'
 * 5 = Bicep Curl     (Motion only)       → letter 'c'
 * 
 * WHAT ARDUINO DOES:
 * - Send Equipment ID when RFID detected/removed
 * - Send rep events: "a1", "a2", "a3" as detected
 * 
 * WHAT ARDUINO DOES NOT DO:
 * - No timers
 * - No session management
 * - No auto-drop logic
 * - Web handles everything
 */

#include <ArduinoBLE.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <Arduino_BMI270_BMM150.h>

// Edge Impulse configuration - suppress RFFT warnings
#define EI_CLASSIFIER_PRINT_STATE 0
#define EIDSP_QUANTIZE_FILTERBANK 0
#define EIDSP_PRINT_WARNINGS 0  // Disable all warnings
#define EI_LOG_LEVEL EI_LOG_LEVEL_ERROR  // Only show errors
#include <Repitition-counter_inferencing.h>

// ═══════════════════════════════════════════════════════════════
// HARDWARE PINS
// ═══════════════════════════════════════════════════════════════
#define RST_PIN 9
#define SS_PIN 10

// ═══════════════════════════════════════════════════════════════
// BLE
// ═══════════════════════════════════════════════════════════════
BLEService gymService("19b10000-e8f2-537e-4f6c-d104768a1214");
BLEByteCharacteristic equipmentChar("19b10001-e8f2-537e-4f6c-d104768a1214", BLERead | BLENotify);
BLEStringCharacteristic repChar("19b10002-e8f2-537e-4f6c-d104768a1214", BLERead | BLENotify, 10);

// ═══════════════════════════════════════════════════════════════
// HARDWARE
// ═══════════════════════════════════════════════════════════════
MFRC522 rfid(SS_PIN, RST_PIN);
bool imuAvailable = false;

// ═══════════════════════════════════════════════════════════════
// STATE (Minimal - NO LOGIC, ONLY FOR TRACKING LAST SENT)
// ═══════════════════════════════════════════════════════════════
int repCount = 0;                    // Rep counter (just for serial numbering)
unsigned long lastRepTime = 0;       // Anti-bounce for ML
unsigned long lastRFIDNotification = 0;  // Track last RFID notification sent
unsigned long lastMotionNotification = 0; // Track last motion notification sent
const unsigned long NOTIFICATION_COOLDOWN = 1000; // 1s between equipment notifications

// ═══════════════════════════════════════════════════════════════
// RFID DATABASE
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

const byte BICEP_ID = 5;
const char BICEP_LETTER = 'c';

// Last detected equipment (for removal detection only)
byte lastDetectedRFID = 0;
unsigned long lastRFIDDetectionTime = 0;
unsigned long lastRFIDReadAttempt = 0;  // Track last RFID read attempt
const unsigned long RFID_TIMEOUT = 2000; // 2s to confirm removal
const unsigned long RFID_READ_INTERVAL = 100; // 100ms between RFID reads

// ═══════════════════════════════════════════════════════════════
// ML SETTINGS
// ═══════════════════════════════════════════════════════════════
#define CONVERT_G_TO_MS2 9.80665f
const float accelThreshold = 1.8;
const unsigned long REP_DEBOUNCE = 500; // 500ms between reps

// ML buffer
static float features[EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE];
static unsigned long feature_ix = 0;
static unsigned long last_sample_ms = 0;

// ═══════════════════════════════════════════════════════════════
// SETUP
// ═══════════════════════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  while (!Serial && millis() < 3000);
  
  Serial.println("SmartGym Simple - Raw Events Only");
  Serial.println("==================================");
  
  // Initialize I2C first
  Wire.begin();
  delay(100);
  
  // Initialize IMU
  if (!IMU.begin()) {
    Serial.println("❌ IMU failed");
    imuAvailable = false;
  } else {
    Serial.println("✅ IMU initialized");
    imuAvailable = true;
  }
  
  // Initialize SPI for RFID
  SPI.begin();
  delay(100);
  
  // Initialize RFID
  rfid.PCD_Init();
  delay(100);
  Serial.println("✅ RFID initialized");
  
  // Initialize BLE
  if (!BLE.begin()) {
    Serial.println("❌ BLE failed");
    while (1);
  }
  
  BLE.setLocalName("SmartGym");
  BLE.setDeviceName("SmartGym");
  BLE.setAdvertisedService(gymService);
  
  gymService.addCharacteristic(equipmentChar);
  gymService.addCharacteristic(repChar);
  BLE.addService(gymService);
  
  equipmentChar.writeValue(0);
  repChar.writeValue("");
  
  BLE.advertise();
  Serial.println("✅ BLE advertising");
  Serial.println("==================================");
}

// ═══════════════════════════════════════════════════════════════
// MAIN LOOP
// ═══════════════════════════════════════════════════════════════
void loop() {
  BLEDevice central = BLE.central();
  
  if (central) {
    Serial.print("📱 Connected: ");
    Serial.println(central.address());
    
    while (central.connected()) {
      // ════════════════════════════════════════════════════════════════════════════
      // CRITICAL: RFID MUST BE CHECKED FIRST (highest priority for removal detection)
      // ════════════════════════════════════════════════════════════════════════════
      checkRFID();  // Continuous scanning - detects removal within 2s
      
      BLE.poll();  // Handle BLE events
      
      if (imuAvailable) {
        checkMotion();
      }
      delay(10);
    }
    
    Serial.println("📱 Disconnected");
    resetState();
  }
}

// ═══════════════════════════════════════════════════════════════
// RFID DETECTION - PURE EVENT PRODUCER (NO STATE DECISIONS)
// Arduino sends ALL RFID events. Web decides what to do.
// ═══════════════════════════════════════════════════════════════
void checkRFID() {
  unsigned long now = millis();
  
  // Throttle RFID reads to prevent SPI bus hammering
  if (now - lastRFIDReadAttempt < RFID_READ_INTERVAL) {
    // Still check for removal timeout even when not reading
    if (lastDetectedRFID > 0 && (now - lastRFIDDetectionTime > RFID_TIMEOUT)) {
      equipmentChar.writeValue(0);
      Serial.println("🔓 RFID removed → Sent to web");
      lastDetectedRFID = 0;
      lastRFIDDetectionTime = 0;
    }
    return;
  }
  lastRFIDReadAttempt = now;
  
  // Check if new card is present and readable
  if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
    // Check which equipment matches this UID
    for (int i = 0; i < numEquipment; i++) {
      if (memcmp(rfid.uid.uidByte, equipment[i].uid, 4) == 0) {
        byte detectedID = equipment[i].id;
        
        // Update last detection time (continuous presence)
        lastRFIDDetectionTime = now;
        
        // Send equipment ID only if:
        // 1. First detection (lastDetectedRFID == 0), OR
        // 2. Different equipment detected, OR
        // 3. Enough time passed for notification (throttling)
        if (lastDetectedRFID != detectedID) {
          // New equipment detected
          equipmentChar.writeValue(detectedID);
          lastRFIDNotification = now;
          lastDetectedRFID = detectedID;
          
          Serial.print("🏋️ RFID: ");
          Serial.print(equipment[i].name);
          Serial.print(" (ID=");
          Serial.print(detectedID);
          Serial.println(") → Sent to web");
        } else if (now - lastRFIDNotification > NOTIFICATION_COOLDOWN) {
          // Same equipment, but send periodic update (optional, for keepalive)
          // Commented out to reduce BLE traffic - web handles presence via timeout
          // equipmentChar.writeValue(detectedID);
          // lastRFIDNotification = now;
        }
        
        break;
      }
    }
    
    // Halt PICC and stop crypto to prepare for next detection cycle
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
  }
  
  // ════════════════════════════════════════════════════════════════════════════
  // STRICT RFID REMOVAL DETECTION
  // ════════════════════════════════════════════════════════════════════════════
  // Detect RFID removal and immediately notify web to prevent "Resting Loops"
  // Only send removal if:
  // 1. We had a card detected (lastDetectedRFID > 0), AND
  // 2. No successful reads for RFID_TIMEOUT duration (2 seconds)
  if (lastDetectedRFID > 0 && (now - lastRFIDDetectionTime > RFID_TIMEOUT)) {
    // Send removal event (ID=0) immediately
    equipmentChar.writeValue(0);
    Serial.println("🔓 *** STRICT REMOVAL DETECTED ***");
    Serial.print("🔓 RFID ID ");
    Serial.print(lastDetectedRFID);
    Serial.println(" removed → Disconnect sent to web");
    Serial.println("⏳ Waiting for next RFID tag...");
    
    lastDetectedRFID = 0;
    lastRFIDDetectionTime = 0;
  }
}

// ═══════════════════════════════════════════════════════════════
// MOTION DETECTION - PURE EVENT PRODUCER (NO STATE DECISIONS)
// Arduino sends motion events. Web decides equipment logic.
// ═══════════════════════════════════════════════════════════════
void checkMotion() {
  if (!IMU.accelerationAvailable()) {
    return;
  }
  
  float ax, ay, az;
  IMU.readAcceleration(ax, ay, az);
  
  // Convert to m/s²
  ax *= CONVERT_G_TO_MS2;
  ay *= CONVERT_G_TO_MS2;
  az *= CONVERT_G_TO_MS2;
  
  // Calculate magnitude
  float magnitude = sqrt(ax*ax + ay*ay + az*az);
  
  unsigned long now = millis();
  
  // Detect significant motion threshold
  // Send bicep equipment ID (5) when motion detected
  // Throttle to 1s between notifications to avoid spam
  if (magnitude > accelThreshold * CONVERT_G_TO_MS2) {
    if (now - lastMotionNotification > NOTIFICATION_COOLDOWN) {
      equipmentChar.writeValue(BICEP_ID);
      lastMotionNotification = now;
      Serial.println("💪 Motion detected → Sent Bicep (ID=5) to web");
    }
  }
  
  // Run ML inference for rep counting
  runMLInference(ax, ay, az);
}

// ═══════════════════════════════════════════════════════════════
// ML INFERENCE - REP DETECTION ONLY (NO EQUIPMENT LOGIC)
// Detects reps and sends with letter+count. Web handles equipment validation.
// ═══════════════════════════════════════════════════════════════
void runMLInference(float ax, float ay, float az) {
  unsigned long now = millis();
  
  // Sample at model frequency
  if (now - last_sample_ms < 1000 / EI_CLASSIFIER_FREQUENCY) {
    return;
  }
  last_sample_ms = now;
  
  // Fill feature buffer
  features[feature_ix++] = ax;
  features[feature_ix++] = ay;
  features[feature_ix++] = az;
  
  // Buffer full - run inference
  if (feature_ix >= EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE) {
    feature_ix = 0;
    
    signal_t signal;
    signal.total_length = EI_CLASSIFIER_DSP_INPUT_FRAME_SIZE;
    signal.get_data = [](size_t offset, size_t length, float *out_ptr) -> int {
      memcpy(out_ptr, features + offset, length * sizeof(float));
      return 0;
    };
    
    ei_impulse_result_t result;
    EI_IMPULSE_ERROR res = run_classifier(&signal, &result, false);
    
    if (res != EI_IMPULSE_OK) {
      return;
    }
    
    // Find highest confidence
    float maxConfidence = 0;
    int maxIdx = -1;
    for (size_t i = 0; i < EI_CLASSIFIER_LABEL_COUNT; i++) {
      if (result.classification[i].value > maxConfidence) {
        maxConfidence = result.classification[i].value;
        maxIdx = i;
      }
    }
    
    // Rep detected with confidence threshold
    if (maxConfidence > 0.7 && maxIdx >= 0) {
      String label = result.classification[maxIdx].label;
      
      // Check if it's a rep (not idle/noise)
      if (label != "idle" && label != "noise") {
        // Anti-bounce: only count if 500ms passed
        if (now - lastRepTime > REP_DEBOUNCE) {
          lastRepTime = now;
          repCount++;
          
          // Send rep event with bicep letter 'c' + count
          // Web will validate if this rep should be counted
          String repEvent = String(BICEP_LETTER) + String(repCount);
          repChar.writeValue(repEvent);
          
          Serial.print("✅ Rep: ");
          Serial.print(repEvent);
          Serial.print(" [");
          Serial.print(label);
          Serial.print(" ");
          Serial.print(maxConfidence * 100, 0);
          Serial.println("%] → Sent to web");
        }
      }
    }
  }
}

// ═══════════════════════════════════════════════════════════════
// RESET - Clear counters only
// ═══════════════════════════════════════════════════════════════
void resetState() {
  repCount = 0;
  lastRepTime = 0;
  lastMotionNotification = 0;
  lastRFIDNotification = 0;
  lastDetectedRFID = 0;
  lastRFIDReadAttempt = 0;
  feature_ix = 0;
  
  equipmentChar.writeValue(0);
  Serial.println("🔄 State reset");
}
