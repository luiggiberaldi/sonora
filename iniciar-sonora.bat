@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo No se encontro Python en el PATH. Instala Python 3.10 o superior desde https://www.python.org/downloads/
  pause
  exit /b 1
)

python -c "import fastapi, uvicorn, httpx, yt_dlp" >nul 2>nul
if errorlevel 1 (
  echo Instalando dependencias del backend por primera vez...
  python -m pip install -r server\requirements.txt
  if errorlevel 1 (
    echo No se pudieron instalar las dependencias. Revisa la conexion e intentalo de nuevo.
    pause
    exit /b 1
  )
)

python server\app.py
if errorlevel 1 pause
