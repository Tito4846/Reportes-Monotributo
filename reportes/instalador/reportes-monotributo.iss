; Instalador de Reportes Monotributo (Inno Setup 6/7).
; No se compila a mano: `npm run instalador` (desde reportes/) arma la carpeta
; instalador\app y después corre ISCC con este script.

#ifndef Version
  #define Version "1.0.0"
#endif
#define Nombre "Reportes Monotributo"

[Setup]
AppId={{6C1F7E52-8B0A-4C55-9E2B-3A7D2F4B9C11}
AppName={#Nombre}
AppVersion={#Version}
AppVerName={#Nombre} {#Version}
AppPublisher=Estudio Piccinini
; Se instala para el usuario (sin pedir permisos de administrador).
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\{#Nombre}
DefaultGroupName={#Nombre}
DisableProgramGroupPage=yes
DisableDirPage=yes
OutputDir=salida
OutputBaseFilename=Instalar-Reportes-Monotributo-{#Version}
SetupIconFile=app\icono.ico
UninstallDisplayIcon={app}\icono.ico
UninstallDisplayName={#Nombre}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Si la app está abierta, la cierra para poder reemplazar sus archivos.
CloseApplications=force
RestartApplications=no

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "escritorio"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"

[InstallDelete]
; La app compilada cambia de nombres de archivo en cada versión: se limpia antes.
Type: filesandordirs; Name: "{app}\web"

[Files]
Source: "app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#Nombre}"; Filename: "{app}\node\node.exe"; Parameters: """{app}\lanzador.mjs"""; WorkingDir: "{app}"; IconFilename: "{app}\icono.ico"; Flags: runminimized
Name: "{group}\Carpeta de datos"; Filename: "{localappdata}\{#Nombre}"
Name: "{userdesktop}\{#Nombre}"; Filename: "{app}\node\node.exe"; Parameters: """{app}\lanzador.mjs"""; WorkingDir: "{app}"; IconFilename: "{app}\icono.ico"; Flags: runminimized; Tasks: escritorio

[Run]
Filename: "{app}\node\node.exe"; Parameters: """{app}\lanzador.mjs"""; WorkingDir: "{app}"; Description: "Abrir {#Nombre}"; Flags: nowait postinstall skipifsilent runminimized
; Actualización desde la app (/actualizacion=si): vuelve a levantar el servidor sin abrir otra ventana.
Filename: "{app}\node\node.exe"; Parameters: """{app}\lanzador.mjs"" --sin-ventana"; WorkingDir: "{app}"; Flags: nowait runhidden; Check: EsActualizacion

[UninstallRun]
; Apaga el servidor si quedó andando (solo el node.exe de esta instalación).
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; \
  Parameters: "-NoProfile -Command ""Get-Process node -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -eq '{app}\node\node.exe' } | Stop-Process -Force"""; \
  Flags: runhidden; RunOnceId: "ApagarServidor"

[Code]
// Los datos (clientes, historial, perfil de Chrome del bot) viven en
// %LOCALAPPDATA%\Reportes Monotributo y se conservan al desinstalar,
// salvo que el usuario elija borrarlos.

function EsActualizacion: Boolean;
begin
  Result := ExpandConstant('{param:actualizacion|no}') = 'si';
end;

// Al actualizar, apaga el servidor de la versión anterior si quedó andando.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Codigo: Integer;
begin
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    ExpandConstant('-NoProfile -Command "Get-Process node -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -eq ''{app}\node\node.exe'' } | Stop-Process -Force"'),
    '', SW_HIDE, ewWaitUntilTerminated, Codigo);
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    if MsgBox('¿Borrar también los datos de la app (clientes, historial y reportes generados)?' + #13#10 +
              'Si vas a reinstalar, elegí No.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(ExpandConstant('{localappdata}\{#Nombre}'), True, True, True);
end;
