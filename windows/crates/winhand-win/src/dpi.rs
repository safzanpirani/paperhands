//! Per-Monitor-V2 DPI awareness, session ID lookup, fast COM-free multi-monitor inventory
//! (`EnumDisplayMonitors` + `GetDpiForMonitor`), and top-level window enumeration with
//! `DWMWA_EXTENDED_FRAME_BOUNDS` and `IsHungAppWindow`.

use winhand_proto::geometry::{DisplayInfo, VirtualDesktop};
use winhand_proto::protocol::WindowInfo;

/// Enable `DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2` at process startup.
pub fn init_dpi_awareness() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::UI::HiDpi::{
            AreDpiAwarenessContextsEqual, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            GetThreadDpiAwarenessContext, SetProcessDpiAwarenessContext,
        };
        if unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_ok()
        } {
            return true;
        }
        // Already set via manifest or earlier call: verify PMv2 is actually active.
        let cur = unsafe { GetThreadDpiAwarenessContext() };
        unsafe {
            AreDpiAwarenessContextsEqual(cur, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).as_bool()
        }
    }
    #[cfg(not(windows))]
    {
        false
    }
}
/// Return the current Windows Terminal Services session ID (`0` = non-interactive service/SSH).
#[must_use]
pub fn current_session_id() -> u32 {
    #[cfg(windows)]
    {
        use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
        let mut session_id = 0u32;
        // SAFETY: Output pointer is valid stack memory.
        let ok = unsafe { ProcessIdToSessionId(std::process::id(), &mut session_id).is_ok() };
        if ok { session_id } else { 0 }
    }
    #[cfg(not(windows))]
    {
        0
    }
}

/// Query the physical Windows virtual desktop bounding rect (`SM_*VIRTUALSCREEN`).
pub fn virtual_desktop() -> Result<VirtualDesktop, String> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
            SM_YVIRTUALSCREEN,
        };
        // SAFETY: `GetSystemMetrics` is a pure read-only Win32 query.
        let (left, top, width, height) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            )
        };
        Ok(VirtualDesktop::new(left, top, width, height))
    }
    #[cfg(not(windows))]
    {
        Err("virtual_desktop is only supported on Windows".into())
    }
}

