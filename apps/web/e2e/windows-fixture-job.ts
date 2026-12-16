import { dlopen, ptr } from "bun:ffi";

const SYNCHRONIZE = 0x0010_0000;
const QUERY_LIMITED_INFORMATION = 0x1000;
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
export function windowsProcessWatch(pid: number) {
  const { symbols: win, close } = dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    GetProcessTimes: { args: ["u64", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    GetLastError: { args: [], returns: "u32" },
    WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
    CloseHandle: { args: ["u64"], returns: "i32" },
  });
  const times = Buffer.alloc(32);
  const handle = win.OpenProcess(SYNCHRONIZE | QUERY_LIMITED_INFORMATION, 0, pid);
  const openError = handle === 0n ? win.GetLastError() : 0;
  const release = (): void => {
    if (handle !== 0n) win.CloseHandle(handle);
    close();
  };
  const opened = handle !== 0n;
  // ERROR_INVALID_PARAMETER is expected for a child already gone. Access denied isn't an exit.
  if (
    (!opened && openError !== 87) ||
    (opened && !win.GetProcessTimes(handle, ptr(times), ptr(times, 8), ptr(times, 16), ptr(times, 24)))
  ) {
    const error = opened ? win.GetLastError() : openError;
    release();
    throw new Error(`cannot watch pid ${pid} (Win32 ${error})`);
  }
  return {
    pid,
    createdAt: opened ? times.readBigUInt64LE() : undefined,
    exitedWithin: (ms: number): boolean => {
      if (!opened) return true;
      const result = win.WaitForSingleObject(handle, ms);
      if (result === WAIT_TIMEOUT) return false;
      if (result !== 0) throw new Error(`wait failed for pid ${pid} (Win32 ${win.GetLastError()})`);
      return true;
    },
    close: release,
  };
}

/** Windows does not reparent, so comparing process.ppid later cannot detect the parent's exit. */
export function windowsParentWatch(pid: number): { alive: () => boolean; close: () => void } {
  const watch = windowsProcessWatch(pid);
  return { alive: () => !watch.exitedWithin(0), close: watch.close };
}
