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
rem Browser: VS_BROWSER if set (chrome, msedge, chromium or a chrome.exe path), else the installed
rem Chrome, else Edge; Playwright's Chromium is downloaded only when neither is installed.
if defined VS_BROWSER goto :browser_set
set "VS_BROWSER="
for %%P in ("%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "%LocalAppData%\Google\Chrome\Application\chrome.exe") do if not defined VS_BROWSER if exist %%P set "VS_BROWSER=chrome"
for %%P in ("%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe") do if not defined VS_BROWSER if exist %%P set "VS_BROWSER=msedge"
if not defined VS_BROWSER (
  echo No Chrome or Edge found: downloading Playwright's Chromium
  python -m playwright install chromium || exit /b 1
  set "VS_BROWSER=chromium"
)
:browser_set
echo Browser: %VS_BROWSER%
python tools\docs\make_docs.py %*
exit /b %errorlevel%
