# Run every service on this machine for development (Windows PowerShell).
# Same steps as start-dev.sh. Needs: Node 20+, Python 3.10+, Tesseract, and a
# PostgreSQL you can reach. Settings come from .env at the repo root.
# For a one-command run with nothing installed but Docker: docker compose up --build
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
Set-Location $root

if (-not (Test-Path .env)) {
    Write-Host "No .env found. Creating one from .env.example (demo mode)."
    Copy-Item .env.example .env
}

# Load .env into this process. Windows opened below inherit these variables.
foreach ($line in Get-Content .env) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
        $value = $Matches[2].Trim().Trim('"').Trim("'")
        Set-Item -Path "Env:$($Matches[1])" -Value $value
    }
}

# Next.js reads NEXT_PUBLIC_* from its own folder.
Get-Content .env | Where-Object { $_ -match '^(NEXT_PUBLIC_|API_PROXY_URL|CLERK_SECRET_KEY)' } |
    Set-Content apps\web\.env.local

if (-not (Test-Path node_modules)) { npm ci }
npm run prisma:generate --workspace=server | Out-Null
Push-Location server
npx prisma migrate deploy
Pop-Location

function Start-Window($title, $dir, $command) {
    Write-Host "Starting $title..."
    Start-Process powershell -WorkingDirectory (Join-Path $root $dir) `
        -ArgumentList "-NoExit", "-Command", "`$Host.UI.RawUI.WindowTitle = '$title'; $command"
}

Start-Window "wallet service (5003)" "mcp\wallet-server" "`$env:PORT = '5003'; python app.py"
Start-Window "OCR service (5001)"    "mcp\ocr-server"    "`$env:PORT = '5001'; python app.py"
Start-Window "AI service (5002)"     "mcp\ai-server"     "`$env:PORT = '5002'; python app.py"
Start-Window "API (5000)"            "."                 "npm run dev --workspace=server"
Start-Window "web (3000)"            "."                 "`$env:PORT = '3000'; npm run dev --workspace=apps/web"

Write-Host "Started. Web on http://localhost:3000, API on http://localhost:5000. Close the windows to stop."