/// Enumerate all active physical displays with DPI, scale, work area, and orientation.
pub fn enumerate_displays() -> Result<(VirtualDesktop, Vec<DisplayInfo>), String> {
    #[cfg(windows)]
    {
        use winhand_proto::geometry::Rect;
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use windows::Win32::Foundation::{LPARAM, RECT};
        use windows::Win32::Graphics::Gdi::{
            DEVMODEW, ENUM_CURRENT_SETTINGS, EnumDisplayMonitors, EnumDisplaySettingsW,
            GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
        };
        use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
        use windows::core::{BOOL, PCWSTR};

        const MONITORINFOF_PRIMARY: u32 = 1;

        unsafe extern "system" fn callback(
            hmon: HMONITOR,
            _hdc: HDC,
            _rect: *mut RECT,
            data: LPARAM,
        ) -> BOOL {
            let out = unsafe { &mut *(data.0 as *mut Vec<DisplayInfo>) };
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if unsafe { GetMonitorInfoW(hmon, (&mut info.monitorInfo) as *mut _).as_bool() } {
                let nul = info
                    .szDevice
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(info.szDevice.len());
                let device_name = OsString::from_wide(&info.szDevice[..nul])
                    .to_string_lossy()
                    .into_owned();

                let mut dpi_x = 96u32;
                let mut dpi_y = 96u32;
                let _ =
                    unsafe { GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };

                let mut dm = DEVMODEW {
                    dmSize: std::mem::size_of::<DEVMODEW>() as u16,
                    ..Default::default()
                };
                let mut orientation_deg = 0u16;
                if unsafe {
                    EnumDisplaySettingsW(
                        PCWSTR(info.szDevice.as_ptr()),
                        ENUM_CURRENT_SETTINGS,
                        &mut dm,
                    )
                    .as_bool()
                } {
                    let orient = unsafe { dm.Anonymous1.Anonymous2.dmDisplayOrientation.0 };
                    orientation_deg = match orient {
                        1 => 90,
                        2 => 180,
                        3 => 270,
                        _ => 0,
                    };
                }

                let rc = info.monitorInfo.rcMonitor;
                let work = info.monitorInfo.rcWork;
                let index = out.len() as u32;
                out.push(DisplayInfo {
                    index,
                    device_name,
                    is_primary: (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0,
                    bounds: Rect::from_ltrb(rc.left, rc.top, rc.right, rc.bottom),
                    work_area: Rect::from_ltrb(work.left, work.top, work.right, work.bottom),
                    dpi_x,
                    dpi_y,
                    scale: dpi_x as f32 / 96.0,
                    orientation_deg,
                });
            }
            BOOL(1)
        }

        let vd = virtual_desktop()?;
        let mut displays: Vec<DisplayInfo> = Vec::new();
        // SAFETY: `displays` outlives the synchronous `EnumDisplayMonitors` call.
        let ok = unsafe {
            EnumDisplayMonitors(
                None,
                None,
                Some(callback),
                LPARAM((&mut displays as *mut Vec<DisplayInfo>) as isize),
            )
            .as_bool()
        };
        if !ok {
            return Err("EnumDisplayMonitors failed".into());
        }
        Ok((vd, displays))
    }

    #[cfg(not(windows))]
    {
        Err("enumerate_displays is only supported on Windows".into())
    }
}

/// Image file name (e.g. `ThrottleStop.exe`) of `pid`, or empty when it cannot be read.
#[cfg(windows)]
fn process_basename(pid: u32) -> String {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows::core::PWSTR;

    let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else {
        return String::new();
    };
    let mut buf = vec![0u16; 512];
    let mut size = buf.len() as u32;
    let ok = unsafe {
        QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok()
    };
    let _ = unsafe { CloseHandle(handle) };
    if !ok || size == 0 {
        return String::new();
    }
    let full = OsString::from_wide(&buf[..size as usize])
        .to_string_lossy()
        .into_owned();
    full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string()
}

/// Owning process id and image name of `hwnd`, or `None` when it is not a live window.
#[must_use]
pub fn window_process(hwnd: u64) -> Option<(u32, String)> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindow};
        let win = HWND(hwnd as usize as *mut _);
        if !unsafe { IsWindow(Some(win)) }.as_bool() {
            return None;
        }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(win, Some(&mut pid)) };
        (pid != 0).then(|| (pid, process_basename(pid)))
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
        None
    }
}

/// Visible bounds of `hwnd` (`DWMWA_EXTENDED_FRAME_BOUNDS`, physical pixels): the origin of
/// its captures and of window-local point targets.
#[must_use]
pub fn window_visible_rect(hwnd: u64) -> Option<winhand_proto::geometry::Rect> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
        let mut rc = RECT::default();
        unsafe {
            DwmGetWindowAttribute(
                HWND(hwnd as usize as *mut _),
                DWMWA_EXTENDED_FRAME_BOUNDS,
                (&mut rc as *mut RECT).cast(),
                std::mem::size_of::<RECT>() as u32,
            )
        }
        .ok()?;
        Some(winhand_proto::geometry::Rect::from_ltrb(
            rc.left, rc.top, rc.right, rc.bottom,
        ))
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
        None
    }
}

/// Restore `hwnd` (from minimized or maximized) and move it so its visible frame covers
/// `target` (virtual-desktop physical pixels). Returns the visible frame afterwards.
pub fn place_window(
    hwnd: u64,
    target: winhand_proto::geometry::Rect,
) -> Result<winhand_proto::geometry::Rect, winhand_proto::protocol::RpcError> {
    use winhand_proto::protocol::{ErrorCode, RpcError};
    if target.width <= 0 || target.height <= 0 {
        return Err(RpcError::new(
            ErrorCode::InvalidRequest,
            "place needs a positive width and height",
        ));
    }
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HWND, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowRect, IsIconic, IsZoomed, SW_RESTORE, SWP_NOACTIVATE, SWP_NOZORDER,
            SetWindowPos, ShowWindow,
        };
        let win = HWND(hwnd as usize as *mut _);
        if unsafe { IsIconic(win) }.as_bool() || unsafe { IsZoomed(win) }.as_bool() {
            let _ = unsafe { ShowWindow(win, SW_RESTORE) };
        }
        let unreadable = || {
            RpcError::new(
                ErrorCode::NotFound,
                format!("could not read the bounds of window 0x{hwnd:x}"),
            )
        };
        // SetWindowPos takes the window rect, which includes invisible resize borders; a move
        // onto a monitor with another DPI can rescale the window, so correct once more.
        for _ in 0..2 {
            let mut raw = RECT::default();
            unsafe { GetWindowRect(win, &mut raw) }.map_err(|_| unreadable())?;
            let vis = window_visible_rect(hwnd).ok_or_else(unreadable)?;
            if vis == target {
                break;
            }
            let (left, top) = (vis.x - raw.left, vis.y - raw.top);
            let (right, bottom) = (
                raw.right - (vis.x + vis.width),
                raw.bottom - (vis.y + vis.height),
            );
            unsafe {
                SetWindowPos(
                    win,
                    None,
                    target.x - left,
                    target.y - top,
                    target.width + left + right,
                    target.height + top + bottom,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                )
            }
            .map_err(|e| RpcError::new(ErrorCode::Internal, format!("SetWindowPos failed: {e}")))?;
        }
        window_visible_rect(hwnd).ok_or_else(unreadable)
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
        Err(RpcError::new(
            ErrorCode::Unsupported,
            "placing a window requires Windows",
        ))
    }
}

