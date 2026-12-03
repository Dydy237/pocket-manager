# Sauvegarde locale de la base PocketManager (ordinateur de développement, PostgreSQL 18 sur le port 5000).
#
#   powershell -ExecutionPolicy Bypass -File "backend\scripts\sauvegarde.ps1"
#
# Le mot de passe de la base est lu dans backend\.env (DB_PASSWORD) : il n'est ni affiché ni demandé.
# Les sauvegardes vont dans backend\backups\ (ignoré par Git) et les 14 plus récentes sont gardées.
# Restaurer : pg_restore --no-owner -d pocketmanager_essai backend\backups\<fichier>.dump

$ErrorActionPreference = "Stop"
$backend = Split-Path -Parent $PSScriptRoot
$vars = @{}
Get-Content (Join-Path $backend ".env") | Where-Object { $_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$' } | ForEach-Object { $vars[$Matches[1]] = $Matches[2].Trim() }

$dir = Join-Path $backend "backups"
New-Item -ItemType Directory -Force $dir | Out-Null
$out = Join-Path $dir ("pocketmanager-" + (Get-Date -Format "yyyy-MM-dd_HHmm") + ".dump")

$env:PGPASSWORD = $vars["DB_PASSWORD"]
try {
    & "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --format=custom --no-owner `
        -h $vars["DB_HOST"] -p $vars["DB_PORT"] -U $vars["DB_USER"] -f $out $vars["DB_NAME"]
    if ($LASTEXITCODE -ne 0) { throw "pg_dump a échoué." }
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Get-ChildItem $dir -Filter "pocketmanager-*.dump" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 14 | Remove-Item
Write-Host "Sauvegarde faite : $out ($([math]::Round((Get-Item $out).Length / 1KB)) Ko)"
