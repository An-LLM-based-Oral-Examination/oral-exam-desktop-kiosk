namespace Oes.WindowsAgent.Services;

// Presence is evidence of an available tool, not proof of an active remote session.
public static class ProcessPresencePolicy
{
    public static bool IsBackgroundBrowser(string processName, bool hasVisibleWindow) =>
        !hasVisibleWindow && (string.Equals(processName, "chrome", StringComparison.OrdinalIgnoreCase)
            || string.Equals(processName, "msedge", StringComparison.OrdinalIgnoreCase));

    // Called only for processes in the remote-tool list. RDP session detection runs separately.
    public static bool IsBackgroundRemoteTool(bool hasVisibleWindow) => !hasVisibleWindow;

    public static bool IsActiveCapture(object? state) => state is int flags && (flags & 0xF) == 1;
}