/// Whether a window without a title is one that an app waits for: a dialog or an open menu. Shadows, tooltips and helper
/// windows are not.
#[cfg(windows)]
fn is_untitled_dialog(hwnd: windows::Win32::Foundation::HWND) -> bool {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
    use windows::Win32::UI::WindowsAndMessaging::{
        GW_OWNER, GWL_EXSTYLE, GetClassNameW, GetWindow, GetWindowLongW, GetWindowRect, WS_EX_NOACTIVATE, WS_EX_TRANSPARENT,
    };
    let mut class = [0u16; 64];
    let len = unsafe { GetClassNameW(hwnd, &mut class) } as usize;
    let class = String::from_utf16_lossy(&class[..len]);
    let gtk = class.starts_with("gdkWindow");
    let owned = unsafe { GetWindow(hwnd, GW_OWNER) }.is_ok_and(|owner: HWND| !owner.is_invalid());
    let style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
    let mut r = RECT::default();
    let _ = unsafe { GetWindowRect(hwnd, &mut r) };
    let mut cloaked = 0u32;
    let _ = unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&raw mut cloaked).cast(), 4) };
    (gtk || class == "#32770" || owned && style & (WS_EX_NOACTIVATE.0 | WS_EX_TRANSPARENT.0) == 0)
        && class != "tooltips_class32"
        && cloaked == 0
        && r.right - r.left >= 60
        && r.bottom - r.top >= 40
}

/// The window in front that belongs to an app, not to the desktop or the task bar.
#[must_use]
pub fn front_app_window() -> Option<u64> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, IsIconic};
        let front = unsafe { GetForegroundWindow() };
        let mut class = [0u16; 64];
        let len = unsafe { GetClassNameW(front, &mut class) } as usize;
        let class = String::from_utf16_lossy(&class[..len]);
        let desktop = ["", "Progman", "WorkerW", "Shell_TrayWnd"].contains(&class.as_str());
        (!desktop && !unsafe { IsIconic(front) }.as_bool()).then_some(front.0 as usize as u64)
    }
    #[cfg(not(windows))]
    None
}

/// The visible windows of some programs, for [`FrontGuard`].
#[cfg(windows)]
fn windows_of(apps: &[App]) -> Vec<u64> {
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible};
    use windows::core::BOOL;
    unsafe extern "system" fn each(hwnd: HWND, state: LPARAM) -> BOOL {
        let (apps, found) = unsafe { &mut *(state.0 as *mut (&[App], Vec<u64>)) };
        let mut owner = 0;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut owner)) };
        if apps.iter().any(|app| app.pid == owner) && unsafe { IsWindowVisible(hwnd) }.as_bool() {
            found.push(hwnd.0 as usize as u64);
        }
        BOOL(1)
    }
    let mut state = (apps, Vec::new());
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&raw mut state as isize)) };
    state.1
}

/// The program a window belongs to; 0 when the window is gone.
#[cfg(windows)]
fn pid_of(hwnd: u64) -> u32 {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::GetWindowThreadProcessId};
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(HWND(hwnd as usize as *mut _), Some(&mut pid)) };
    pid
}

/// Whether a window can be brought to the front, minimized ones included.
#[cfg(windows)]
fn is_shown(hwnd: u64) -> bool {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::IsWindowVisible};
    unsafe { IsWindowVisible(HWND(hwnd as usize as *mut _)) }.as_bool()
}

