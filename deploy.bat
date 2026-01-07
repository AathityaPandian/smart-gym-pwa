@echo off
cd /d "e:\management\smart-gym-pwa"
call npx -y firebase-tools deploy --only hosting
pause
