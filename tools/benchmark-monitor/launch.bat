@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Python launcher was not found. Install Python 3.10 or newer.
  pause
  exit /b 1
)
py -3 -c "import psutil, pynvml" >nul 2>nul
if errorlevel 1 (
  echo Optional telemetry packages are missing. Install them with:
  echo   py -m pip install -r requirements.txt
  echo The dashboard can still run, but system telemetry will show unavailable.
)
py -3 server.py
if errorlevel 1 (
  echo Monitor exited with an error.
  pause
)
endlocal
