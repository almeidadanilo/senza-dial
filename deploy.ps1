# Deploys the demo to Cloudflare.
# Copies only the runtime files into .\dist (ref/, README, scripts are left out), then uploads with Wrangler.
#   First time:  npx wrangler login
#   Every time:  .\deploy.ps1                 (Worker with static assets: settings in wrangler.jsonc)
#                .\deploy.ps1 -Pages          (Cloudflare Pages project instead, named by -Project)
param(
  [switch]$Pages,
  [string]$Project = 'senza-dial'
)
$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$out  = Join-Path $root 'dist'
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory $out | Out-Null
foreach ($p in 'index.html', '_headers', 'config', 'shared', 'shell', 'eras') {
  Copy-Item (Join-Path $root $p) $out -Recurse
}

Push-Location $root
try {
  if ($Pages) {
    # Pages runs a _worker.js placed in the output folder ("advanced mode").
    Copy-Item (Join-Path $root '_worker.js') $out
    npx wrangler pages deploy $out --project-name $Project --branch main --commit-dirty=true
  } else {
    # Worker + assets: wrangler.jsonc points "main" at .\_worker.js and serves .\dist as static assets.
    npx wrangler deploy
  }
} finally { Pop-Location }
