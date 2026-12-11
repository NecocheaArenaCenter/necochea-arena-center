@echo off
setlocal
cd /d "C:\Users\Necoc\necochea-arena-center"
set "NODE_ENV=production"
set "NEXT_PUBLIC_SITE_URL=https://necocheaarenacenter.com.ar"
set "LIBSQL_URL=file:./data/nac.db"
rem Avoid a second instance if port 3000 is already served.
netstat -ano | findstr /C:"127.0.0.1:3000" | findstr /C:"LISTENING" >nul 2>&1
if not errorlevel 1 exit /b 0
:loop
echo [%DATE% %TIME%] starting NAC production on 127.0.0.1:3000 >> "%TEMP%\nac-site-prod.log"
"C:\Program Files\nodejs\node.exe" "C:\Users\Necoc\necochea-arena-center\node_modules\next\dist\bin\next" start -H 127.0.0.1 -p 3000 >> "%TEMP%\nac-site-prod.log" 2>&1
echo [%DATE% %TIME%] node exited with code %ERRORLEVEL%; restarting in 5s >> "%TEMP%\nac-site-prod.log"
ping -n 6 127.0.0.1 >nul
goto loop