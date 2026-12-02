@echo off
cd /d "%~dp0"
".runtime\python.exe" -B premiere_jumpcut_bridge.py
if errorlevel 1 pause

