# Build/run the APIWeave desktop (Electron) app on Windows.
#   .\scripts\desktop.ps1          # dev: build and run from source
#   .\scripts\desktop.ps1 build    # dev: packaged app in app/release, not an installer
#   .\scripts\desktop.ps1 release  # the installers users get; they open the real profile
#
# dev and build keep their database and settings in app/.dev-profile, so they
# never touch the installed app and go away with the checkout.
#
# Single-process Electron app — everything runs inside the Electron process.
param([ValidateSet('dev', 'build', 'release')][string]$Command = 'dev')
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$app = Join-Path $repo 'app'

if (-not (Test-Path (Join-Path $app 'node_modules'))) { npm --prefix $app install }

$script = if ($Command -eq 'release') { 'build:release' } else { $Command }
npm --prefix $app run $script
exit $LASTEXITCODE
