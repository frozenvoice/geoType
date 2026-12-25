@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title GeoType

pushd "%~dp0"
if errorlevel 1 goto failed

where.exe node.exe >nul 2>&1
if errorlevel 1 goto node_missing

node.exe "scripts\launch.mjs" %*
if errorlevel 1 goto failed
popd
exit /b 0

:node_missing
echo [오류] Node.js를 찾을 수 없습니다. https://nodejs.org 에서 Node.js 22를 설치한 뒤 다시 실행해 주세요.

:failed
echo.
echo 실행하지 못했습니다. 위 내용을 확인해 주세요.
pause
exit /b 1
