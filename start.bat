@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting HBR Command Center on http://127.0.0.1:3131 ...
start "" http://127.0.0.1:3131
node server.mjs
pause
