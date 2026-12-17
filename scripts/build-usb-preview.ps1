# Local ARM64 USB development build. Embed Hermes bytecode and the public
# localhost certificate. This script never installs the APK or touches app data.
[CmdletBinding()]
param([switch]$MeasureStartup)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($env:EAS_BUILD -or $env:EAS_BUILD_PROFILE -or $env:EXPO_PUBLIC_APP_ENV -eq 'production') {
    throw 'Run from a local development environment.'
}
if (!(Test-Path -LiteralPath "$root/backend/.local-https/localhost.crt")) {
    throw 'Start the local HTTPS backend first.'
}
$previous = @($env:NODE_ENV, $env:EXPO_PUBLIC_APP_ENV, $env:EXPO_PUBLIC_API_URL, $env:EXPO_PUBLIC_STARTUP_TIMING)
Push-Location "$root/mobile/android"
try {
    $env:NODE_ENV = 'production'
    $env:EXPO_PUBLIC_APP_ENV = 'development'
    $env:EXPO_PUBLIC_API_URL = 'https://127.0.0.1:4443'
    $env:EXPO_PUBLIC_STARTUP_TIMING = if ($MeasureStartup) { '1' } else { '0' }
    node ../plugins/plain-launch.js
    if ($LASTEXITCODE) { throw 'Android launch configuration failed' }
    # Gradle doesn't track Expo's public environment variables as bundle inputs.
    $bundle = 'app/build/generated/assets/react/release/index.android.bundle'
    if (Test-Path -LiteralPath $bundle) { Remove-Item -LiteralPath $bundle }
    ./gradlew.bat --offline --max-workers=3 -I ../../scripts/android-test.gradle -I ../../scripts/android-local-https.gradle -PlocalEmbedded=true -PreactNativeArchitectures=arm64-v8a :app:assembleRelease
    if ($LASTEXITCODE) { throw 'Local Android build failed' }
    $version = (Get-Content -LiteralPath ../app.json -Raw | ConvertFrom-Json).expo.version
    $out = "app/build/outputs/apk/pingpingme-$version-usb-local.apk"
    Copy-Item -LiteralPath app/build/outputs/apk/release/app-release.apk -Destination $out
    Get-FileHash -LiteralPath $out
} finally {
    $env:NODE_ENV,$env:EXPO_PUBLIC_APP_ENV,$env:EXPO_PUBLIC_API_URL,$env:EXPO_PUBLIC_STARTUP_TIMING = $previous
    Pop-Location
}
