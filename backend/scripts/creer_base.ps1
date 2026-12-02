# Crée la base PocketManager sur PostgreSQL 18 (port 5000) SANS le mot de passe de l'utilisateur postgres.
#
# À lancer UNE FOIS, dans PowerShell ouvert « en tant qu'administrateur » :
#   powershell -ExecutionPolicy Bypass -File "C:\Users\Gedeon\Desktop\pocket manager\backend\scripts\creer_base.ps1"
#
# Ce qu'il fait, dans l'ordre :
#   1. sauvegarde pg_hba.conf (le fichier qui décide qui peut se connecter) ;
#   2. autorise pendant quelques secondes les connexions locales sans mot de passe (127.0.0.1 et ::1 uniquement) ;
#   3. redémarre PostgreSQL 18, crée le rôle et la base pocketmanager (scripts/create_db.sql) ;
#   4. remet pg_hba.conf EXACTEMENT comme avant et redémarre, même en cas d'erreur.
# Option : -NouveauMotDePassePostgres "..." pour redonner aussi un mot de passe à l'utilisateur postgres.

param([string]$NouveauMotDePassePostgres = "")

$ErrorActionPreference = "Stop"
$pg = "C:\Program Files\PostgreSQL\18"
$hba = "$pg\data\pg_hba.conf"
$backup = "$hba.sauvegarde-pocketmanager"
$service = "postgresql-x64-18"
$psql = "$pg\bin\psql.exe"
$sql = Join-Path $PSScriptRoot "create_db.sql"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host "Ouvrez PowerShell « en tant qu'administrateur », puis relancez ce script." -ForegroundColor Yellow; exit 1 }
if (-not (Test-Path $sql)) { Write-Host "Fichier introuvable : $sql" -ForegroundColor Red; exit 1 }

Copy-Item $hba $backup -Force
Write-Host "1/4 Sauvegarde de pg_hba.conf faite."
try {
    $lines = Get-Content $hba
    $lines = $lines | ForEach-Object {
        if ($_ -match '^\s*host\s+all\s+all\s+(127\.0\.0\.1/32|::1/128)\s+') { $_ -replace '(scram-sha-256|md5|password)\s*$', 'trust' } else { $_ }
    }
    Set-Content -Path $hba -Value $lines -Encoding ascii
    Restart-Service $service
    Start-Sleep -Seconds 3
    Write-Host "2/4 Accès local temporaire ouvert."

    & $psql -h 127.0.0.1 -p 5000 -U postgres -d postgres -v ON_ERROR_STOP=1 -f $sql
    if ($LASTEXITCODE -ne 0) { throw "La création de la base a échoué (voir le message ci-dessus)." }
    if ($NouveauMotDePassePostgres) {
        $escaped = $NouveauMotDePassePostgres.Replace("'", "''")
        & $psql -h 127.0.0.1 -p 5000 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "ALTER USER postgres PASSWORD '$escaped';" | Out-Null
        Write-Host "    Nouveau mot de passe postgres enregistré."
    }
    Write-Host "3/4 Rôle et base pocketmanager créés." -ForegroundColor Green
}
finally {
    Copy-Item $backup $hba -Force
    Remove-Item $backup -Force
    Restart-Service $service
    Write-Host "4/4 pg_hba.conf remis comme avant, PostgreSQL redémarré."
}
