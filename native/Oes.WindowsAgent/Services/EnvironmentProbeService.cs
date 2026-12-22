using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;
using Oes.WindowsAgent.Models;

namespace Oes.WindowsAgent.Services;

public sealed class EnvironmentProbeService
{
    private const int SmCMonitors = 80;
    private const int SmRemoteSession = 0x1000;

    private static readonly string[] SmbiosVmTokens =
    [
        "VMware",
        "VirtualBox",
        "VBOX",
        "QEMU",
        "KVM",
        "Xen",
        "Parallels",
        "Virtual Machine"
    ];

    private static readonly HashSet<string> RemoteControlProcessNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "teamviewer",
        "teamviewer_service",
        "anydesk",
        "ultraviewer",
        "ultraviewer_desktop",
        "ultraviewer_service",
        "rustdesk",
        "parsec",
        "parsecd",
        "ammyy",
        "vncviewer",
        "tvnserver",
        "radmin",
        "screenconnect.clientservice",
        "remoting_host",
        "mstsc"
    };

    private static readonly HashSet<string> VmProcessNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "vboxservice",
        "vboxtray",
        "vmtoolsd",
        "vmwaretray",
        "vmwareuser",
        "vmacthlp",
        "qemu-ga",
        "xenservice",
        "prl_tools"
    };

    private static readonly HashSet<string> DisallowedProcessNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "obs64",
        "obs32",
        "obs",
        "bandicam",
        "camtasia",
        "sharex",
        "snagit32",
        "snagiteditor",
        "greenshot",
        "lightshot",
        "discord",
        "zalo",
        "telegram",
        "whatsapp",
        "zoom",
        "chatgpt",
        "copilot",
        "claude",
        "chrome",
        "msedge",
        "firefox",
        "brave",
        "opera",
        "teams",
        "ms-teams",
        "skype",
        "slack",
        "loom",
        "screenclippinghost",
        "vncserver"
    };

    private static readonly string[] VirtualAudioTokens =
    [
        "vb-audio",
        "vb-cable",
        "voicemeeter",
        "virtual audio",
        "obs virtual",
        "cable output",
        "cable input"
    ];

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    private delegate bool EnumWindowsCallback(IntPtr window, IntPtr parameter);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr parameter);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    private static HashSet<int> GetVisibleWindowProcessIds()
    {
        var result = new HashSet<int>();
        if (!OperatingSystem.IsWindows()) return result;
        // EnumWindows includes minimized windows; they must not be mistaken for background-only apps.
        if (!EnumWindows((window, _) =>
            {
                if (IsWindowVisible(window))
                {
                    GetWindowThreadProcessId(window, out var processId);
                    result.Add((int)processId);
                }
                return true;
            }, IntPtr.Zero))
        {
            throw new InvalidOperationException("Cannot inspect application windows.",
                new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()));
        }
        return result;
    }

    public AgentProbeResult Probe()
    {
        var vmIndicators = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        var remoteProcesses = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        var disallowedProcesses = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        var backgroundRemoteProcesses = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        var visibleWindowProcesses = GetVisibleWindowProcessIds();

        foreach (var process in Process.GetProcesses())
        {
            try
            {
                var name = process.ProcessName;
                if (string.IsNullOrWhiteSpace(name))
                {
                    continue;
                }

                if (VmProcessNames.Contains(name))
                {
                    vmIndicators.Add(name);
                }

                if (RemoteControlProcessNames.Contains(name))
                {
                    if (ProcessPresencePolicy.IsBackgroundRemoteTool(visibleWindowProcesses.Contains(process.Id)))
                        backgroundRemoteProcesses.Add(name);
                    else
                        remoteProcesses.Add(name);
                }

                if (DisallowedProcessNames.Contains(name))
                {
                    if (!ProcessPresencePolicy.IsBackgroundBrowser(name, visibleWindowProcesses.Contains(process.Id)))
                        disallowedProcesses.Add(name);
                }
            }
            catch
            {
                // Protected system processes may deny access under standard user privileges; skip safely.
            }
            finally
            {
                process.Dispose();
            }
        }

        if (OperatingSystem.IsWindows()) AddVirtualAudioIndicators(disallowedProcesses);

        if (IsRemoteDesktopSession())
        {
            remoteProcesses.Add("rdp-session");
        }

        foreach (var biosIndicator in DetectSmbiosVmIndicators())
        {
            vmIndicators.Add(biosIndicator);
        }

        return new AgentProbeResult(
            DeviceFingerprint: BuildDeviceFingerprint(),
            DisplayCount: DetectDisplayCount(),
            VmDetected: vmIndicators.Count > 0,
            VmIndicators: vmIndicators.ToArray(),
            RemoteControlDetected: remoteProcesses.Count > 0,
            RemoteControlProcesses: remoteProcesses.ToArray(),
            DisallowedProcesses: disallowedProcesses.ToArray(),
            ProbedAtUtc: DateTimeOffset.UtcNow
        ) { BackgroundRemoteProcesses = backgroundRemoteProcesses.ToArray() };
    }

    [SupportedOSPlatform("windows")]
    private static void AddVirtualAudioIndicators(ISet<string> indicators)
    {
        const string captureDevicesPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Capture";
        try
        {
            using var captureDevices = Registry.LocalMachine.OpenSubKey(captureDevicesPath, writable: false);
            if (captureDevices is null) return;

            foreach (var deviceKeyName in captureDevices.GetSubKeyNames())
            {
                using var endpoint = captureDevices.OpenSubKey(deviceKeyName, writable: false);
                if (endpoint is null || !ProcessPresencePolicy.IsActiveCapture(endpoint.GetValue("DeviceState"))) continue;
                using var properties = endpoint.OpenSubKey("Properties", writable: false);
                if (properties is null) continue;
                foreach (var valueName in properties.GetValueNames())
                {
                    if (properties.GetValue(valueName) is not string value) continue;
                    var token = VirtualAudioTokens.FirstOrDefault(candidate =>
                        value.Contains(candidate, StringComparison.OrdinalIgnoreCase));
                    if (token is not null) indicators.Add($"virtual-audio:{token}");
                }
            }
        }
        catch (UnauthorizedAccessException)
        {
            // Fail-closed is enforced by the Electron client when the Agent itself is unavailable.
        }
        catch (System.Security.SecurityException)
        {
            // Registry access can be restricted by lab policy; keep the remaining process signals.
        }
    }

    private static bool IsRemoteDesktopSession()
    {
        if (!OperatingSystem.IsWindows())
        {
            return false;
        }

        try
        {
            return GetSystemMetrics(SmRemoteSession) != 0;
        }
        catch
        {
            return false;
        }
    }

    private static IReadOnlyList<string> DetectSmbiosVmIndicators()
    {
        if (!OperatingSystem.IsWindows())
        {
            return Array.Empty<string>();
        }

        try
        {
            using var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
            using var biosKey = baseKey.OpenSubKey(@"HARDWARE\DESCRIPTION\System\BIOS", writable: false);
            if (biosKey is null)
            {
                return Array.Empty<string>();
            }

            var fields = new[]
            {
                biosKey.GetValue("SystemManufacturer")?.ToString(),
                biosKey.GetValue("SystemProductName")?.ToString()
            };

            var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var field in fields)
            {
                if (string.IsNullOrWhiteSpace(field))
                {
                    continue;
                }

                foreach (var token in SmbiosVmTokens)
                {
                    if (field.Contains(token, StringComparison.OrdinalIgnoreCase))
                    {
                        found.Add($"smbios:{token}");
                    }
                }
            }

            return found.ToArray();
        }
        catch
        {
            return Array.Empty<string>();
        }
    }

    private static int DetectDisplayCount()
    {
        if (!OperatingSystem.IsWindows())
        {
            return 1;
        }

        try
        {
            var count = GetSystemMetrics(SmCMonitors);
            return count > 0 ? count : 1;
        }
        catch
        {
            return 1;
        }
    }

    private static string ReadWindowsMachineGuid()
    {
        if (!OperatingSystem.IsWindows())
        {
            return string.Empty;
        }

        try
        {
            using var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
            using var subKey = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography", writable: false);
            var value = subKey?.GetValue("MachineGuid")?.ToString()?.Trim();
            return string.IsNullOrWhiteSpace(value) ? string.Empty : value;
        }
        catch
        {
            return string.Empty;
        }
    }

    private static string BuildDeviceFingerprint()
    {
        var machineGuid = ReadWindowsMachineGuid();
        var raw = string.Join("|",
            machineGuid,
            Environment.MachineName,
            Environment.UserDomainName,
            Environment.ProcessorCount.ToString(),
            RuntimeInformation.OSArchitecture.ToString(),
            OperatingSystem.IsWindows() ? "win" : "other");

        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(raw));
        var shortHex = Convert.ToHexString(hashBytes)[..32].ToLowerInvariant();
        return $"oes-win-{shortHex}";
    }
}
