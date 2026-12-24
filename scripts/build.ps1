# Package this checkout's development app on Windows, in its own profile.
& "$PSScriptRoot\desktop.ps1" build
exit $LASTEXITCODE
