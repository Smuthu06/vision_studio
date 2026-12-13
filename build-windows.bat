@echo off
rem ===========================================================================
rem  Vision Studio - Windows build script
rem
rem  Builds VisionStudio.exe and places it next to its configuration file
rem  VisionStudio.ini, whose [app] mode setting selects how it runs:
rem      mode = desktop   the editor opens in its own window
rem      mode = web       the editor is served to your browser (tray icon)
rem
rem  Name and icon: config\branding.ini, set BEFORE building:
rem      [branding] name     product name (exe properties, window title, installer)
rem      [build]    exe_name file name of the program, e.g. ACMEStudio -> ACMEStudio.exe
rem      [build]    exe_icon icon embedded in the exe (square PNG 512x512+, SVG or ICO);
rem                          empty = [branding] icon when it is a PNG / SVG / ICO
rem
rem  Usage:   build-windows.bat [installer] [skiptests] [clean] [nopause]
rem      installer   also build the NSIS setup.exe and MSI installers
rem      skiptests   do not run the unit tests before building
rem      clean       delete previous build output first (full rebuild)
rem      nopause     never wait for a key press (for CI / scripts)
rem
rem  Output (exe_name = VisionStudio, the default):
rem           release\VisionStudio\VisionStudio.exe
rem           release\VisionStudio\VisionStudio.ini
rem           release\VisionStudio\ui_config.json     (dropdown lists)
rem           release\VisionStudio\branding.ini       (application name and icon)
rem           release\VisionStudio\manual\            (user manuals for Help, User manual: <lang>.html + images, fonts)
rem           release\VisionStudio\README.txt
rem           release\VisionStudio-portable.zip
rem           release\installers\...              (with "installer")
rem
rem  Needs:   Node.js 18+, Rust (rustup, MSVC toolchain) and the
rem           "Desktop development with C++" workload of Visual Studio
rem           Build Tools. WebView2 is preinstalled on Windows 10/11.
rem ===========================================================================
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "WANT_INSTALLER=0"
set "SKIP_TESTS=0"
set "CLEAN=0"
set "NOPAUSE=0"
for %%A in (%*) do (
    if /i "%%~A"=="installer" set "WANT_INSTALLER=1"
    if /i "%%~A"=="skiptests" set "SKIP_TESTS=1"
    if /i "%%~A"=="clean"     set "CLEAN=1"
    if /i "%%~A"=="nopause"   set "NOPAUSE=1"
    if /i "%%~A"=="help"      goto :usage
    if /i "%%~A"=="/?"        goto :usage
)

rem Pause at the end only when the script was started by double-click.
set "DOUBLECLICK=0"
for %%X in (%cmdcmdline%) do if /i "%%~X"=="/c" set "DOUBLECLICK=1"
if "%NOPAUSE%"=="1" set "DOUBLECLICK=0"

set "EXE_NAME=VisionStudio"
set "OUT=release\VisionStudio"
set "EXE_SRC=src-tauri\target\release\vision-studio.exe"

echo.
echo  ==========================================
echo   Vision Studio - Windows build
echo  ==========================================
echo.

rem ---------------------------------------------------------------- 1. tools
echo [1/6] Checking prerequisites...
call :require node  "Node.js 18 or newer"       "https://nodejs.org/"  || goto :fail
call :require npm   "npm (installed with Node)" "https://nodejs.org/"  || goto :fail
call :require cargo "Rust"                      "https://rustup.rs/"   || goto :fail

set "NODE_MAJOR=0"
for /f "tokens=1 delims=." %%V in ('node -p "process.versions.node"') do set "NODE_MAJOR=%%V"
if !NODE_MAJOR! LSS 18 (
    echo [ERROR] Node.js !NODE_MAJOR! found - version 18 or newer is required.
    goto :fail
)
where rustup >nul 2>nul
if not errorlevel 1 (
    set "TOOLCHAIN="
    for /f "delims=" %%T in ('rustup show active-toolchain 2^>nul') do set "TOOLCHAIN=%%T"
    rem substring test without a pipe (pipes do not see delayed variables)
    if "!TOOLCHAIN:msvc=!"=="!TOOLCHAIN!" (
        echo [WARN] The active Rust toolchain is not MSVC: !TOOLCHAIN!
        echo        Run:  rustup default stable-msvc
    )
)
for /f "delims=" %%V in ('node -p "process.versions.node"') do echo        Node.js %%V
for /f "delims=" %%V in ('cargo --version') do echo        %%V

