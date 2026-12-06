@echo off
title CyberSnake 2D Live Studio
echo ============================================
echo   CyberSnake 2D Live Studio - Local Server
echo ============================================
if not exist node_modules (
    echo [INFO] Menginstall dependensi Node.js...
    call npm install
)
echo [INFO] Membuka Studio di http://localhost:3000 ...
start "" "http://localhost:3000"
node server.js
pause
