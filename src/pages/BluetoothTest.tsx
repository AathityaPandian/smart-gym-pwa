import { useState } from 'react';

export const BluetoothTest = () => {
  const [results, setResults] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);

  const addResult = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const emoji = type === 'success' ? '✅' : type === 'error' ? '❌' : 'ℹ️';
    setResults(prev => [...prev, `${emoji} ${message}`]);
  };

  const runDiagnostics = async () => {
    setResults([]);
    addResult('Starting Web Bluetooth diagnostics...', 'info');

    // Check 1: HTTPS
    if (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      addResult('Secure context: YES (HTTPS or localhost)', 'success');
    } else {
      addResult('Secure context: NO - must use HTTPS!', 'error');
      addResult('Web Bluetooth requires HTTPS. Access via https://jobless-brake.surge.sh', 'error');
      return;
    }

    // Check 2: Browser support
    if (!navigator.bluetooth) {
      addResult('Web Bluetooth API: NOT SUPPORTED', 'error');
      addResult('Browser does not support Web Bluetooth', 'error');
      addResult('Supported: Chrome/Edge 70+ (not Firefox, not Safari)', 'info');
      
      // Detect browser
      const userAgent = navigator.userAgent;
      if (userAgent.includes('Firefox')) {
        addResult('Detected: Firefox - NOT SUPPORTED. Use Chrome or Edge.', 'error');
      } else if (userAgent.includes('Safari') && !userAgent.includes('Chrome')) {
        addResult('Detected: Safari - NOT SUPPORTED. Use Chrome or Edge.', 'error');
      } else if (userAgent.includes('iPhone') || userAgent.includes('iPad')) {
        addResult('Detected: iOS - Web Bluetooth NOT SUPPORTED on iOS', 'error');
        addResult('Solution: Use an Android device with Chrome', 'info');
      }
      return;
    }
    
    addResult('Web Bluetooth API: AVAILABLE', 'success');

    // Check 3: Bluetooth device info
    try {
      const device = await navigator.bluetooth.getAvailability();
      addResult(`Bluetooth adapter available: ${device}`, 'success');
    } catch (err) {
      addResult('Could not check Bluetooth adapter availability', 'info');
    }

    // Check 4: Try scanning
    addResult('Ready to test device scanning...', 'success');
  };

  const testScan = async () => {
    if (!navigator.bluetooth) {
      addResult('Web Bluetooth not available', 'error');
      return;
    }

    setScanning(true);
    addResult('Opening Bluetooth device picker...', 'info');

    try {
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ['battery_service']
      });

      addResult(`Device found: ${device.name || 'Unknown'}`, 'success');
      addResult(`Device ID: ${device.id}`, 'info');
      
      if (device.gatt) {
        addResult('GATT server available: YES', 'success');
        
        try {
          const server = await device.gatt.connect();
          addResult('GATT connection: SUCCESS', 'success');
          addResult('Web Bluetooth is working perfectly!', 'success');
          server.disconnect();
        } catch (err) {
          addResult(`GATT connection failed: ${err}`, 'error');
        }
      }
    } catch (err: any) {
      if (err.message.includes('User cancelled')) {
        addResult('Device selection cancelled by user', 'info');
      } else {
        addResult(`Scan failed: ${err.message}`, 'error');
      }
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-900 to-slate-900 p-6">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="bg-slate-800/50 backdrop-blur-lg rounded-2xl p-6 mb-6 border border-cyan-500/20">
          <h1 className="text-3xl font-orbitron text-cyan-400 mb-2">
            🔍 Web Bluetooth Diagnostic Tool
          </h1>
          <p className="text-gray-400 text-sm">
            Test your browser and device compatibility with Web Bluetooth
          </p>
        </div>

        {/* Buttons */}
        <div className="flex gap-4 mb-6">
          <button
            onClick={runDiagnostics}
            className="flex-1 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500
              px-6 py-3 rounded-lg font-orbitron text-white transition-all duration-300 shadow-lg"
          >
            Run Diagnostics
          </button>
          
          <button
            onClick={testScan}
            disabled={scanning || results.length === 0}
            className="flex-1 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-500 hover:to-pink-500
              disabled:opacity-50 disabled:cursor-not-allowed
              px-6 py-3 rounded-lg font-orbitron text-white transition-all duration-300 shadow-lg"
          >
            {scanning ? 'Scanning...' : 'Test Scan'}
          </button>
        </div>

        {/* Results */}
        <div className="bg-slate-800/50 backdrop-blur-lg rounded-2xl p-6 border border-cyan-500/20">
          <h2 className="text-xl font-orbitron text-cyan-400 mb-4">Results</h2>
          
          {results.length === 0 ? (
            <p className="text-gray-500 text-center py-8">
              Click "Run Diagnostics" to check your setup
            </p>
          ) : (
            <div className="space-y-2">
              {results.map((result, index) => (
                <div
                  key={index}
                  className="bg-slate-900/50 px-4 py-2 rounded-lg font-mono text-sm
                    border border-slate-700/50"
                >
                  {result}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Help Section */}
        <div className="mt-6 bg-orange-500/10 backdrop-blur-lg rounded-2xl p-6 border border-orange-500/20">
          <h3 className="text-lg font-orbitron text-orange-400 mb-3">📱 Quick Fixes</h3>
          <ul className="space-y-2 text-gray-300 text-sm">
            <li><strong>Android Phone:</strong> Use Chrome or Edge browser</li>
            <li><strong>iPhone/iPad:</strong> ❌ Not supported - use Android device</li>
            <li><strong>Laptop/PC:</strong> Use Chrome or Edge (not Firefox/Safari)</li>
            <li><strong>HTTP Error:</strong> Always use https://jobless-brake.surge.sh</li>
            <li><strong>Permissions:</strong> Allow Bluetooth when browser asks</li>
            <li><strong>OS Bluetooth:</strong> Must be enabled in system settings</li>
          </ul>
        </div>

        {/* Browser Compatibility */}
        <div className="mt-6 bg-slate-800/50 backdrop-blur-lg rounded-2xl p-6 border border-cyan-500/20">
          <h3 className="text-lg font-orbitron text-cyan-400 mb-3">Browser Compatibility</h3>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-green-400 mb-2">✅ Supported</p>
              <ul className="text-gray-300 space-y-1">
                <li>• Chrome 70+ (Android/Windows/Mac/Linux)</li>
                <li>• Edge 79+ (Windows/Mac/Linux)</li>
                <li>• Samsung Internet 6.4+</li>
              </ul>
            </div>
            <div>
              <p className="text-red-400 mb-2">❌ Not Supported</p>
              <ul className="text-gray-300 space-y-1">
                <li>• Safari (Mac/iOS)</li>
                <li>• Firefox</li>
                <li>• All iOS browsers</li>
                <li>• Opera Mini</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
