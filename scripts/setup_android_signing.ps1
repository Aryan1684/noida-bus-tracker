# Run locally. No secrets are printed or committed. Requires JDK and GitHub CLI.
[CmdletBinding()]
param(
    [string]$Keystore,
    [string]$Alias = 'noida-release',
    [switch]$NewKey,
    [switch]$ConfigureGitHub
)
$ErrorActionPreference = 'Stop'
$repo = 'Aryan1684/noida-bus-tracker'
$old = '7247b1f38950ea2d5bc290e0e1b577c591932ac373fb5bd97058301952cc1a3e'
$keytoolCommand = Get-Command keytool -ErrorAction SilentlyContinue
if ($keytoolCommand) { $keytool = $keytoolCommand.Source }
else {
    $keytool = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr\bin\keytool.exe'
    if (!(Test-Path $keytool)) { throw 'Install a JDK or Android Studio first (keytool is required).' }
}
if ($ConfigureGitHub) {
    if (!(Get-Command gh -ErrorAction SilentlyContinue)) { throw 'Install GitHub CLI, then run gh auth login.' }
    & gh auth status
    if ($LASTEXITCODE -ne 0) { throw 'Run gh auth login first.' }
}
if ($NewKey) {
    if (!$Keystore) { $Keystore = Join-Path $HOME 'NoidaBusSigning\noida-release.p12' }
    if (Test-Path -LiteralPath $Keystore) { throw 'Refusing to overwrite an existing signing key.' }
    Write-Host 'A new signing key cannot update the old debug-signed installation in place.'
    if ((Read-Host 'Type NEW KEY to create it (does not publish an APK)') -cne 'NEW KEY') { throw 'Cancelled.' }
    New-Item -ItemType Directory -Path (Split-Path -Parent ([IO.Path]::GetFullPath($Keystore))) -Force | Out-Null
    & $keytool -genkeypair -v -storetype PKCS12 -keystore $Keystore -alias $Alias -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Noida Bus Tracker, O=Noida Bus Tracker, C=IN'
    if ($LASTEXITCODE -ne 0) { throw 'Key creation failed.' }
    Write-Host 'Back up the keystore and password securely offline before continuing.'
}
if (!$Keystore) {
    $debug = Join-Path $HOME '.android\debug.keystore'
    if (Test-Path -LiteralPath $debug) {
        $Keystore = $debug
        $Alias = 'androiddebugkey'
        Write-Host 'Checking the local Android debug keystore. This is only a recovery check.'
    } else { throw 'Provide -Keystore with the original key file, or use -NewKey for a replacement.' }
}
$Keystore = (Resolve-Path -LiteralPath $Keystore).Path
$der = [IO.Path]::GetTempFileName()
try {
    & $keytool -exportcert -keystore $Keystore -alias $Alias -file $der
    if ($LASTEXITCODE -ne 0) { throw 'Cannot export the public certificate. Check alias and password.' }
    $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $der).Hash.ToLowerInvariant()
    Write-Host "Certificate SHA-256: $sha"
    $matches = ($sha -eq $old)
    if ($matches) { Write-Host 'Matches the observed public APK certificate.' }
    else { Write-Warning 'Different from the existing public APK. Reinstall or separate package migration will be necessary.' }
    if (!$ConfigureGitHub) { return }
    if (!$matches -and (Read-Host 'Type CONFIGURE NEW KEY to configure CI without publishing') -cne 'CONFIGURE NEW KEY') { throw 'Cancelled.' }
    $sp = Read-Host 'Keystore password' -AsSecureString
    $kp = Read-Host 'Key password (for PKCS12 use the same password)' -AsSecureString
    function Plain([Security.SecureString]$s) {
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
        try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    }
    function Set-Secret([string]$name,[string]$value) {
        $value | & gh secret set $name --repo $repo
        if ($LASTEXITCODE -ne 0) { throw "Could not set $name. Check repository permissions and retry." }
    }
    # Values go to gh over stdin, not command-line arguments or source control.
    Set-Secret 'ANDROID_KEYSTORE_BASE64' ([Convert]::ToBase64String([IO.File]::ReadAllBytes($Keystore)))
    Set-Secret 'ANDROID_KEYSTORE_PASSWORD' (Plain $sp)
    Set-Secret 'ANDROID_KEY_ALIAS' $Alias
    Set-Secret 'ANDROID_KEY_PASSWORD' (Plain $kp)
    if (!$matches) {
        if ((Read-Host 'Type APPROVE REINSTALL MIGRATION to authorize this specific new certificate (no release yet)') -ceq 'APPROVE REINSTALL MIGRATION') {
            & gh variable set ANDROID_MIGRATION_CERT_SHA256 --repo $repo --body $sha
            if ($LASTEXITCODE -ne 0) { throw 'Could not configure the migration certificate.' }
        }
    }
    Write-Host 'GitHub signing secrets configured. No release or update notification was triggered.'
    if (!$matches) { Write-Warning 'Publication remains blocked by the certificate mismatch guard until an explicit migration is approved.' }
    elseif ($Alias -eq 'androiddebugkey') { Write-Warning 'Old debug key recovered; store-ready release still requires a production signing migration.' }
} finally {
    Remove-Item -LiteralPath $der -Force -ErrorAction SilentlyContinue
}