/// Whether two windows belong to one program.
#[must_use]
pub fn same_program(a: u64, b: u64) -> bool {
    #[cfg(windows)]
    {
        pid_of(a) == pid_of(b)
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

/// Whether a window is `owner`, or a dialog or menu of it.
#[must_use]
pub fn belongs_to(hwnd: u64, owner: u64) -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{GW_OWNER, GetWindow}};
        let above = |h: &u64| unsafe { GetWindow(HWND(*h as usize as *mut _), GW_OWNER) }.ok().map(|o| o.0 as usize as u64);
        std::iter::successors(Some(hwnd), above).take(16).any(|h| h == owner)
    }
    #[cfg(not(windows))]
    {
        hwnd == owner
    }
}

/// Counts up whenever a guard starts or a window is brought forward on purpose, which ends an older guard's watch.
static WATCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Puts the windows that open during a launch behind the window in front at once. The full reading of all windows takes
/// longer than a frame when many are open.
///
/// Only the plain case is handled here: the person changed nothing, and the window belongs to another program than theirs.
/// All others wait for the full reading.
pub struct LaunchWatch {
    #[cfg(windows)]
    done: std::sync::Arc<std::sync::atomic::AtomicBool>,
    #[cfg(windows)]
    thread: Option<std::thread::JoinHandle<()>>,
}

impl LaunchWatch {
    #[must_use]
    pub fn new(front: Option<u64>) -> Self {
        #[cfg(windows)]
        {
            use std::sync::atomic::Ordering;
            let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(front.is_none()));
            let (stop, switches) = (done.clone(), crate::input::person_switches());
            let thread = front.map(|front| {
                let mut seen: std::collections::HashSet<u64> = app_windows().into_iter().collect();
                std::thread::spawn(move || {
                    while !stop.load(Ordering::SeqCst) && crate::input::person_switches() == switches && !switch_key_down() {
                        for hwnd in app_windows() {
                            if seen.insert(hwnd) && front_app_window() == Some(front) && !belongs_to(hwnd, front) && !same_program(hwnd, front) {
                                // Moving the new window waits for its program, which is busy starting.
                                lift(front);
                                put_behind(hwnd, front);
                            }
                        }
                        std::thread::sleep(std::time::Duration::from_millis(2));
                    }
                })
            });
            Self { done, thread }
        }
        #[cfg(not(windows))]
        {
            let _ = front;
            Self {}
        }
    }
}

impl Drop for LaunchWatch {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            self.done.store(true, std::sync::atomic::Ordering::SeqCst);
            // Not in the middle of a move: the next step may bring that window forward on purpose.
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }
}

/// The visible windows with a title bar, without what floats above all others.
#[cfg(windows)]
fn app_windows() -> Vec<u64> {
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GWL_EXSTYLE, GWL_STYLE, GetWindowLongW, IsWindowVisible, WS_CAPTION, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    };
    use windows::core::BOOL;
    unsafe extern "system" fn each(hwnd: HWND, state: LPARAM) -> BOOL {
        let found = unsafe { &mut *(state.0 as *mut Vec<u64>) };
        let style = |which| unsafe { GetWindowLongW(hwnd, which) } as u32;
        if unsafe { IsWindowVisible(hwnd) }.as_bool()
            && style(GWL_STYLE) & WS_CAPTION.0 == WS_CAPTION.0
            && style(GWL_EXSTYLE) & (WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0) == 0
        {
            found.push(hwnd.0 as usize as u64);
        }
        BOOL(1)
    }
    let mut found = Vec::new();
    let _ = unsafe { EnumWindows(Some(each), LPARAM(&raw mut found as isize)) };
    found
}

/// A program that was worked with, and when.
#[cfg(windows)]
#[derive(Clone, Copy)]
struct App {
    pid: u32,
    at: std::time::Instant,
}

/// What the last guard keeps in front.
#[cfg(windows)]
struct Kept {
    front: u64,
    apps: Vec<App>,
    since: std::time::Instant,
    /// `person_switches` at that time.
    switches: u64,
}

/// Held while a guard moves windows, so that a window brought forward on purpose afterwards stays there.
#[cfg(windows)]
static KEPT: std::sync::Mutex<Option<Kept>> = std::sync::Mutex::new(None);

#[cfg(windows)]
fn kept() -> std::sync::MutexGuard<'static, Option<Kept>> {
    KEPT.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// End the watch of a [`FrontGuard`], since the window in front is about to change on purpose.
