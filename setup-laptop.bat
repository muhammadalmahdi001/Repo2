@echo off
rem One-time setup: start the solver helper every time you sign in to Windows.
rem To undo, delete cadbook-helper.bat from the Startup folder (Win+R, shell:startup).
cd /d "%~dp0"
where git >nul 2>nul || (echo Install Git first, then run this again. & pause & exit /b 1)
python --version >nul 2>nul || (echo Install Python first, then run this again. & pause & exit /b 1)
if not "%CCX%"=="" goto have_ccx
set /p "CCX=Full path of the CalculiX program (ccx_dynamic.exe): "
set "CCX=%CCX:"=%"
:have_ccx
if not exist "%CCX%" (echo Not found: "%CCX%" & pause & exit /b 1)
setx CCX "%CCX%" >nul
python -m pip install -r python\requirements.txt || (pause & exit /b 1)
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
> "%STARTUP%\cadbook-helper.bat" echo @start "CADbook solver helper" /min cmd /c ""%~dp0helper-windows.bat""
start "CADbook solver helper" /min cmd /c ""%~dp0helper-windows.bat""
timeout /t 5 /nobreak >nul
start "" "https://cadbook.onrender.com/?laptop=1"
echo Done. If the browser asks about your local network or device, click Allow.
pause
