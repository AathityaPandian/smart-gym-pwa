@echo off
echo ========================================
echo Smart Gym - Simple APK Builder
echo ========================================
echo.
echo This will create an APK file you can install on Android
echo without virus warnings.
echo.
echo Requirements:
echo - Java JDK 17 or higher must be installed
echo - Android SDK is included in the project
echo.
echo ========================================
echo.

echo Step 1: Building web app...
call npm run build
if %errorlevel% neq 0 (
    echo Build failed!
    pause
    exit /b %errorlevel%
)

echo.
echo Step 2: Syncing to Android...
call npx cap sync android
if %errorlevel% neq 0 (
    echo Sync failed!
    pause
    exit /b %errorlevel%
)

echo.
echo Step 3: Building APK...
cd android
call gradlew assembleDebug
if %errorlevel% neq 0 (
    echo.
    echo ========================================
    echo ERROR: Java JDK not found!
    echo ========================================
    echo.
    echo Please install Java JDK 17:
    echo 1. Download from: https://adoptium.net/
    echo 2. Run installer
    echo 3. Set JAVA_HOME environment variable
    echo 4. Run this script again
    echo.
    pause
    exit /b %errorlevel%
)

cd ..

echo.
echo ========================================
echo SUCCESS! APK Generated
echo ========================================
echo.
echo Location: android\app\build\outputs\apk\debug\app-debug.apk
echo.
echo To install:
echo 1. Copy app-debug.apk to your phone
echo 2. Open it and tap Install
echo 3. Allow "Install from unknown sources" if asked
echo.

explorer android\app\build\outputs\apk\debug

echo.
pause