pub fn end_front_watch() {
    #[cfg(windows)]
    let mut kept = kept();
    WATCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    #[cfg(windows)]
    {
        *kept = None;
    }
}

/// Keeps the person's window in front while a covered app is worked with. A menu opens above all windows, a dialog takes
/// the front, and when it closes Windows gives the front to any other window.
///
/// Only what the covered app does is put right, or one that was worked with shortly before. When the person's own program
/// opens or closes a dialog, or another program such as a game comes up, that window is the one to keep from then on.
pub struct FrontGuard {
    #[cfg(windows)]
    front: Option<u64>,
    #[cfg(windows)]
    apps: Vec<App>,
    /// The windows of these apps at the last look.
    #[cfg(windows)]
    open: Vec<u64>,
    /// When one of them last had the front or closed a window.
    #[cfg(windows)]
    stirred: Option<std::time::Instant>,
    #[cfg(windows)]
    switches: u64,
    #[cfg(windows)]
    watch: u64,
}

#[cfg(windows)]
const WATCH_FOR: std::time::Duration = std::time::Duration::from_secs(2);

/// Whether a mouse button, Alt or the Windows key is down.
#[cfg(windows)]
fn switch_key_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{VK_LBUTTON, VK_LWIN, VK_MBUTTON, VK_MENU, VK_RBUTTON, VK_RWIN};
    [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON, VK_MENU, VK_LWIN, VK_RWIN].into_iter().any(is_down)
}

#[cfg(windows)]
fn is_down(key: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) -> bool {
    unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(i32::from(key.0)) < 0 }
}

impl FrontGuard {
    #[must_use]
    pub fn new(hwnd: u64) -> Self {
        Self::keeping(front_app_window(), hwnd)
    }

    /// A guard for a program that was just started while `front` was in front. `switches` is
    /// [`crate::input::person_switches`] from before the start.
    #[must_use]
    pub fn after_launch(hwnd: u64, front: u64, switches: u64) -> Option<Self> {
        // The person went to another window, perhaps to the new one.
        let left = crate::input::person_switches() != switches && front_app_window() != Some(front);
        // In a program of the person's own nothing tells a late window of the launch from one of theirs.
        (!left && !same_program(hwnd, front)).then(|| Self::keeping(Some(front), hwnd))
    }

    fn keeping(current: Option<u64>, hwnd: u64) -> Self {
        #[cfg(windows)]
        {
            let pid = pid_of(hwnd);
            let mut kept = kept();
            let watch = WATCH.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            let switches = crate::input::person_switches();
            let now = std::time::Instant::now();
            let last = kept.take().filter(|last| last.switches == switches && !switch_key_down());
            // Steps may go to and fro between apps, and one opens its dialog while the next is worked with.
            let mut apps = last.as_ref().map(|last| last.apps.clone()).unwrap_or_default();
            apps.retain(|app| app.pid != pid && now - app.at < WATCH_FOR);
            apps.push(App { pid, at: now });
            // An app may have taken the front since the last step, which its watch has not put right yet.
            let front = match last {
                Some(last)
                    if now - last.since < WATCH_FOR
                        && is_shown(last.front)
                        && current.is_none_or(|current| is_of(&apps, current) && !belongs_to(current, last.front)) =>
                {
                    Some(last.front)
                }
                _ => current,
            }
            .filter(|front| *front != hwnd);
            *kept = front.map(|front| Kept { front, apps: apps.clone(), since: now, switches });
            let open = windows_of(&apps);
            Self { front, apps, open, stirred: None, switches, watch }
        }
        #[cfg(not(windows))]
        {
            let _ = (current, hwnd);
            Self {}
        }
    }

