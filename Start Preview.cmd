@echo off
setlocal
cd /d "%~dp0"
set PORT=4187

echo Starting Hanuman Wines preview on http://127.0.0.1:4187/
start "Hanuman Wines Preview Server" cmd /k "cd /d ""%~dp0"" && set PORT=4187 && node server.js"

for /L %%I in (1,1,30) do (
  powershell.exe -NoProfile -Command "try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4187/api/health' -TimeoutSec 1; if ($health.ok) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
  if not errorlevel 1 goto :ready
  ping -n 2 127.0.0.1 >nul
)

echo The preview server did not start. Check the server window for an error.
pause
exit /b 1

:ready
start "" "http://127.0.0.1:4187/"
echo Preview is ready. Keep the server window open while using the website.
echo Close that server window when you are finished.
echo If the browser does not open, paste http://127.0.0.1:4187/ into it.
pause
