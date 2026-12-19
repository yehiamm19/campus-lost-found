@echo off
setlocal
title CSE363 AWS Launcher
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-aws.ps1" %*
if errorlevel 1 (
  echo.
  echo The launcher stopped with an error. Read the message above.
)
echo.
pause
