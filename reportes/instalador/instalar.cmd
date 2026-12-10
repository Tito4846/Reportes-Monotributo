@echo off
rem Instala (o actualiza) Reportes Monotributo desde la cmd, sin ventanas.
rem Uso:  instalar.cmd                 -> baja la ultima version de GitHub
rem       instalar.cmd C:\ruta\al.exe  -> usa un instalador ya copiado en la PC
setlocal
set "URL=https://github.com/Tito4846/Reportes-Monotributo/releases/latest/download/Instalar-Reportes-Monotributo.exe"
set "INSTALADOR=%~1"

if "%INSTALADOR%"=="" (
  set "INSTALADOR=%TEMP%\Instalar-Reportes-Monotributo.exe"
  echo Descargando Reportes Monotributo...
  curl -fL --progress-bar -o "%TEMP%\Instalar-Reportes-Monotributo.exe" "%URL%" || (echo No se pudo descargar el instalador. & exit /b 1)
)

echo Instalando...
"%INSTALADOR%" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /TASKS="escritorio"
if errorlevel 1 (echo La instalacion fallo. & exit /b 1)

if not exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" if not exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" if not exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" (
  echo Ojo: falta Google Chrome. El bot lo necesita: instalalo antes de usar la app.
)
echo Listo: Reportes Monotributo quedo instalado ^(acceso directo en el escritorio^).
