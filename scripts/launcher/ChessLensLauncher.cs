using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;

namespace ChessLensLauncher
{
    internal static class JobObjectHelper
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        private static extern bool SetInformationJobObject(
            IntPtr hJob,
            int infoClass,
            IntPtr lpJobObjectInfo,
            uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll")]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll")]
        public static extern bool CloseHandle(IntPtr hObject);

        public static IntPtr CreateKillOnCloseJob()
        {
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return IntPtr.Zero;

            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)length);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
            return job;
        }

        public static void Attach(IntPtr job, Process process)
        {
            if (job != IntPtr.Zero && process != null && !process.HasExited)
            {
                AssignProcessToJobObject(job, process.Handle);
            }
        }
    }

    internal static class Program
    {
        private static readonly ManualResetEvent ShutdownEvent = new ManualResetEvent(false);

        private static string FindProjectRoot(string startDir)
        {
            DirectoryInfo dir = new DirectoryInfo(startDir);
            while (dir != null)
            {
                string ws = Path.Combine(dir.FullName, "pnpm-workspace.yaml");
                string api = Path.Combine(dir.FullName, "apps", "api");
                if (File.Exists(ws) && Directory.Exists(api))
                {
                    return dir.FullName;
                }
                dir = dir.Parent;
            }
            return null;
        }

        private static bool IsPortListening(int port)
        {
            string[] hosts = { "127.0.0.1", "::1" };
            foreach (string host in hosts)
            {
                try
                {
                    using (var client = new TcpClient())
                    {
                        IAsyncResult res = client.BeginConnect(host, port, null, null);
                        if (res.AsyncWaitHandle.WaitOne(250))
                        {
                            client.EndConnect(res);
                            return true;
                        }
                    }
                }
                catch
                {
                    // Port not listening on this address family
                }
            }
            return false;
        }

        private static Process StartHiddenChild(string fileName, string args, string workingDir, IntPtr job, string tag)
        {
            var psi = new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = args,
                WorkingDirectory = workingDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };

            var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
            proc.OutputDataReceived += (s, e) =>
            {
                if (!string.IsNullOrEmpty(e.Data)) Console.WriteLine("[" + tag + "] " + e.Data);
            };
            proc.ErrorDataReceived += (s, e) =>
            {
                if (!string.IsNullOrEmpty(e.Data)) Console.WriteLine("[" + tag + "] " + e.Data);
            };

            proc.Start();
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            JobObjectHelper.Attach(job, proc);
            return proc;
        }

        private static int Main()
        {
            Console.Title = "ChessLens Launcher";
            Console.WriteLine("========================================");
            Console.WriteLine("  ChessLens - Starting Services");
            Console.WriteLine("========================================");

            string root = FindProjectRoot(AppDomain.CurrentDomain.BaseDirectory);
            if (root == null)
            {
                Console.WriteLine("ERROR: Could not locate ChessLens project root (pnpm-workspace.yaml).");
                Console.WriteLine("Press any key to exit...");
                Console.ReadKey();
                return 1;
            }

            IntPtr job = JobObjectHelper.CreateKillOnCloseJob();
            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                ShutdownEvent.Set();
            };

            Process apiProc = null;
            Process webProc = null;

            try
            {
                string apiDir = Path.Combine(root, "apps", "api");
                string uvicornExe = Path.Combine(apiDir, ".venv", "Scripts", "uvicorn.exe");

                if (IsPortListening(8000))
                {
                    Console.WriteLine("[API] Already running on http://127.0.0.1:8000");
                }
                else if (File.Exists(uvicornExe))
                {
                    Console.WriteLine("[API] Starting FastAPI backend on http://127.0.0.1:8000 ...");
                    apiProc = StartHiddenChild(uvicornExe, "app.main:app --host 127.0.0.1 --port 8000", apiDir, job, "API");
                }
                else
                {
                    Console.WriteLine("[API] Starting FastAPI backend via uv on http://127.0.0.1:8000 ...");
                    apiProc = StartHiddenChild("cmd.exe", "/c uv run uvicorn app.main:app --host 127.0.0.1 --port 8000", apiDir, job, "API");
                }

                if (apiProc != null)
                {
                    apiProc.Exited += (s, e) => ShutdownEvent.Set();
                }

                if (IsPortListening(5173))
                {
                    Console.WriteLine("[WEB] Already running on http://localhost:5173");
                }
                else
                {
                    Console.WriteLine("[WEB] Starting Vite frontend on http://localhost:5173 ...");
                    webProc = StartHiddenChild("cmd.exe", "/c pnpm --filter @chesslens/web dev --port 5173", root, job, "WEB");
                }

                Console.WriteLine("[Launcher] Waiting for frontend server...");
                bool ready = false;
                for (int i = 0; i < 90; i++)
                {
                    if (IsPortListening(5173))
                    {
                        ready = true;
                        break;
                    }
                    Thread.Sleep(500);
                }

                if (ready)
                {
                    Console.WriteLine("[Launcher] Opening http://localhost:5173 in your browser...");
                    Process.Start(new ProcessStartInfo("http://localhost:5173") { UseShellExecute = true });
                }
                else
                {
                    Console.WriteLine("[Launcher] Timed out waiting for port 5173. Check [WEB] logs above.");
                }

                Console.WriteLine("");
                Console.WriteLine("ChessLens is running. Close this window or press Ctrl+C to stop.");
                ShutdownEvent.WaitOne();
            }
            finally
            {
                Console.WriteLine("\nShutting down ChessLens services...");
                JobObjectHelper.CloseHandle(job);
            }

            return 0;
        }
    }
}
