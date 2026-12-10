@echo off
rem User manuals + getting-started video for the program you built (see tools\docs\make_docs.py).
rem   tools\make_docs.bat                          the newest exe in release\
rem   tools\make_docs.bat --exe D:\CTP\CTP_UI.exe   a given exe; any make_docs.py option works
setlocal
cd /d "%~dp0.."
where python >nul 2>nul || (echo Python 3.10+ is needed: https://www.python.org/downloads/ & exit /b 1)
where npm >nul 2>nul || (echo Node.js is needed for the manual fonts: https://nodejs.org/ & exit /b 1)
if not exist "node_modules\@fontsource\inter" call npm install --no-audit --no-fund || exit /b 1
python -m pip install -q -r tools\docs\requirements.txt || exit /b 1
python -m playwright install chromium || exit /b 1
python tools\docs\make_docs.py %*
exit /b %errorlevel%
