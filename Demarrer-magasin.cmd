@echo off
cd /d "%~dp0"
if not exist "node_modules\@sap\cds\package.json" (
  echo Installation requise : npm install
  pause
  exit /b 1
)
if not exist ".private-client\access.json" (
  echo Premiere utilisation : configurez vos acces prives.
  call npm run client:setup
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Ouvrez ensuite http://127.0.0.1:4004/ dans votre navigateur.
echo Gardez cette fenetre ouverte pendant l'utilisation du magasin.
call npm run client:start
pause
