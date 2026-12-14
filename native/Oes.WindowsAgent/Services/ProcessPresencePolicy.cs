namespace Oes.WindowsAgent.Services;

// Presence is evidence of an available tool, not proof of an active remote session.
public static class ProcessPresencePolicy
{
    public static bool IsBackgroundBrowser(string processName, bool hasVisibleWindow) =>
        string.Equals(processName, "chrome", StringComparison.OrdinalIgnoreCase) && !hasVisibleWindow;

    public static bool IsBackgroundRemoteTool(string processName, bool hasVisibleWindow) =>
        !hasVisibleWindow && (string.Equals(processName, "ultraviewer", StringComparison.OrdinalIgnoreCase)
            || string.Equals(processName, "ultraviewer_desktop", StringComparison.OrdinalIgnoreCase)
            || string.Equals(processName, "ultraviewer_service", StringComparison.OrdinalIgnoreCase));
}
