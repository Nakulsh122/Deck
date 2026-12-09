@echo off
echo ========================================================
echo   FreeDeck Firewall Configuration
echo ========================================================
echo Adding Inbound Rule for Port 8080 (TCP)...
netsh advfirewall firewall add rule name="FreeDeck PC Server Port 8080" dir=in action=allow protocol=TCP localport=8080
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [SUCCESS] Port 8080 is now allowed through Windows Defender Firewall!
    echo Your phone can now connect directly to FreeDeck.
) else (
    echo.
    echo [ERROR] Failed to add firewall rule. Please right-click this file and select "Run as administrator".
)
echo.
pause