rem ---------------------------------------------------------------- 2. clean
if "%CLEAN%"=="1" (
    echo [2/6] Cleaning previous build output...
    if exist dist rmdir /s /q dist
    if exist src-tauri\target\branding rmdir /s /q src-tauri\target\branding
    if exist release\installers rmdir /s /q release\installers
    pushd src-tauri
    cargo clean
    popd
) else (
    echo [2/6] Keeping previous build output ^(use "clean" for a full rebuild^)
)

rem ---------------------------------------------------------------- 3. deps
echo [3/6] Installing npm packages...
call npm ci --no-audit --no-fund
if errorlevel 1 (
    echo [ERROR] npm ci failed. Check your network / proxy settings.
    goto :fail
)

rem ------------------------------------------------- branding (name and icon)
echo        Branding from config\branding.ini...
call node scripts\build-branding.mjs "config\branding.ini"
if errorlevel 1 (
    echo [ERROR] config\branding.ini: see the message above.
    goto :fail
)
call "src-tauri\target\branding\branding.cmd"
set "OUT=release\!EXE_NAME!"
echo        Program file: !EXE_NAME!.exe   Product name: !PRODUCT_NAME!

rem ---------------------------------------------------------------- 4. tests
if "%SKIP_TESTS%"=="1" (
    echo [4/6] Skipping tests
) else (
    echo [4/6] Running unit tests...
    call npm test
    if errorlevel 1 (
        echo [ERROR] Unit tests failed - not building. Use "skiptests" to build anyway.
        goto :fail
    )
)

rem ---------------------------------------------------------------- 5. build
if "%WANT_INSTALLER%"=="1" (
    set "BUNDLE_ARGS=--bundles nsis,msi"
    echo [5/6] Building !EXE_NAME!.exe and installers ^(first build takes several minutes^)...
) else (
    set "BUNDLE_ARGS=--no-bundle"
    echo [5/6] Building !EXE_NAME!.exe ^(first build takes several minutes^)...
)
call npx tauri build !BUNDLE_ARGS! --config "!BRAND_CONF!"
if errorlevel 1 (
    echo [ERROR] The build failed. Look at the first "error:" above:
    echo   * "SSL connect error" / "CRYPT_E_NO_REVOCATION_CHECK" while "Updating crates.io index":
    echo       your network blocks the certificate revocation check. Run once in PowerShell
    echo         $env:CARGO_HTTP_CHECK_REVOKE = "false"
    echo       and build again, or add  [http] check-revoke = false  to %%USERPROFILE%%\.cargo\config.toml
    echo   * linker ^(link.exe^) not found: install Visual Studio Build Tools with
    echo       "Desktop development with C++".
    goto :fail
)
if not exist "%EXE_SRC%" (
    echo [ERROR] Expected %EXE_SRC% but it was not produced.
    goto :fail
)

