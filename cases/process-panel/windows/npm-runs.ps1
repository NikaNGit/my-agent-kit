$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$currentSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$processes = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId, ParentProcessId, CreationDate)

function Get-RunMembers($root) {
    $queue = New-Object 'System.Collections.Generic.Queue[object]'
    $seen = New-Object 'System.Collections.Generic.HashSet[int]'
    $members = New-Object 'System.Collections.Generic.List[object]'
    $queue.Enqueue($root)
    while ($queue.Count -gt 0) {
        $parent = $queue.Dequeue()
        if (!$parent.CreationDate -or !$seen.Add([int]$parent.ProcessId)) { continue }
        $members.Add([PSCustomObject]@{
            pid = [int]$parent.ProcessId
            startedAt = $parent.CreationDate.ToUniversalTime().ToString('o')
        })
        foreach ($child in $processes) {
            if ($child.ParentProcessId -eq $parent.ProcessId -and $child.CreationDate -and
                $child.CreationDate -ge $parent.CreationDate) {
                $queue.Enqueue($child)
            }
        }
    }
    return $members.ToArray()
}
$items = @(
    Get-CimInstance -ClassName Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object { $_.CommandLine -like '*npm-cli.js*' } |
        ForEach-Object {
            try {
                $owner = Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid
                if ($owner.ReturnValue -eq 0 -and $owner.Sid -eq $currentSid -and $_.CreationDate) {
                    [PSCustomObject]@{
                        pid = [int]$_.ProcessId
                        startedAt = $_.CreationDate.ToUniversalTime().ToString('o')
                        commandLine = $_.CommandLine
                        members = @(Get-RunMembers $_)
                    }
                }
            } catch {
                # A process may have exited before its owner could be read.
            }
        }
)
ConvertTo-Json -InputObject $items -Depth 5 -Compress
