# Rebuild the BrainLift Explorer data from brainlifts/ and publish it to GitHub Pages.
# Usage (from anywhere):
#   powershell -ExecutionPolicy Bypass -File webui\publish.ps1
$ErrorActionPreference = "Stop"

# repo root = parent of this script's folder (webui/)
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "Rebuilding site data from brainlifts/ ..."
python "webui/build_data.py"

git add -A
$changed = git status --porcelain
if (-not $changed) {
    Write-Host "No changes to publish."
    exit 0
}

$msg = "Update brainlifts " + (Get-Date -Format "yyyy-MM-dd HH:mm")
git commit -m $msg
git push

Write-Host ""
Write-Host "Pushed. GitHub Actions will rebuild and redeploy the site in ~1-2 minutes."
