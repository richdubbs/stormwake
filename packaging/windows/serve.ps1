# Serves the STORMWAKE game to this computer only, then opens it in your browser.
# With -Check it serves nothing and only reports what answers on the port (used by Host STORMWAKE.cmd):
# exit 0 = this copy of the game, 1 = nothing, 2 = something else. -WaitSeconds waits for this copy to appear.
param([int]$Port = 4173, [switch]$NoBrowser, [switch]$Check, [int]$WaitSeconds = 0)

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'game'))
$url = "http://localhost:$Port/"
$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.txt'  = 'text/plain; charset=utf-8'
}

$build = ''
$buildFile = Join-Path $root 'build.txt'
if (Test-Path -LiteralPath $buildFile -PathType Leaf) { $build = [IO.File]::ReadAllText($buildFile).Trim() }

# 'same' = this build is being served on the port, 'none' = nothing answers, 'other' = anything else.
function Get-PortState {
  # Ask Windows what is listening: trying to connect to a free port takes seconds to fail.
  $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
  if (-not ($listeners | Where-Object { $_.Port -eq $Port })) { return 'none' }
  try {
    $request = [Net.WebRequest]::Create("${url}build.txt")
    $request.Proxy = $null
    $request.Timeout = 5000
    $response = $request.GetResponse()
    try {
      $served = (New-Object IO.StreamReader($response.GetResponseStream())).ReadToEnd().Trim()
    } finally {
      $response.Close()
    }
    if ($build -and $served -eq $build) { return 'same' }
  } catch {
    # An error page, no answer, or something that does not speak HTTP.
  }
  return 'other'
}

if ($Check) {
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  while ($true) {
    $state = Get-PortState
    if ($state -eq 'same' -or (Get-Date) -ge $deadline) { break }
    Start-Sleep -Milliseconds 300
  }
  if ($state -eq 'same') { exit 0 }
  if ($state -eq 'none') { exit 1 }
  exit 2
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add($url)
try {
  $listener.Start()
} catch {
  if ((Get-PortState) -eq 'same') {
    Write-Host "STORMWAKE is already running. Play it at $url"
    if (-not $NoBrowser) { Start-Process $url }
  } else {
    # Opening the browser here would show the other copy, and an old copy cannot join a race.
    Write-Host "Port $Port is already in use, probably by a different copy of STORMWAKE."
    Write-Host 'Close the other STORMWAKE black window, then start this one again.'
  }
  exit 1
}

Write-Host ''
Write-Host "STORMWAKE is running at $url"
Write-Host 'Keep this window open while you play. Close it to quit.'
if (-not $NoBrowser) { Start-Process $url }

while ($listener.IsListening) {
  $context = $listener.GetContext()
  try {
    $relative = [Uri]::UnescapeDataString($context.Request.Url.AbsolutePath).TrimStart('/')
    if ($relative -eq '') { $relative = 'index.html' }
    $path = [IO.Path]::GetFullPath((Join-Path $root $relative))
    $inside = $path.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)
    if (-not [Net.IPAddress]::IsLoopback($context.Request.RemoteEndPoint.Address)) {
      # The localhost prefix only matches the Host header, which another computer could fake.
      $context.Response.StatusCode = 403
    } elseif ($inside -and (Test-Path -LiteralPath $path -PathType Leaf)) {
      $bytes = [IO.File]::ReadAllBytes($path)
      $type = $types[[IO.Path]::GetExtension($path).ToLowerInvariant()]
      if (-not $type) { $type = 'application/octet-stream' }
      $context.Response.ContentType = $type
      $context.Response.ContentLength64 = $bytes.Length
      if ($context.Request.HttpMethod -ne 'HEAD') {
        $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      }
    } else {
      $context.Response.StatusCode = 404
    }
  } catch {
    # A browser that drops a connection must not stop the server. A path Windows cannot read is a 404.
    try { $context.Response.StatusCode = 404 } catch {}
  } finally {
    try { $context.Response.Close() } catch {}
  }
}
