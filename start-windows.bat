@echo off
rem Usage: start-windows.bat  (set CCX first to the full path of ccx_dynamic.exe)
rem AI keys: put GROQ_API_KEY=... (and others) in a file named .env next to this file. It is never committed.
cd /d "%~dp0"
if "%CCX%"=="" echo Set CCX to the CalculiX program first. & exit /b 1
python -m pip install -r python\requirements.txt || exit /b 1
call npm install || exit /b 1
start "CADbook solver" python python\server.py
rem Open the app once the server is up. The app detects the laptop and the Python solver by itself.
start "" /min cmd /c "timeout /t 4 /nobreak >nul & start http://127.0.0.1:3000/"
node --import ./server/openrouter.js server\local.js
