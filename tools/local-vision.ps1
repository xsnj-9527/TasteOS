# 在独立目录准备本机已经安装的模型，避免改写原始清单或删除其他模型。
param([string]$Name = 'qwen3.5:9b', [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
if ($Name -notmatch '^([a-zA-Z0-9_-][a-zA-Z0-9._-]*):([a-zA-Z0-9_-][a-zA-Z0-9._-]*)$') {
    throw '请使用本地模型名和标签，如 qwen3.5:9b'
}
$relative = "manifests/registry.ollama.ai/library/$($Matches[1])/$($Matches[2])"
$source = Join-Path $env:USERPROFILE '.ollama/models'
$cache = Join-Path $PSScriptRoot '../src-tauri/target/local-vision'
$manifest = Join-Path $source $relative
if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) { throw "不存在本地清单 $manifest" }
$data = Get-Content -LiteralPath $manifest -Encoding UTF8 -Raw | ConvertFrom-Json
if ($data.remote_host -or $data.remote_model -or !$data.layers) { throw '仅支持本机完整模型' }
$target = Join-Path $cache $relative
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target),(Join-Path $cache 'blobs') | Out-Null
foreach ($entry in (@($data.config) + @($data.layers))) {
    if ($entry.digest -notmatch '^sha256:[a-f0-9]{64}$') { throw '模型清单摘要无效' }
    $file = 'blobs/' + $entry.digest.Replace(':','-')
    $dst = Join-Path $cache $file
    if (!(Test-Path -LiteralPath $dst) -or (Get-Item -LiteralPath $dst).Length -ne $entry.size) {
        Write-Output "正在复制本地权重 $file"
        Copy-Item -LiteralPath (Join-Path $source $file) -Destination $dst
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($dst)
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $sha.Dispose() }
    if ($digest -ne $entry.digest.Substring(7)) {
        throw '本地模型内容与清单不符'
    }
}
Copy-Item -LiteralPath $manifest -Destination $target
if (!$PrepareOnly) {
    $env:OLLAMA_MODELS = (Resolve-Path -LiteralPath $cache).Path
    $env:OLLAMA_HOST = '127.0.0.1:11434'
    $env:OLLAMA_NO_CLOUD = '1'
    $env:OLLAMA_NOPRUNE = '1'
    ollama serve
}

