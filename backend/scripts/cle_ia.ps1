# Enregistre la clé d'API de Pocket AI dans backend/.env, sans l'afficher ni l'envoyer nulle part.
# Usage (PowerShell normal, pas besoin d'administrateur) :
#   powershell -ExecutionPolicy Bypass -File "C:\Users\Gedeon\Desktop\pocket manager\backend\scripts\cle_ia.ps1"

$ErrorActionPreference = "Stop"
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) ".env"
if (-not (Test-Path $envFile)) { Write-Host "Fichier introuvable : $envFile" -ForegroundColor Red; exit 1 }

$secure = Read-Host "Collez votre clé d'API (Groq ou autre fournisseur, elle reste masquée), puis Entrée" -AsSecureString
$key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim().Trim('"').Trim("'")
if ($key.Length -lt 20 -or $key -match '\s') { Write-Host "Cette clé semble incomplète. Rien n'a été modifié." -ForegroundColor Yellow; exit 1 }

$lines = Get-Content $envFile -Encoding UTF8
if ($lines -match '^AI_API_KEY=') { $lines = $lines -replace '^AI_API_KEY=.*$', "AI_API_KEY=$key" } else { $lines += "AI_API_KEY=$key" }
[IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding $false))
Write-Host "Clé enregistrée dans backend\.env ($($key.Length) caractères). Redémarrez l'API (Ctrl+C puis manage.py runserver)." -ForegroundColor Green
