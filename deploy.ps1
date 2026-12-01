# Deploys the demo to Cloudflare Pages.
# Copies only the runtime files into .\dist (ref/, README, scripts are left out), then uploads with Wrangler.
#   First time:  npx wrangler login
#                npx wrangler pages project create senza-dial --production-branch main
#   Every time:  .\deploy.ps1
param([string]$Project = 'senza-dial')

$root = $PSScriptRoot
$out  = Join-Path $root 'dist'
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory $out | Out-Null
foreach ($p in 'index.html', '_headers', 'config', 'shared', 'shell', 'eras') {
  Copy-Item (Join-Path $root $p) $out -Recurse
}
npx wrangler pages deploy $out --project-name $Project --branch main --commit-dirty=true
