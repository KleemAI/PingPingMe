@echo off
rem keep this window open whatever happens
if /i not "%~1"=="__keep" (
  cmd /k ""%~f0" __keep"
  exit /b
)
title Business Messaging - LiveKit call server (dev)
cd /d "%~dp0"
REM Open-source LiveKit server for voice/video calls, on THIS computer for testing (phones on the same Wi-Fi).
REM First run downloads the official Windows release from GitHub into bin\ (about 20 MB).
REM Production runs on a VPS instead: see docs\livekit-self-host.md

set "VER=1.13.11"
if not exist bin\livekit-server.exe (
  echo Downloading LiveKit server v%VER% ...
  if not exist bin mkdir bin
  powershell -NoProfile -Command "Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/livekit/livekit/releases/download/v%VER%/livekit_%VER%_windows_amd64.zip' -OutFile 'bin\lk.zip'; Expand-Archive -Force 'bin\lk.zip' 'bin'; Remove-Item 'bin\lk.zip'" || goto :err
)

rem ---- this computer's Wi-Fi address (phones connect to it) ----
set "IP="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress"`) do set "IP=%%i"
if not defined IP (
  echo [!] Could not find this computer's Wi-Fi address. Is it connected to Wi-Fi?
  pause
  exit /b
)

echo.
echo  Call server for phones:  ws://%IP%:7880   (test keys: devkey / secret)
echo  (backend\.env must NOT set LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET, or phones use that server instead)
echo  Check from a phone's browser: http://%IP%:7880  should show OK
echo.
echo  First time only, in PowerShell as Administrator (lets phones reach it):
echo    Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Private
echo    New-NetFirewallRule -DisplayName "LiveKit TCP" -Direction Inbound -Protocol TCP -LocalPort 7880,7881 -Action Allow -Profile Private
echo    New-NetFirewallRule -DisplayName "LiveKit UDP" -Direction Inbound -Protocol UDP -LocalPort 7882 -Action Allow -Profile Private
echo  (the browser check only proves TCP 7880; audio and video also need UDP 7882)
echo.
bin\livekit-server.exe --dev --bind 0.0.0.0 --node-ip %IP%
pause
exit /b 0
:err
echo.
echo Something went wrong - see the message above.
pause
exit /b 1
