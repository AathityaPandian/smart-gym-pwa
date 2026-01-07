@echo off
echo ========================================
echo Smart Gym PWA - APK Generation Guide
echo ========================================
echo.
echo Build completed! Your app is in the 'dist' folder.
echo.
echo OPTION 1: Use AppsGeyser (Easiest - 5 minutes)
echo ========================================
echo 1. Go to: https://appsgeyser.com/
echo 2. Click "Create App"
echo 3. Choose "Website to App"
echo 4. Enter: http://10.185.159.5:8080
echo 5. Customize app name and icon
echo 6. Download APK
echo.
echo Starting local server...
cd dist
python -m http.server 8080
pause
