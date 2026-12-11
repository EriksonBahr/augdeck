@echo off
rem Hook forwarder (C2), Windows half. Same contract as shim.sh: fire-and-forget, hard 2s cap,
rem errors swallowed, always exit 0. `curl.exe` is part of Windows since 10 1803; cmd.exe is used
rem instead of PowerShell because powershell's startup alone costs more than the whole budget.
setlocal
if "%AUGDECK_PORT%"=="" set "AUGDECK_PORT=7777"
if "%AUGDECK_SESSION%"=="" set "AUGDECK_SESSION=unknown"
set "URL=http://127.0.0.1:%AUGDECK_PORT%/hooks/%~1"

if /i "%~1"=="SessionStart" goto reply
if /i "%~1"=="UserPromptSubmit" goto reply

curl.exe -s --max-time 2 -X POST "%URL%" -H "content-type: application/json" -H "x-augdeck-session: %AUGDECK_SESSION%" -H "x-augdeck-claude-pid: %CLAUDE_PID%" --data-binary @- >nul 2>&1
exit /b 0

rem The two events Claude Code reads a reply from. `-s` keeps curl silent on failure, so stdout
rem is either the daemon's JSON or nothing -- the `{`-guard shim.sh carries is redundant here.
:reply
curl.exe -s --max-time 2 -X POST "%URL%" -H "content-type: application/json" -H "x-augdeck-session: %AUGDECK_SESSION%" -H "x-augdeck-claude-pid: %CLAUDE_PID%" --data-binary @- 2>nul
exit /b 0
