@echo off
setlocal
cd /d "%~dp0"

echo.
echo  =============================================
echo   Compilando Sonora v1.0.0 (Windows .exe)
echo  =============================================
echo.

python -c "import PyInstaller, webview" >nul 2>&1
if errorlevel 1 (
  echo Instalando dependencias de compilacion (pyinstaller, pywebview)...
  python -m pip install -r server\requirements.txt pyinstaller pywebview
  if errorlevel 1 (
    echo [ERROR] No se pudieron instalar las dependencias.
    pause
    exit /b 1
  )
)

echo Generando ejecutable en dist\Sonora\Sonora.exe ...
python -m PyInstaller ^
  --noconfirm ^
  --clean ^
  --onedir ^
  --windowed ^
  --name "Sonora" ^
  --icon "icons\sonora.ico" ^
  --add-data "index.html;." ^
  --add-data "manifest.webmanifest;." ^
  --add-data "sw.js;." ^
  --add-data "css;css" ^
  --add-data "js;js" ^
  --add-data "icons;icons" ^
  --hidden-import "uvicorn.logging" ^
  --hidden-import "uvicorn.loops.auto" ^
  --hidden-import "uvicorn.protocols.http.auto" ^
  --hidden-import "uvicorn.protocols.websockets.auto" ^
  --hidden-import "uvicorn.lifespan.on" ^
  --hidden-import "server.app" ^
  --collect-submodules "segno" ^
  --exclude-module "numpy" ^
  --exclude-module "pytest" ^
  --exclude-module "scipy" ^
  --exclude-module "matplotlib" ^
  --exclude-module "tkinter" ^
  desktop.py

if errorlevel 1 (
  echo.
  echo [ERROR] Fallo la compilacion de Sonora.exe.
  pause
  exit /b 1
)

echo.
echo  [OK] Listo! Tu app portable esta en:
echo       %~dp0dist\Sonora\Sonora.exe
echo.
echo  Puedes comprimir la carpeta dist\Sonora en un .zip y llevarla a cualquier PC Windows 10/11.
echo.
endlocal
