using System.ComponentModel;
using System.Runtime.InteropServices;

namespace Oes.WindowsAgent.Services;

public sealed class KeyboardLockdownService : IDisposable
{
    private const int WhKeyboardLl = 13;
    private const int WmKeyDown = 0x0100;
    private const int WmKeyUp = 0x0101;
    private const int WmSysKeyDown = 0x0104;
    private const int WmSysKeyUp = 0x0105;
    private const uint LlkhfAltDown = 0x20;
    private const int WmQuit = 0x0012;
    private const int VkTab = 0x09;
    private const int VkEscape = 0x1B;
    private const int VkF4 = 0x73;
    private const int VkLWin = 0x5B;
    private const int VkRWin = 0x5C;
    private const int VkControl = 0x11;
    private const int VkMenu = 0x12;
    private const int VkShift = 0x10;

    private readonly ManualResetEventSlim _started = new(false);
    private readonly LowLevelKeyboardProc _hookCallback;
    private Thread? _hookThread;
    private uint _hookThreadId;
    private nint _hookHandle;
    private Exception? _startupError;

    public KeyboardLockdownService()
    {
        _hookCallback = HandleKeyboardEvent;
    }

    public bool IsActive => _hookHandle != nint.Zero;

    public void Start()
    {
        if (!OperatingSystem.IsWindows() || _hookThread is not null) return;

        _hookThread = new Thread(RunMessageLoop)
        {
            IsBackground = true,
            Name = "OesKeyboardLockdown"
        };
        _hookThread.Start();
        if (!_started.Wait(TimeSpan.FromSeconds(5)))
        {
            throw new TimeoutException("Windows keyboard lockdown hook did not start in time.");
        }
        if (_startupError is not null)
        {
            throw new InvalidOperationException("Windows keyboard lockdown hook could not start.", _startupError);
        }
    }

    private void RunMessageLoop()
    {
        try
        {
            _hookThreadId = GetCurrentThreadId();
            _hookHandle = SetWindowsHookEx(WhKeyboardLl, _hookCallback, GetModuleHandle(null), 0);
            if (_hookHandle == nint.Zero)
            {
                _startupError = new Win32Exception(Marshal.GetLastWin32Error());
                _started.Set();
                return;
            }

            _started.Set();
            while (GetMessage(out var message, nint.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref message);
                DispatchMessage(ref message);
            }
        }
        catch (Exception ex)
        {
            _startupError = ex;
            _started.Set();
        }
        finally
        {
            if (_hookHandle != nint.Zero) UnhookWindowsHookEx(_hookHandle);
            _hookHandle = nint.Zero;
        }
    }

    private nint HandleKeyboardEvent(int code, nint wParam, nint lParam)
    {
        if (code >= 0 && (wParam == WmKeyDown || wParam == WmKeyUp || wParam == WmSysKeyDown || wParam == WmSysKeyUp))
        {
            var data = Marshal.PtrToStructure<KbdLlHookStruct>(lParam);
            if (ShouldBlock((int)data.VirtualKeyCode, (data.Flags & LlkhfAltDown) != 0)) return 1;
        }
        return CallNextHookEx(_hookHandle, code, wParam, lParam);
    }

    internal static bool ShouldBlock(int key, bool winDown, bool altDown, bool controlDown, bool shiftDown)
    {
        if (key is VkLWin or VkRWin || winDown) return true;
        if (altDown && key is VkTab or VkEscape or VkF4) return true;
        _ = shiftDown;
        return controlDown && key == VkEscape;
    }

    private static bool ShouldBlock(int key, bool eventAltDown) => ShouldBlock(
        key,
        IsKeyDown(VkLWin) || IsKeyDown(VkRWin),
        eventAltDown,
        IsKeyDown(VkControl),
        IsKeyDown(VkShift));

    private static bool IsKeyDown(int key) => (GetAsyncKeyState(key) & 0x8000) != 0;

    public void Dispose()
    {
        if (_hookThreadId != 0) PostThreadMessage(_hookThreadId, WmQuit, nint.Zero, nint.Zero);
        _hookThread?.Join(TimeSpan.FromSeconds(2));
        _started.Dispose();
    }

    private delegate nint LowLevelKeyboardProc(int code, nint wParam, nint lParam);

    [StructLayout(LayoutKind.Sequential)]
    private readonly struct KbdLlHookStruct
    {
        public readonly uint VirtualKeyCode;
        public readonly uint ScanCode;
        public readonly uint Flags;
        public readonly uint Time;
        public readonly nuint ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeMessage
    {
        public nint WindowHandle;
        public uint Message;
        public nuint WParam;
        public nint LParam;
        public uint Time;
        public int PointX;
        public int PointY;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern nint SetWindowsHookEx(int idHook, LowLevelKeyboardProc callback, nint module, uint threadId);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(nint hook);
    [DllImport("user32.dll")]
    private static extern nint CallNextHookEx(nint hook, int code, nint wParam, nint lParam);
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")]
    private static extern int GetMessage(out NativeMessage message, nint window, uint min, uint max);
    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref NativeMessage message);
    [DllImport("user32.dll")]
    private static extern nint DispatchMessage(ref NativeMessage message);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostThreadMessage(uint threadId, uint message, nint wParam, nint lParam);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern nint GetModuleHandle(string? moduleName);
}
