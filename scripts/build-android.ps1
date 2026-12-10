$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$sdkRoot = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$javaRoot = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:\Program Files\Android\Android Studio\jbr' }
$sdkTools = Join-Path $sdkRoot 'build-tools\36.0.0'
$androidJar = Join-Path $sdkRoot 'platforms\android-36\android.jar'
$stage = Join-Path $projectRoot 'android\build'
$web = Join-Path $stage 'assets\web'
$releaseDir = Join-Path $projectRoot 'releases'
$signingDir = Join-Path $projectRoot 'android\.signing'
$keystore = Join-Path $signingDir 'preview.p12'
$apk = Join-Path $releaseDir 'Flappyfy-Android.apk'
foreach ($dir in @($web, "$stage\res\drawable", "$stage\compiled", "$stage\classes", "$stage\dex", $releaseDir, $signingDir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
}
function Run-Tool([string]$exe, [string[]]$toolArgs) {
    & $exe @toolArgs
    if ($LASTEXITCODE -ne 0) { throw "$exe failed with exit code $LASTEXITCODE" }
}
Push-Location $projectRoot
try {
    # Public Vite configuration is inlined, just as in a Vite production build.
    $config = @{}
    if (Test-Path '.env') {
        foreach ($line in Get-Content '.env') {
            if ($line -match '^\s*(VITE_[A-Z0-9_]+)\s*=\s*(.*)\s*$') {
                $config[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
            }
        }
    }
    $config['VITE_SPOTIFY_REDIRECT_URI'] = 'http://127.0.0.1:5173/'
    $envJson = ConvertTo-Json $config -Compress
    Run-Tool '.\node_modules\@esbuild\win32-x64\esbuild.exe' @('src/main.jsx', '--bundle', '--minify', '--jsx=automatic', '--format=esm', '--target=chrome100', "--outfile=$web\app.js", "--define:import.meta.env=$envJson", '--define:process.env.NODE_ENV="production"')
    $html = [IO.File]::ReadAllText((Join-Path $projectRoot 'index.html'))
    $html = $html.Replace('%BASE_URL%', './').Replace('<script type="module" src="/src/main.jsx"></script>', '<link rel="stylesheet" href="./app.css"><script type="module" src="./app.js"></script>')
    [IO.File]::WriteAllText("$web\index.html", $html, [Text.UTF8Encoding]::new($false))
    Copy-Item public\* $web -Force
    Copy-Item public\icon-192.png "$stage\res\drawable\icon.png" -Force
    Run-Tool "$sdkTools\aapt2.exe" @('compile', '--dir', "$stage\res", '-o', "$stage\compiled\resources.zip")
    Run-Tool "$sdkTools\aapt2.exe" @('link', '-o', "$stage\base.apk", '-I', $androidJar, '--manifest', 'android\AndroidManifest.xml', "$stage\compiled\resources.zip")
    $sources = @(Get-ChildItem android\src -Recurse -Filter *.java | ForEach-Object FullName)
    Run-Tool "$javaRoot\bin\javac.exe" (@('--release', '8', '-classpath', $androidJar, '-d', "$stage\classes") + $sources)
    $classes = @(Get-ChildItem "$stage\classes" -Recurse -Filter *.class | ForEach-Object FullName)
    Run-Tool "$javaRoot\bin\java.exe" (@('-cp', "$sdkTools\lib\d8.jar", 'com.android.tools.r8.D8', '--lib', $androidJar, '--min-api', '26', '--output', "$stage\dex") + $classes)
    Copy-Item "$stage\base.apk" "$stage\unsigned.apk" -Force
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::Open("$stage\unsigned.apk", [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($asset in Get-ChildItem "$stage\assets" -File -Recurse) {
            $entry = 'assets/' + [IO.Path]::GetRelativePath("$stage\assets", $asset.FullName).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $asset.FullName, $entry) | Out-Null
        }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$stage\dex\classes.dex", 'classes.dex') | Out-Null
    } finally { $zip.Dispose() }
    Run-Tool "$sdkTools\zipalign.exe" @('-f', '4', "$stage\unsigned.apk", "$stage\aligned.apk")
    if (!(Test-Path $keystore)) {
        Run-Tool "$javaRoot\bin\keytool.exe" @('-genkeypair', '-noprompt', '-keystore', $keystore, '-storetype', 'PKCS12', '-storepass', 'android', '-keypass', 'android', '-alias', 'flappyfy-preview', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Flappyfy Preview')
    }
    Run-Tool "$javaRoot\bin\java.exe" @('-jar', "$sdkTools\lib\apksigner.jar", 'sign', '--ks', $keystore, '--ks-pass', 'pass:android', '--ks-key-alias', 'flappyfy-preview', '--out', $apk, "$stage\aligned.apk")
    Run-Tool "$javaRoot\bin\java.exe" @('-jar', "$sdkTools\lib\apksigner.jar", 'verify', '--verbose', $apk)
    Run-Tool "$sdkTools\zipalign.exe" @('-c', '4', $apk)
    Get-FileHash $apk -Algorithm SHA256
    Write-Output "Built $apk"
} finally { Pop-Location }
