param([int]$RunId, [string]$StartedAt)
$ErrorActionPreference = 'Stop'
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$all = @(Get-CimInstance Win32_Process)
$root = $all | Where-Object { $_.ProcessId -eq $RunId }
if (!$root -or !$root.CreationDate -or
    $root.CreationDate.ToUniversalTime().ToString('o') -ne $StartedAt -or
    $root.Name -ne 'node.exe' -or $root.CommandLine -notmatch 'npm-cli\.js' -or
    $root.CommandLine -notmatch '\b(run|run-script)\s+dev\b') { exit 1 }
$queue = New-Object 'System.Collections.Generic.Queue[object]'
$members = New-Object 'System.Collections.Generic.List[object]'
$seen = New-Object 'System.Collections.Generic.HashSet[int]'
$queue.Enqueue($root)
while ($queue.Count -gt 0) {
    $parent = $queue.Dequeue()
    if (!$parent.CreationDate -or !$seen.Add([int]$parent.ProcessId)) { continue }
    $owner = Invoke-CimMethod -InputObject $parent -MethodName GetOwnerSid
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid) { exit 1 }
    $members.Add($parent)
    foreach ($child in $all) {
        if ($child.ParentProcessId -eq $parent.ProcessId -and $child.CreationDate -and
            $child.CreationDate -ge $parent.CreationDate) { $queue.Enqueue($child) }
    }
}
$members.Reverse()
foreach ($member in $members) {
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($member.ProcessId)"
    if (!$current) { continue }
    if ($current.CreationDate -ne $member.CreationDate) { exit 1 }
    $owner = Invoke-CimMethod -InputObject $current -MethodName GetOwnerSid
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid) { exit 1 }
    & taskkill.exe /PID $member.ProcessId | Out-Null
    if ($LASTEXITCODE -ne 0) { exit 1 }
}
Start-Sleep -Milliseconds 500
foreach ($member in $members) {
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($member.ProcessId)"
    if ($current -and $current.CreationDate -eq $member.CreationDate) { exit 1 }
}