rem ---------------------------------------------------------------- 6. package
echo [6/6] Packaging...
if not exist "%OUT%" mkdir "%OUT%"
copy /y "%EXE_SRC%" "%OUT%\%EXE_NAME%.exe" >nul || goto :fail
rem Keep an existing INI so your settings survive a rebuild. Its name follows the exe: <exe_name>.ini
if exist "%OUT%\%EXE_NAME%.ini" (
    echo        Kept existing %OUT%\%EXE_NAME%.ini
) else (
    copy /y "config\vision-studio.ini" "%OUT%\%EXE_NAME%.ini" >nul || goto :fail
)
rem Keep an existing ui_config.json too: it holds the dropdown lists edited in Settings.
if exist "%OUT%\ui_config.json" (
    echo        Kept existing %OUT%\ui_config.json
) else (
    copy /y "config\ui_config.json" "%OUT%\ui_config.json" >nul || goto :fail
)
rem Keep an existing assistant_kb.json: your team's Assistant answers.
if not exist "%OUT%\assistant_kb.json" copy /y "config\assistant_kb.json" "%OUT%\assistant_kb.json" >nul
rem branding.ini: config\branding.ini is the source (name and icon are set there before building),
rem so it replaces the copy next to the program; a different old copy is kept as branding.ini.bak.
if exist "%OUT%\branding.ini" (
    fc /b "config\branding.ini" "%OUT%\branding.ini" >nul 2>nul || (
        copy /y "%OUT%\branding.ini" "%OUT%\branding.ini.bak" >nul
        echo        Replaced %OUT%\branding.ini - the old one is branding.ini.bak
    )
)
copy /y "config\branding.ini" "%OUT%\branding.ini" >nul || goto :fail
rem logo files: keep them in config\branding\ and write  icon = branding/logo.png
if exist "config\branding\" xcopy /e /i /y /q "config\branding" "%OUT%\branding" >nul
copy /y "config\README-portable.txt" "%OUT%\README.txt" >nul
rem User manuals for Help, User manual. INI: [app] manual_dir = manual
if not exist "%OUT%\manual" mkdir "%OUT%\manual"
rem A manual made for this program by tools\make_docs.bat (GENERATED.txt) is kept as it is
if exist "%OUT%\manual\GENERATED.txt" (
  echo manual\ was made for this program by tools\make_docs.bat: kept ^(delete manual\GENERATED.txt to use the generic manuals^)
  goto :manual_done
)
rem HTML manuals: the program fills in the name, logo, exe/INI name and NATS topic of this build
xcopy /e /i /y /q "docs\user manual\html" "%OUT%\manual" >nul || goto :fail
rem older builds shipped PDFs with the default name; they would never be opened again
if exist "%OUT%\manual\*.pdf" del /q "%OUT%\manual\*.pdf"
:manual_done

if exist "release\%EXE_NAME%-portable.zip" del /q "release\%EXE_NAME%-portable.zip"
where powershell >nul 2>nul
if not errorlevel 1 (
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Compress-Archive -Path '%OUT%\*' -DestinationPath 'release\%EXE_NAME%-portable.zip' -Force"
)

if "%WANT_INSTALLER%"=="1" (
    if not exist release\installers mkdir release\installers
    for %%F in ("src-tauri\target\release\bundle\nsis\*.exe" "src-tauri\target\release\bundle\msi\*.msi") do (
        copy /y "%%~F" "release\installers\" >nul
        echo        Installer: release\installers\%%~nxF
    )
)

echo.
echo  Done.
echo    Program : %CD%\%OUT%\%EXE_NAME%.exe   ^(!PRODUCT_NAME!^)
echo    Settings: %CD%\%OUT%\%EXE_NAME%.ini   ^(mode = desktop ^| web^)
echo    Lists   : %CD%\%OUT%\ui_config.json    ^(edited in File ^> Settings^)
echo    Brand   : %CD%\%OUT%\branding.ini      ^(application name and icon^)
echo    Saves to: project_dir in %EXE_NAME%.ini   ^(default configurations\project_configuration next to the exe^)
echo    Testers : tester_dir, bitfile_dir, datalogger_dir in %EXE_NAME%.ini
if exist "release\%EXE_NAME%-portable.zip" echo    Portable: %CD%\release\%EXE_NAME%-portable.zip
echo.
echo  Edit %EXE_NAME%.ini and set  mode = web  to use !PRODUCT_NAME! in a browser.
echo.
if "%DOUBLECLICK%"=="1" pause
exit /b 0

rem ===========================================================================
:require
rem No ( ) block here: the messages contain parentheses, which would end the block early.
where %~1 >nul 2>nul && exit /b 0
echo [ERROR] %~2 was not found on PATH.
echo         Install it from %~3 and open a new Command Prompt.
exit /b 1

:usage
echo Usage: build-windows.bat [installer] [skiptests] [clean] [nopause]
echo   installer   also build the NSIS setup.exe and MSI installers
echo   skiptests   do not run the unit tests before building
echo   clean       delete previous build output first (full rebuild)
echo   nopause     never wait for a key press (for CI / scripts)
exit /b 0

:fail
echo.
echo  Build FAILED.
if "%DOUBLECLICK%"=="1" pause
exit /b 1
