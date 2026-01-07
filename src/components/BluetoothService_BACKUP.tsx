import { useState } from 'react';

interface BluetoothServiceProps {
  onDataReceived: (data: string) => void;
}

export const BluetoothService = ({ onDataReceived }: BluetoothServiceProps) => {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<BluetoothDevice | null>(null);
  const [server, setServer] = useState<BluetoothRemoteGATTServer | null>(null);

  const connectToDevice = async () => {
    try {
      console.log('🔵 Requesting Bluetooth device...');
      setError(null);
      
      // Check if Bluetooth is supported
      if (!navigator.bluetooth) {
        throw new Error('Web Bluetooth API is not supported in this browser');
      }
      
      /**
       * ═══════════════════════════════════════════════════════════════
       * UUID Configuration (MUST MATCH Arduino Firmware EXACTLY)
       * ═══════════════════════════════════════════════════════════════
       * 
       * Arduino Firmware Configuration:
       * - Service UUID: 468c28f3-35a2-4fe8-9e68-be7942c4f152
       * - Characteristic 1 (Rep Counter): bd38d6a4-d815-4e50-a9c0-7b9420043151
       * - Characteristic 2 (RFID): 19b10001-e8f2-537e-4f6c-d104768a1214
       * - Device Name: "SmartGym"
       * 
       * CRITICAL: Web Bluetooth requires the service UUID in filters
       * or acceptAllDevices + optionalServices
       */
      const SMARTGYM_SERVICE_UUID = '468c28f3-35a2-4fe8-9e68-be7942c4f152';
      const REP_COUNTER_CHAR_UUID = 'bd38d6a4-d815-4e50-a9c0-7b9420043151';
      const RFID_CHAR_UUID = '19b10001-e8f2-537e-4f6c-d104768a1214';
      
      /**
       * ═══════════════════════════════════════════════════════════════
       * CRITICAL FIX: Use Service Filter (Web Bluetooth Best Practice)
       * ═══════════════════════════════════════════════════════════════
       * 
       * Reference: Chrome Web Bluetooth Samples (googlechrome.github.io)
       * 
       * Using filters with explicit service UUID:
       * 1. Only shows devices advertising the SmartGym service
       * 2. Ensures device has the correct firmware
       * 3. Prevents selecting incompatible devices
       * 4. Automatic permission grant for the service
       * 5. Faster service discovery (no optional service negotiation)
       * 
       * Fallback: If device not found, use acceptAllDevices with optionalServices
       */
      console.log('🔍 Opening Bluetooth device picker...');
      console.log('📡 Filtering for SmartGym service:', SMARTGYM_SERVICE_UUID);
      
      let requestedDevice;
      
      try {
        // ATTEMPT 1: Use service filter (preferred method)
        requestedDevice = await navigator.bluetooth.requestDevice({
          filters: [{
            services: [SMARTGYM_SERVICE_UUID]
          }],
          optionalServices: ['battery_service', 'device_information']
        });
        console.log('✓ Device found via service filter');
      } catch (filterError) {
        console.warn('⚠️ Service filter failed, trying name filter...');
        
        try {
          // ATTEMPT 2: Use name filter as fallback
          requestedDevice = await navigator.bluetooth.requestDevice({
            filters: [{
              name: 'SmartGym'
            }],
            optionalServices: [SMARTGYM_SERVICE_UUID, 'battery_service', 'device_information']
          });
          console.log('✓ Device found via name filter');
        } catch (nameError) {
          console.warn('⚠️ Name filter failed, using acceptAllDevices...');
          
          // ATTEMPT 3: Show all devices (last resort)
          requestedDevice = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: [SMARTGYM_SERVICE_UUID, 'battery_service', 'device_information']
          });
          console.log('✓ Device selected from all devices');
        }
      }

      console.log('✓ Device selected:', requestedDevice.name || 'Unnamed device');
      console.log('✓ Device ID:', requestedDevice.id);
      
      // CRITICAL: Store device FIRST (pattern from Chrome Web Bluetooth samples)
      setDevice(requestedDevice);

      if (!requestedDevice.gatt) {
        throw new Error('GATT not available on this device');
      }
      
      // CRITICAL: Attach disconnect listener BEFORE connection (Chrome pattern)
      requestedDevice.addEventListener('gattserverdisconnected', () => {
        console.log('🔴 Bluetooth device disconnected');
        setIsConnected(false);
        setServer(null);
        setError('Device disconnected - Click "Reconnect"');
      });
      
      console.log('🔌 Connecting to GATT server...');

      // CRITICAL: Connection with retry logic (Web Bluetooth can be flaky)
      let gattServer: BluetoothRemoteGATTServer | null = null;
      let connectionError = null;
      
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          console.log(`Connecting to GATT Server... (attempt ${attempt}/3)`);
          gattServer = await requestedDevice.gatt.connect();
          console.log('> Bluetooth Device connected');
          connectionError = null;
          break;  // Success, exit retry loop
        } catch (err) {
          connectionError = err;
          console.warn(`⚠️ Connection attempt ${attempt}/3 failed:`, err);
          
          if (attempt < 3) {
            console.log(`⏳ Waiting 2 seconds before retry...`);
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }
      }
      
      // If all retries failed, throw the error
      if (!gattServer || connectionError) {
        throw new Error(`Connection failed after 3 attempts. ${connectionError instanceof Error ? connectionError.message : 'Please check that the Arduino is powered on, within range, and advertising. Check Serial Monitor shows "Ready! Waiting for connection..."'}`);
      }
      
      // Store server
      setServer(gattServer);
      
      // Simple stabilization wait (Chrome samples pattern)
      console.log('Waiting for connection to stabilize...');
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      setIsConnected(true);
      
      // Setup services and characteristics
      await setupBLEServices(gattServer, SMARTGYM_SERVICE_UUID, REP_COUNTER_CHAR_UUID, RFID_CHAR_UUID);

      setError(null);
      console.log('✅ Bluetooth setup complete!');
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('❌ Bluetooth connection failed:', errorMsg);
      setError(errorMsg);
      setIsConnected(false);
      setDevice(null);
      setServer(null);
      
      // More helpful error message based on error type
      if (errorMsg.includes('User cancelled')) {
        alert('❌ Connection Cancelled\n\nYou cancelled the device selection.');
      } else if (errorMsg.includes('not found') || errorMsg.includes('No Services matching')) {
        alert(`❌ Service Discovery Failed\n\n${errorMsg}\n\n⚠️ TROUBLESHOOTING:\n\n1. Check Arduino Serial Monitor (115200 baud)\n   Should show: "Ready! Waiting for connection..."\n\n2. If Arduino is not showing messages:\n   - Re-upload the firmware\n   - Press Arduino RESET button\n\n3. If Arduino shows "Ready" but connection fails:\n   - Move Arduino within 1 meter of computer\n   - Turn computer Bluetooth OFF then ON\n   - Restart browser\n\n4. Make sure Arduino is running "SmartGym_RFID_RepCounter_Dual.ino"`);
      } else if (errorMsg.includes('GATT') || errorMsg.includes('connect')) {
        alert(`❌ Connection Error: ${errorMsg}\n\n⚠️ QUICK FIXES:\n\n1. CHECK ARDUINO:\n   - Open Serial Monitor @ 115200 baud\n   - Verify shows "Ready! Waiting for connection..."\n   - If not, re-upload firmware and press RESET\n\n2. CHECK BLUETOOTH:\n   - Windows: Settings > Bluetooth > Make sure it's ON\n   - Move Arduino closer (within 1 meter)\n\n3. RESET EVERYTHING:\n   - Close browser completely\n   - Turn Bluetooth OFF then ON\n   - Press Arduino RESET button\n   - Reopen browser and try again`);
      } else {
        alert('Bluetooth Error: Connection Error: Connection attempt failed.\n\nMake sure:\n1. Device has BLE firmware with rep counter or RFID services\n2. Bluetooth is turned ON\n3. Device is powered on and advertising');
      }
    }
  };

  const reconnectToDevice = async () => {
    if (!device) {
      console.log('⚠️ No device stored, requesting new device');
      return connectToDevice();
    }

    try {
      console.log('🔄 FORCE RECONNECT - clearing all cached state...');
      setError(null);
      
      // CRITICAL: Clear server state to force fresh service discovery
      setServer(null);
      setIsConnected(false);

      if (!device.gatt) {
        throw new Error('GATT not available on device');
      }

      // CRITICAL: ALWAYS disconnect first (even if appears disconnected)
      console.log('🔌 Force disconnecting to clear any cached services...');
      try {
        device.gatt.disconnect();
      } catch (e) {
        console.log('(Disconnect call failed - device may already be disconnected)');
      }
      await new Promise(resolve => setTimeout(resolve, 1000));  // Longer wait to ensure clean state

      // CRITICAL: Establish fresh GATT connection with retry logic
      let gattServer: BluetoothRemoteGATTServer | null = null;
      for (let i = 0; i < 3; i++) {
        try {
          console.log(`Reconnection attempt ${i + 1}/3...`);
          gattServer = await device.gatt.connect();
          console.log(`✓ GATT server reconnected (attempt ${i + 1})`);
          break;
        } catch (err) {
          console.warn(`⚠️ Reconnection attempt ${i + 1} failed:`, err);
          if (i === 2) throw err;
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      
      if (!gattServer) {
        throw new Error('Failed to establish GATT connection');
      }
      
      setServer(gattServer);
      
      // CRITICAL: Longer stabilization period (2 seconds) for reconnection
      console.log('Waiting for GATT server to stabilize (2s)...');
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Verify connection is still alive
      if (!gattServer.connected) {
        throw new Error('GATT disconnected during stabilization');
      }

      setIsConnected(true);
      
      const SMARTGYM_SERVICE_UUID = '468c28f3-35a2-4fe8-9e68-be7942c4f152';
      const REP_COUNTER_CHAR_UUID = 'bd38d6a4-d815-4e50-a9c0-7b9420043151';
      const RFID_CHAR_UUID = '19b10001-e8f2-537e-4f6c-d104768a1214';
      
      // CRITICAL: FORCE FRESH service discovery (NO CACHE, NO REUSE)
      console.log('🔍 ═══════════════════════════════════════════════');
      console.log('🔍 FORCE REDISCOVERY: Querying all services from scratch');
      console.log('🔍 ═══════════════════════════════════════════════');
      await setupBLEServices(gattServer, SMARTGYM_SERVICE_UUID, REP_COUNTER_CHAR_UUID, RFID_CHAR_UUID);

      // Re-attach disconnect listener
      device.addEventListener('gattserverdisconnected', () => {
        console.warn('⚠️ GATT server disconnected unexpectedly');
        setIsConnected(false);
        setServer(null);
        setError('Bluetooth disconnected. Click "Reconnect" to continue.');
      });

      setError(null);
      console.log('✅ Reconnection successful!');
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('❌ Reconnection failed:', errorMsg);
      
      // Handle permission expiration
      if (errorMsg.includes('permission') || errorMsg.includes('User cancelled')) {
        setError('Bluetooth permission expired. Please reconnect and select the device again.');
        setDevice(null);
        setServer(null);
      } else {
        setError('Reconnection failed: ' + errorMsg + '. Try turning Bluetooth off/on or move Arduino closer.');
      }
      
      setIsConnected(false);
      setServer(null);
    }
  };

  const setupBLEServices = async (
    gattServer: BluetoothRemoteGATTServer,
    SMARTGYM_SERVICE_UUID: string,
    REP_COUNTER_CHAR_UUID: string,
    RFID_CHAR_UUID: string
  ) => {
    // ═══════════════════════════════════════════════════════════════
    // STEP 1: Verify GATT Connection
    // ═══════════════════════════════════════════════════════════════
    console.log('🔍 Starting service discovery...');
    console.log(`   GATT connected: ${gattServer.connected}`);
    
    if (!gattServer.connected) {
      throw new Error('GATT server disconnected before service discovery. Check Arduino Serial Monitor shows "Ready! Waiting for connection..."');
    }
    
    // ═══════════════════════════════════════════════════════════════
    // STEP 2: Enumerate All Services (Debugging)
    // ═══════════════════════════════════════════════════════════════
    console.log('🔍 Enumerating all available services...');
    try {
      const services = await gattServer.getPrimaryServices();
      console.log(`✓ Found ${services.length} service(s):`);
      for (const svc of services) {
        console.log(`  📦 ${svc.uuid}`);
      }
    } catch (enumErr) {
      console.warn('⚠️ Service enumeration failed:', enumErr);
    }
    
    // ═══════════════════════════════════════════════════════════════
    // STEP 3: Get SmartGym Service (With Retry)
    // ═══════════════════════════════════════════════════════════════
    console.log('🔍 Connecting to SmartGym service...');
    console.log(`   UUID: ${SMARTGYM_SERVICE_UUID}`);
    
    let service;
    let repCharacteristic;
    let rfidCharacteristic;
    
    // Retry logic for service discovery
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        console.log(`  📡 Attempt ${attempt}/3...`);
        
        if (!gattServer.connected) {
          throw new Error(`GATT disconnected before attempt ${attempt}`);
        }
        
        // Get the SmartGym service
        service = await gattServer.getPrimaryService(SMARTGYM_SERVICE_UUID);
        console.log('  ✓ SmartGym service found!');
        break;
        
      } catch (err) {
        console.error(`  ❌ Attempt ${attempt} failed:`, err);
        
        if (attempt === 3) {
          throw new Error(
            `Cannot find SmartGym service (${SMARTGYM_SERVICE_UUID}).\n\n` +
            `TROUBLESHOOTING:\n` +
            `1. Check Arduino Serial Monitor shows:\n` +
            `   "✓ BLE initialized"\n` +
            `   "UUID: 468c28f3-35a2-4fe8-9e68-be7942c4f152"\n\n` +
            `2. Verify you selected "SmartGym" device\n\n` +
            `3. If device is paired in Windows Settings:\n` +
            `   - Remove/Unpair it first\n` +
            `   - Restart browser\n\n` +
            `4. Re-upload Arduino firmware and press RESET`
          );
        }
        
        // Wait before retry
        await new Promise(resolve => setTimeout(resolve, attempt * 1000));
      }
    }
    
    if (!service) {
      throw new Error('Service discovery failed after 3 attempts');
    }
    
    // ═══════════════════════════════════════════════════════════════
    // STEP 4: Get Characteristics
    // ═══════════════════════════════════════════════════════════════
    console.log('🔍 Discovering characteristics...');
    
    try {
      // Get Rep Counter characteristic
      console.log('  📡 Getting Rep Counter characteristic...');
      repCharacteristic = await service.getCharacteristic(REP_COUNTER_CHAR_UUID);
      console.log('  ✓ Rep Counter characteristic found');
      
      // Get RFID characteristic
      console.log('  📡 Getting RFID characteristic...');
      rfidCharacteristic = await service.getCharacteristic(RFID_CHAR_UUID);
      console.log('  ✓ RFID characteristic found');
      
    } catch (charErr) {
      console.error('❌ Characteristic discovery failed:', charErr);
      throw new Error(
        `Cannot find characteristics.\n\n` +
        `Expected characteristics:\n` +
        `- Rep Counter: ${REP_COUNTER_CHAR_UUID}\n` +
        `- RFID: ${RFID_CHAR_UUID}\n\n` +
        `Arduino firmware may be outdated. Re-upload the latest version.`
      );
    }

    // ═══════════════════════════════════════════════════════════════
    // STEP 5: Subscribe to Notifications
    // ═══════════════════════════════════════════════════════════════
    console.log('📡 Setting up notifications...');
    
    let processingTimeout: NodeJS.Timeout | null = null;
      
    /**
     * ═══════════════════════════════════════════════════════════════
     * Rep Counter Notification Handler
     * ═══════════════════════════════════════════════════════════════
     * Receives: "bicep,chest,tricep" (e.g., "5,3,2")
     * From: Edge Impulse ML model on LSM9DS1 IMU
     */
    repCharacteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
      console.log('🔔 Rep Counter notification received!');
        const target = event.target as { value?: DataView };
        if (target?.value) {
          const dataView = target.value;
          
          // ============================================================
          // ATTEMPT 1: Try to decode as UTF-8 string (for rep counts)
          // ============================================================
          // Arduino sends rep data as: "repCount,exerciseId,status"
          // Example: "4,0,0" means 4 reps detected, exercise type 0, status 0
          let decodedString = '';
          try {
            const decoder = new TextDecoder('utf-8');
            decodedString = decoder.decode(dataView).trim();
            
            console.log('🔍 Raw BLE data decoded:', JSON.stringify(decodedString));
            console.log('🔍 Data length:', decodedString.length);
            console.log('🔍 Contains comma:', decodedString.includes(','));
            
            // Check if it's a rep count format (contains commas)
            // Arduino format: "repCount,exerciseId,status" (e.g., "4,0,0")
            if (decodedString.includes(',')) {
              console.log('✅ Rep count data detected:', decodedString);
              console.log('📤 Forwarding to Dashboard with REP: prefix');
              
              // Clear any pending timeout
              if (processingTimeout) {
                clearTimeout(processingTimeout);
              }
              
              // Send with "REP:" prefix to distinguish from RFID codes
              // Format: "REP:repCount,exerciseId,status"
              onDataReceived('REP:' + decodedString);
              
              processingTimeout = setTimeout(() => {
                console.log('✅ Rep data processing window closed');
              }, 100);
              return;
            } else {
              console.log('ℹ️ No comma found in decoded string, checking if single byte RFID code');
            }
          } catch (e) {
            // Not a string, fall through to single byte handling
            console.log('ℹ️ UTF-8 decode failed, treating as raw byte:', e);
          }
          
          // ============================================================
          // ATTEMPT 2: Treat as single byte (RFID equipment code)
          // ============================================================
          // If not a string or doesn't contain commas, treat as single byte (RFID code: 0-12)
          const equipmentCode = dataView.getUint8(0);
          console.log('📊 Raw byte value (RFID):', equipmentCode);
          console.log('📤 Sending to handler:', equipmentCode.toString());
          
          // Clear any pending timeout
          if (processingTimeout) {
            clearTimeout(processingTimeout);
          }
          
          // Process immediately
          onDataReceived(equipmentCode.toString());
          
          // Set a small timeout to catch rapid duplicates
          processingTimeout = setTimeout(() => {
            console.log('✅ Notification processing window closed');
          }, 100);
        } else {
          console.warn('⚠️ No value in characteristic change event');
        }
      });
      console.log('✅ Event listener attached');

      // Now start notifications
      console.log('📡 Starting notifications...');
      await characteristic.startNotifications();
      console.log('✅ Notifications started successfully');
      
      // Add a longer delay to ensure everything is ready
      // The first notification often gets dropped without this
      await new Promise(resolve => setTimeout(resolve, 2000));
      console.log('✅ BLE system ready to receive data (waited 2 seconds)');
      
      // Try reading initial value
      try {
        console.log('📖 Attempting to read initial characteristic value...');
        const initialValue = await characteristic.readValue();
        
        if (deviceType === 'rep-counter') {
          // Try to decode as string
          try {
            const decoder = new TextDecoder('utf-8');
            const initialString = decoder.decode(initialValue).trim();
            console.log('📖 Initial rep count value:', initialString);
          } catch (e) {
            console.log('ℹ️ Could not decode initial value as string');
          }
        } else {
          // Read as byte
          const initialCode = initialValue.getUint8(0);
          console.log('📖 Initial RFID code value:', initialCode);
        }
      } catch (err) {
        console.log('ℹ️ Could not read initial value (this is OK for some devices)');
      }

      console.log(`✅ Bluetooth connected successfully to ${deviceType}!`);
      console.log('💡 Waiting for Arduino to send data...');
  }; // End of setupBLEServices function

  return (
    <div className="fixed bottom-6 right-6 flex flex-col gap-2">
      {/* Connect Button */}
      <button
        onClick={isConnected ? undefined : connectToDevice}
        disabled={isConnected}
        className={`px-6 py-3 rounded-full font-orbitron text-sm flex items-center gap-2 relative
          ${isConnected 
            ? 'bg-green-600 cursor-default bluetooth-connected-glow'
            : 'bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-500 hover:to-purple-500 cursor-pointer'
          }
          transition-all duration-300 shadow-lg hover:shadow-cyan-500/20`}
      >
        {/* Bluetooth Icon */}
        <svg 
          className={`w-5 h-5 ${isConnected ? 'animate-pulse' : ''}`}
          fill="currentColor" 
          viewBox="0 0 24 24"
        >
          <path d="M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z"/>
        </svg>
        
        {/* Glowing effect when connected */}
        {isConnected && (
          <span className="absolute inset-0 rounded-full animate-ping bg-green-400 opacity-30"></span>
        )}
        
        <span className="relative z-10">
          {isConnected ? 'Connected' : 'Connect Bluetooth'}
        </span>
      </button>

      {/* Reconnect and Forget Device Buttons (shown when disconnected but device exists) */}
      {!isConnected && device && (
        <div className="flex flex-col gap-2">
          <button
            onClick={reconnectToDevice}
            className="px-6 py-3 rounded-full font-orbitron text-sm flex items-center gap-2
              bg-orange-600 hover:bg-orange-500
              transition-all duration-300 shadow-lg hover:shadow-orange-500/20"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>
            </svg>
            <span>Reconnect</span>
          </button>
          
          {/* Forget Device Button - Clears stored device to start fresh */}
          <button
            onClick={() => {
              console.log('🗑️ Forgetting stored device...');
              // Disconnect if still connected
              if (device.gatt && device.gatt.connected) {
                try {
                  device.gatt.disconnect();
                } catch (e) {
                  console.log('Disconnect failed (device may already be disconnected)');
                }
              }
              // Clear all state
              setDevice(null);
              setServer(null);
              setIsConnected(false);
              setError(null);
              console.log('✅ Device forgotten - Click "Connect Bluetooth" to start fresh');
            }}
            className="px-4 py-2 rounded-full font-orbitron text-xs flex items-center justify-center gap-2
              bg-red-600/80 hover:bg-red-500
              transition-all duration-300 shadow-lg hover:shadow-red-500/20"
            title="Clear stored device and start fresh connection"
          >
            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
            </svg>
            <span>Forget Device</span>
          </button>
        </div>
      )}
      
      {error && (
        <div className="bg-red-500/20 text-red-300 text-xs px-3 py-2 rounded-lg max-w-xs">
          {error}
        </div>
      )}
    </div>
  );
};