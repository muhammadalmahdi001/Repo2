@echo off
rem Runs the solver helper for https://cadbook.onrender.com. Close this window to stop it.
cd /d "%~dp0"
git pull --ff-only || echo Could not update; using the copy on this laptop.
python -m pip install -q -r python\requirements.txt || echo Could not check the Python packages.
echo Solver helper is running. Keep this window open.
python python\server.py
pause
