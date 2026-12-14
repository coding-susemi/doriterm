import { dlopen, ptr } from "bun:ffi";

const SYNCHRONIZE = 0x0010_0000;
const WAIT_TIMEOUT = 258;
const EXTENDED_LIMIT_INFORMATION = 9;
const KILL_ON_JOB_CLOSE = 0x2000;

/**
 * Call inside a dedicated Bun fixture root, before spawning anything. Neither the runner that launched it nor any
 * pre-existing core is assigned. The sole, non-inheritable job handle stays open until this process exits (even on
 * TerminateProcess); Windows then tears down descendants even if their intermediate parents have already exited.
 */
export function ownWindowsFixtureTree(): void {
  const { symbols: win } = dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "u64" },
    SetInformationJobObject: { args: ["u64", "i32", "ptr", "u32"], returns: "i32" },
    AssignProcessToJobObject: { args: ["u64", "u64"], returns: "i32" },
    GetCurrentProcess: { args: [], returns: "u64" },
    CloseHandle: { args: ["u64"], returns: "i32" },
    GetLastError: { args: [], returns: "u32" },
  });
  const failed = (call: string): Error => new Error(`${call} failed (Win32 ${win.GetLastError()})`);
  const job = win.CreateJobObjectW(null, null);
  if (job === 0n) throw failed("CreateJobObjectW");
  // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: 144 bytes on Win64, BasicLimitInformation.LimitFlags at offset 16.
  const limits = Buffer.alloc(144);
  limits.writeUInt32LE(KILL_ON_JOB_CLOSE, 16);
  try {
    if (!win.SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, ptr(limits), limits.length))
      throw failed("SetInformationJobObject");
    if (!win.AssignProcessToJobObject(job, win.GetCurrentProcess())) throw failed("AssignProcessToJobObject");
  } catch (error) {
    win.CloseHandle(job);
    throw error;
  }
}

/** Open a process once so later waits observe its identity rather than asking about a reusable PID. */
export function windowsProcessWatch(pid: number): { exitedWithin: (ms: number) => boolean; close: () => void } {
  const { symbols: win, close } = dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
    CloseHandle: { args: ["u64"], returns: "i32" },
  });
  const handle = win.OpenProcess(SYNCHRONIZE, 0, pid);
  return {
    exitedWithin: (ms) => handle === 0n || win.WaitForSingleObject(handle, ms) !== WAIT_TIMEOUT,
    close: () => {
      if (handle !== 0n) win.CloseHandle(handle);
      close();
    },
  };
}

/** Windows does not reparent, so comparing process.ppid later cannot detect the parent's exit. */
export function windowsParentWatch(pid: number): { alive: () => boolean; close: () => void } {
  const watch = windowsProcessWatch(pid);
  return { alive: () => !watch.exitedWithin(0), close: watch.close };
}
