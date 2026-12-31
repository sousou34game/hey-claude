$ErrorActionPreference = 'Stop'
$d = Join-Path $PSScriptRoot '..\plugins\pilote\hooks'
$net = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $net 'csc.exe'
$meta = 'C:\Windows\System32\WinMetadata'
$commun = @('-nologo', '-optimize', '-unsafe', '-codepage:65001', '-platform:x64', '-r:System.Drawing.dll')
$refs = @('-r:System.Web.Extensions.dll', "-r:$net\WPF\UIAutomationClient.dll", "-r:$net\WPF\UIAutomationTypes.dll",
    "-r:$net\WPF\WindowsBase.dll", "-r:$net\System.Runtime.dll", "-r:$net\System.Runtime.WindowsRuntime.dll")
foreach ($n in 'Foundation','Graphics','Media','Storage') { $refs += "-r:$meta\Windows.$n.winmd" }
$sources = foreach ($n in 'pilote','tour','cerveau','ecran','stabilite') { Join-Path $d "$n.cs" }
$sortie = Join-Path ([IO.Path]::GetTempPath()) ("pilote-tests-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $sortie | Out-Null
& $csc @commun @refs "-out:$sortie\pilote.exe" @sources
if ($LASTEXITCODE) { throw 'Compilation de Pilote impossible' }
& $csc @commun '-r:System.Windows.Forms.dll' '-target:winexe' "-out:$sortie\overlay.exe" "$d\overlay.cs"
if ($LASTEXITCODE) { throw 'Compilation du cadre impossible' }
& $csc @commun @refs "-out:$sortie\tests.exe" '-main:TestVues' @sources "$PSScriptRoot\pilote-vues.cs"
if ($LASTEXITCODE) { throw 'Compilation des tests impossible' }
& "$sortie\tests.exe"
if ($LASTEXITCODE) { throw 'Tests de Pilote en echec' }