    /// Wait as long as an app usually takes to open something, then go on watching.
    pub fn settle(self) {
        #[cfg(windows)]
        let guard = {
            use std::time::{Duration, Instant};
            let mut guard = self;
            // An app that never comes to rest must not hold up the answer.
            let end = Instant::now() + Duration::from_millis(1_500);
            let mut until = Instant::now() + Duration::from_millis(150);
            while guard.front.is_some() && Instant::now() < until.min(end) {
                if guard.tidy() {
                    until = Instant::now() + Duration::from_millis(250);
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            guard
        };
        #[cfg(not(windows))]
        let guard = self;
        guard.watch();
    }

    /// Put what the app opens in the next seconds behind the window in front, unless the person does something.
    pub fn watch(self) {
        #[cfg(windows)]
        if self.front.is_some() {
            let mut guard = self;
            // The step may have taken long, and what it set off comes after it.
            {
                let mut kept = kept();
                if WATCH.load(std::sync::atomic::Ordering::SeqCst) == guard.watch
                    && let Some(kept) = kept.as_mut()
                {
                    kept.since = std::time::Instant::now();
                    if let Some(app) = kept.apps.last_mut() {
                        app.at = kept.since;
                    }
                }
            }
            std::thread::spawn(move || {
                let until = std::time::Instant::now() + WATCH_FOR;
                while guard.front.is_some() && std::time::Instant::now() < until {
                    guard.tidy();
                    std::thread::sleep(std::time::Duration::from_millis(8));
                }
            });
        }
    }

    /// Whether something had to be put behind the window in front.
    #[cfg(windows)]
    fn tidy(&mut self) -> bool {
        use windows::Win32::UI::Input::KeyboardAndMouse::VK_CONTROL;
        let mut kept = kept();
        let Some(front) = self.front else { return false };
        if WATCH.load(std::sync::atomic::Ordering::SeqCst) != self.watch {
            self.front = None;
            return false;
        }
        // The person is about to change windows. Typing alone does not do that.
        if switch_key_down() || crate::input::person_switches() != self.switches {
            self.front = None;
            *kept = None;
            return false;
        }
        let now = std::time::Instant::now();
        let same_app = is_of(&self.apps, front);
        // A window that the person opens with Ctrl+N comes when the keys are up again.
        let shortcut = same_app && (is_down(VK_CONTROL) || crate::input::person_used_ctrl(std::time::Duration::from_secs(1)));
        let app_did = |hwnd: u64| !belongs_to(hwnd, front) && !shortcut;
        let open = windows_of(&self.apps);
        if self.open.iter().any(|hwnd| !open.contains(hwnd)) {
            self.stirred = Some(now);
        }
        let mut found = false;
        for hwnd in open.iter().filter(|hwnd| !self.open.contains(hwnd) && app_did(**hwnd)) {
            lift(front);
            put_behind(*hwnd, front);
            found = true;
        }
        self.open = open;
        let Some(current) = front_app_window().filter(|current| *current != front) else { return found };
        if is_of(&self.apps, current) && app_did(current) {
            self.stirred = Some(now);
        } else if self.stirred.is_none_or(|at| now - at > std::time::Duration::from_millis(100)) {
            self.front = Some(current);
            *kept = Some(Kept { front: current, apps: self.apps.clone(), since: now, switches: self.switches });
            return found;
        }
        // The person closed the window, and Windows chose the next one.
        if !is_shown(front) {
            self.front = None;
            *kept = None;
            return found;
        }
        let _ = crate::input::bring_forward(front);
        for hwnd in self.open.iter().filter(|hwnd| !is_topmost(**hwnd) && !belongs_to(**hwnd, front)) {
            put_behind(*hwnd, front);
        }
        true
    }
}

#[cfg(windows)]
fn is_of(apps: &[App], hwnd: u64) -> bool {
    let pid = pid_of(hwnd);
    apps.iter().any(|app| app.pid == pid)
}

#[cfg(windows)]
fn is_topmost(hwnd: u64) -> bool {
    use windows::Win32::{Foundation::HWND, UI::WindowsAndMessaging::{GWL_EXSTYLE, GetWindowLongW, WS_EX_TOPMOST}};
    let style = unsafe { GetWindowLongW(HWND(hwnd as usize as *mut _), GWL_EXSTYLE) } as u32;
    style & WS_EX_TOPMOST.0 != 0
}

/// Put the window in front above what opened over it, without activating anything.
#[cfg(windows)]
fn lift(front: u64) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{HWND_TOP, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos};
    let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_ASYNCWINDOWPOS;
    let _ = unsafe { SetWindowPos(HWND(front as usize as *mut _), Some(HWND_TOP), 0, 0, 0, 0, flags) };
}

/// Put `hwnd` right behind `front` without activating anything.
pub fn put_behind(hwnd: u64, front: u64) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{HWND_NOTOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos};
        let window = |h: u64| HWND(h as usize as *mut _);
        // Right behind a window that stays on top of all others, it would stay on top as well.
        let after = if is_topmost(front) { HWND_NOTOPMOST } else { window(front) };
        let _ = unsafe { SetWindowPos(window(hwnd), Some(after), 0, 0, 0, 0, SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE) };
    }
    #[cfg(not(windows))]
    let _ = (hwnd, front);
}

