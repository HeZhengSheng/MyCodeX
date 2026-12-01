@echo off
cd /d "%~dp0.."
call ".\node_modules\.bin\vp.cmd" run dev:desktop
if errorlevel 1 pause
