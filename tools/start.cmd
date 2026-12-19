@echo off
setlocal
pushd "%~dp0.." || exit /b 1
if not exist "data.js" exit /b 2
python -m http.server 8080 --bind 127.0.0.1 || exit /b 1
popd
exit /b 0