/// Enumerate visible top-level windows with visible DWM bounds, hung-window state, and toolkit routing.
pub fn enumerate_windows(include_minimized: bool) -> Result<Vec<WindowInfo>, String> {
    #[cfg(windows)]
    {
        use winhand_proto::bad_uia::classify_window;
        use winhand_proto::geometry::Rect;
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use windows::Win32::Foundation::{HWND, LPARAM, RECT};
        use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GWL_EXSTYLE, GetClassNameW, GetForegroundWindow, GetWindowLongW,
            GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
            IsHungAppWindow, IsIconic, IsWindowVisible,
        };
        use windows::core::BOOL;

        struct State {
            include_minimized: bool,
            foreground: HWND,
            out: Vec<WindowInfo>,
        }

        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let state = unsafe { &mut *(lparam.0 as *mut State) };
            if !unsafe { IsWindowVisible(hwnd).as_bool() } {
                return BOOL(1);
            }
            let is_minimized = unsafe { IsIconic(hwnd).as_bool() };
            if is_minimized && !state.include_minimized {
                return BOOL(1);
            }
            let title_len = unsafe { GetWindowTextLengthW(hwnd) }.max(0);
            if title_len == 0 && !is_untitled_dialog(hwnd) {
                return BOOL(1);
            }
            let mut title_buf = vec![0u16; (title_len as usize) + 1];
            let read_len = unsafe { GetWindowTextW(hwnd, &mut title_buf) } as usize;
            let mut title = OsString::from_wide(&title_buf[..read_len])
                .to_string_lossy()
                .into_owned();

            let mut class_buf = [0u16; 256];
            let class_len = unsafe { GetClassNameW(hwnd, &mut class_buf) } as usize;
            let class_name = OsString::from_wide(&class_buf[..class_len])
                .to_string_lossy()
                .into_owned();
            // GTK names its menus and drop-downs after the program, which would pass for its main window.
            if class_name == "gdkWindowTemp" {
                title.clear();
            }

            let mut raw_rc = RECT::default();
            let _ = unsafe { GetWindowRect(hwnd, &mut raw_rc) };
            let rect = Rect::from_ltrb(raw_rc.left, raw_rc.top, raw_rc.right, raw_rc.bottom);

            let mut vis_rc = raw_rc;
            let _ = unsafe {
                DwmGetWindowAttribute(
                    hwnd,
                    DWMWA_EXTENDED_FRAME_BOUNDS,
                    (&mut vis_rc as *mut RECT).cast(),
                    std::mem::size_of::<RECT>() as u32,
                )
            };
            let visible_rect =
                Rect::from_ltrb(vis_rc.left, vis_rc.top, vis_rc.right, vis_rc.bottom);

            let mut pid = 0u32;
            unsafe {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
            }
            let process_name = process_basename(pid);
            let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
            let is_hung = unsafe { IsHungAppWindow(hwnd).as_bool() };
            let (strategy, toolkit) = classify_window(&class_name, None, &process_name, ex_style);

            state.out.push(WindowInfo {
                hwnd: hwnd.0 as usize as u64,
                pid,
                process_name,
                class_name,
                title,
                rect,
                visible_rect,
                is_minimized,
                is_foreground: hwnd == state.foreground,
                is_hung,
                strategy,
                toolkit,
            });
            BOOL(1)
        }

        let mut state = State {
            include_minimized,
            foreground: unsafe { GetForegroundWindow() },
            out: Vec::new(),
        };
        let ok = unsafe {
            EnumWindows(Some(callback), LPARAM((&mut state as *mut State) as isize)).is_ok()
        };
        if !ok {
            return Err("EnumWindows failed".into());
        }
        Ok(state.out)
    }

    #[cfg(not(windows))]
    {
        let _ = include_minimized;
        Err("enumerate_windows is only supported on Windows".into())
    }
}

/// Check if a specific window handle is currently hung (`IsHungAppWindow`).
#[must_use]
pub fn is_window_hung(hwnd: u64) -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::IsHungAppWindow;
        unsafe { IsHungAppWindow(HWND(hwnd as usize as *mut _)).as_bool() }
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
        false
    }
}
