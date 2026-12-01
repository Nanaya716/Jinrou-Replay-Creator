using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program
{
    internal static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Data = Path.Combine(Root, ".desktop-data");
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool SetDllDirectory(string path);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr handle, int command);

    [STAThread]
    private static void Main(string[] args)
    {
        Directory.CreateDirectory(Data);
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e) {
            string name = new AssemblyName(e.Name).Name;
            if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
            return Assembly.LoadFrom(Path.Combine(Root, "desktop", "vendor", name + ".dll"));
        };
        SetDllDirectory(Path.Combine(Root, "desktop", "vendor"));
        string key;
        using (var hash = SHA256.Create()) key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(Root.ToUpperInvariant()))).Replace("-", "");
        bool created;
        using (var mutex = new Mutex(true, "Local\\JinrouReplayStudio-" + key, out created))
        {
            if (!created)
            {
                foreach (var process in Process.GetProcessesByName(Process.GetCurrentProcess().ProcessName))
                {
                    using (process) try {
                        if (process.Id == Process.GetCurrentProcess().Id || !String.Equals(process.MainModule.FileName, Application.ExecutablePath, StringComparison.OrdinalIgnoreCase)) continue;
                        ShowWindow(process.MainWindowHandle, 9);
                        SetForegroundWindow(process.MainWindowHandle);
                    } catch { }
                }
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { Run(Array.IndexOf(args, "--diagnose") >= 0); }
            catch (Exception error) { Report(error); Environment.ExitCode = 1; }
        }
    }

    private static void Run(bool diagnose)
    {
        using (var icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath))
        using (var window = new StudioWindow(diagnose))
        {
            if (icon != null) window.Icon = icon;
            Application.Run(window);
        }
    }
    internal static void Report(Exception error)
    {
        File.AppendAllText(Path.Combine(Data, "desktop.log"), DateTime.Now.ToString("s") + " " + error + Environment.NewLine);
        MessageBox.Show("编辑器无法继续运行。\n\n" + error.Message + "\n\n详情见 .desktop-data\\desktop.log。\n请确认软件文件夹完整后重新打开。", "人狼 Replay Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}

internal sealed class StudioWindow : Form
{
    private const string Origin = "http://127.0.0.1:17844/";
    private const int WmNcCalcSize = 0x0083, WmSystemCommand = 0x0112;
    private const int ScMinimize = 0xF020, ScMaximize = 0xF030, ScClose = 0xF060, ScRestore = 0xF120;
    private static readonly Color WorkspaceColor = Color.FromArgb(20, 22, 26);
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = WorkspaceColor };
    private readonly Label loading = new Label { Dock = DockStyle.Fill, Text = "正在打开工作台…", TextAlign = ContentAlignment.MiddleCenter, BackColor = WorkspaceColor, ForeColor = Color.FromArgb(214, 218, 228) };
    private readonly List<CoreWebView2DownloadOperation> downloads = new List<CoreWebView2DownloadOperation>();
    private readonly bool diagnose;
    private Process service;
    private bool closing, checkingClose, customCaption = true;
    private CoreWebView2Environment environment;
    private string exportDirectory;

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { internal int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, int message, IntPtr command, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);

    internal StudioWindow(bool diagnose)
    {
        this.diagnose = diagnose;
        Text = "人狼 Replay Studio";
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(1440, 900);
        MinimumSize = new Size(1000, 700);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        if (diagnose) { ShowInTaskbar = false; WindowState = FormWindowState.Minimized; }
        Font = new Font("Microsoft YaHei UI", 9);
        BackColor = WorkspaceColor;
        Controls.Add(view);
        Controls.Add(loading);
        Shown += async delegate { await Start(); };
        FormClosing += OnClosing;
        FormClosed += delegate { StopService(); };
    }

    protected override void WndProc(ref Message message)
    {
        if (!customCaption || message.Msg != WmNcCalcSize || message.LParam == IntPtr.Zero)
        {
            base.WndProc(ref message);
            return;
        }
        var proposed = (NativeRect)Marshal.PtrToStructure(message.LParam, typeof(NativeRect));
        base.WndProc(ref message);
        var client = (NativeRect)Marshal.PtrToStructure(message.LParam, typeof(NativeRect));
        // Keep the native sizing border and maximized work-area insets; remove the caption height.
        client.Top = Math.Min(client.Top, proposed.Top + Math.Max(0, client.Left - proposed.Left));
        Marshal.StructureToPtr(client, message.LParam, false);
        message.Result = IntPtr.Zero;
    }

    private void ReportWindowState()
    {
        if (closing || view.CoreWebView2 == null || view.CoreWebView2.Source != Origin) return;
        view.CoreWebView2.PostWebMessageAsJson("{\"type\":\"window-state\",\"maximized\":" +
            (WindowState == FormWindowState.Maximized ? "true" : "false") + "}");
    }

    private void WindowCommand(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (e.Source != Origin) return;
        int command;
        switch (e.WebMessageAsJson)
        {
            case "\"window:state\"": ReportWindowState(); return;
            case "\"window:minimize\"": command = ScMinimize; break;
            case "\"window:toggle-maximize\"": command = WindowState == FormWindowState.Maximized ? ScRestore : ScMaximize; break;
            case "\"window:close\"": command = ScClose; break;
            default: return;
        }
        PostMessage(Handle, WmSystemCommand, new IntPtr(command), IntPtr.Zero);
    }

    private async Task Start()
    {
        try
        {
            var ready = new TaskCompletionSource<bool>();
            string script = Path.Combine(Program.Root, "desktop", "server.mjs");
            string bundledNode = Path.Combine(Program.Root, "runtime", "node.exe");
            var start = new ProcessStartInfo(File.Exists(bundledNode) ? bundledNode : "node.exe", "\"" + script + "\"") {
                WorkingDirectory = Program.Root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            start.EnvironmentVariables["TEMP"] = Path.Combine(Program.Data, "Temp");
            start.EnvironmentVariables["TMP"] = start.EnvironmentVariables["TEMP"];
            Directory.CreateDirectory(start.EnvironmentVariables["TEMP"]);
            service = new Process { StartInfo = start, EnableRaisingEvents = true };
            string failure = "本地服务意外退出。";
            service.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data == "REPLAY_DESKTOP_READY " + Origin) ready.TrySetResult(true); };
            service.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (!String.IsNullOrEmpty(e.Data)) failure = e.Data; };
            service.Exited += delegate {
                ready.TrySetException(new InvalidOperationException(failure));
                if (closing || !IsHandleCreated) return;
                try {
                    BeginInvoke((Action)delegate {
                        if (!closing && view.CoreWebView2 != null) MessageBox.Show(this, "本地服务已结束。请保存当前工程文件，关闭编辑器后重新打开。", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    });
                } catch (InvalidOperationException) { /* The window closed before the notification was queued. */ }
            };
            service.Start();
            service.BeginOutputReadLine();
            service.BeginErrorReadLine();
            if (await Task.WhenAny(ready.Task, Task.Delay(10000)) != ready.Task) throw new TimeoutException("本地服务启动超时。请确认 runtime\\node.exe 文件完整且未被安全软件拦截。");
            await ready.Task;

            string diagnoseRoot = Path.Combine(Program.Data, "diagnose");
            string data = diagnose ? Path.Combine(diagnoseRoot, "data") : Program.Data;
            string profile = Path.Combine(data, "WebView2");
            Directory.CreateDirectory(profile);
            exportDirectory = Path.Combine(Program.Root, "导出");
            Directory.CreateDirectory(exportDirectory);
            // Chromium inherits these before starting, keeping caches and crash files beside the project.
            Environment.SetEnvironmentVariable("TEMP", start.EnvironmentVariables["TEMP"]);
            Environment.SetEnvironmentVariable("TMP", start.EnvironmentVariables["TMP"]);
            Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", profile);
            environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(environment);
            view.CoreWebView2.Settings.IsStatusBarEnabled = false;
            view.CoreWebView2.Settings.IsGeneralAutofillEnabled = false;
            view.CoreWebView2.Settings.IsPasswordAutosaveEnabled = false;
            view.CoreWebView2.Profile.DefaultDownloadFolderPath = exportDirectory;
            try { view.CoreWebView2.Settings.IsNonClientRegionSupportEnabled = true; }
            catch (NotImplementedException) {
                customCaption = false;
                const uint preservePlacementAndRefreshFrame = 0x0037;
                SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, preservePlacementAndRefreshFrame);
            }
            if (customCaption) {
                view.CoreWebView2.WebMessageReceived += WindowCommand;
                Resize += delegate { ReportWindowState(); };
            }
            await view.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (location.href === '" + Origin + "' && window === top) {" +
                "Object.defineProperty(window, 'replayDesktop', {value:true});" +
                (customCaption ? "Object.defineProperty(window, 'replayWindowChrome', {value:true});" : "") + "}");
            view.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) { if (!IsLocal(e.Uri)) e.Cancel = true; };
            view.CoreWebView2.NewWindowRequested += OpenHelp;
            view.CoreWebView2.DownloadStarting += SaveDownload;
            view.CoreWebView2.NavigationCompleted += async delegate(object sender, CoreWebView2NavigationCompletedEventArgs e) {
                loading.Hide();
                if (!e.IsSuccess) MessageBox.Show(this, "工作台加载失败：" + e.WebErrorStatus, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                if (diagnose && e.IsSuccess)
                {
                    await Task.Delay(1200);
                    string result = await view.CoreWebView2.ExecuteScriptAsync("({origin:location.origin,desktop:window.replayDesktop===true,savePicker:typeof showSaveFilePicker,openPicker:typeof showOpenFilePicker,title:document.title,canvas:!!document.querySelector('canvas'),secure:isSecureContext,windowChrome:document.documentElement.hasAttribute('data-window-chrome'),windowControls:getComputedStyle(document.getElementById('window-controls')).display!=='none'})");
                    Directory.CreateDirectory(diagnoseRoot);
                    File.WriteAllText(Path.Combine(diagnoseRoot, "diagnostics.json"), result, Encoding.UTF8);
                    closing = true;
                    Close();
                }
            };
            view.CoreWebView2.Navigate(Origin);
        }
        catch (Exception error)
        {
            Environment.ExitCode = 1;
            closing = true;
            StopService();
            Program.Report(error);
            Close();
        }
    }

    private static bool IsLocal(string address)
    {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri) && uri.Scheme == "http" && uri.Host == "127.0.0.1" && uri.Port == 17844;
    }

    private void OpenHelp(object sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        if (!IsLocal(e.Uri)) return;
        var help = new Form { Text = "操作手册 · 人狼 Replay", Icon = Icon, StartPosition = FormStartPosition.CenterParent, Size = new Size(1000, 850), MinimumSize = new Size(600, 500) };
        var browser = new WebView2 { Dock = DockStyle.Fill };
        help.Controls.Add(browser);
        string address = e.Uri;
        help.Shown += async delegate {
            try {
                await browser.EnsureCoreWebView2Async(environment);
                browser.CoreWebView2.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs navigation) { if (!IsLocal(navigation.Uri)) navigation.Cancel = true; };
                browser.CoreWebView2.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs popup) { popup.Handled = true; if (IsLocal(popup.Uri)) browser.CoreWebView2.Navigate(popup.Uri); };
                browser.CoreWebView2.Navigate(address);
            } catch (Exception error) { MessageBox.Show(help, error.Message, help.Text); help.Close(); }
        };
        help.FormClosed += delegate { browser.Dispose(); };
        help.Show(this);
    }

    private void SaveDownload(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
        e.Handled = true;
        var deferral = e.GetDeferral();
        BeginInvoke((Action)delegate {
            try {
                using (var picker = new SaveFileDialog { Title = "保存文件", InitialDirectory = exportDirectory, FileName = Path.GetFileName(e.ResultFilePath), Filter = "所有文件 (*.*)|*.*", AddExtension = false, OverwritePrompt = true, RestoreDirectory = true })
                {
                    if (picker.ShowDialog(this) != DialogResult.OK) { e.Cancel = true; return; }
                    e.ResultFilePath = picker.FileName;
                    var operation = e.DownloadOperation;
                    downloads.Add(operation);
                    operation.StateChanged += delegate {
                        if (operation.State == CoreWebView2DownloadState.InProgress) return;
                        downloads.Remove(operation);
                        if (operation.State == CoreWebView2DownloadState.Interrupted && !closing) MessageBox.Show(this, "文件未保存完成：" + operation.InterruptReason + "。请重试导出。", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    };
                }
            } finally { deferral.Complete(); }
        });
    }

    private async void OnClosing(object sender, FormClosingEventArgs e)
    {
        if (closing || view.CoreWebView2 == null) return;
        e.Cancel = true;
        if (checkingClose) return;
        checkingClose = true;
        try
        {
            await Task.Delay(400);
            string blocked = await view.CoreWebView2.ExecuteScriptAsync("(() => { const e = new Event('beforeunload', {cancelable:true}); window.dispatchEvent(e); return e.defaultPrevented; })()");
            if ((blocked == "true" || downloads.Count > 0) && MessageBox.Show(this, "草稿或导出尚未完成。\n关闭可能丢失未完成的更改或文件。仍然关闭？", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            closing = true;
            Close();
        }
        catch (Exception) {
            if (MessageBox.Show(this, "无法确认草稿保存状态。请先保存工程文件。仍然关闭？", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes) { closing = true; Close(); }
        }
        finally { checkingClose = false; }
    }

    private void StopService()
    {
        if (service == null) return;
        closing = true;
        view.Dispose();
        try {
            service.StandardInput.Close();
            if (!service.WaitForExit(2000)) service.Kill();
        } catch (InvalidOperationException) { }
        service.Dispose();
        service = null;
    }
}

