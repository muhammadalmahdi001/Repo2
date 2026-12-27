@echo off
rem Usage: start-windows.bat  (set CCX first to the full path of ccx_dynamic.exe)
cd /d "%~dp0"
if "%CCX%"=="" echo Set CCX to the CalculiX program first. & exit /b 1
python -m pip install -r python\requirements.txt || exit /b 1
call npm install || exit /b 1
start "CADbook solver" python python\server.py
node server\local.js
