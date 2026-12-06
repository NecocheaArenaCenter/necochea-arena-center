//go:build windows

package platform

import (
	"errors"
	"fmt"
	"log/slog"
	"runtime"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

const (
	overlayClassName = "NACAgentOverlayWindow"

	wsPopup         = 0x80000000
	wsExTopmost     = 0x00000008
	wsExTransparent = 0x00000020
	wsExToolWindow  = 0x00000080
	wsExNoActivate  = 0x08000000

	csVRedraw = 0x0001
	csHRedraw = 0x0002

	wmDestroy    = 0x0002
	wmPaint      = 0x000F
	wmClose      = 0x0010
	wmEraseBkgnd = 0x0014
	wmTimer      = 0x0113
	wmAppCommand = 0x8000

	swHide           = 0
	swShowNoActivate = 4

	swpNoActivate   = 0x0010
	swpShowWindow   = 0x0040
	swpFrameChanged = 0x0020
	swpNoZOrder     = 0x0004
	swpNoSize       = 0x0001
	swpNoMove       = 0x0002

	// GWLP_EXSTYLE is -20. Express it as a sign-extended uintptr instead of a
	// 32-bit unsigned literal so the signed int index is explicit on amd64.
	gwlExStyle = ^uintptr(0) - 19

	hwndTopmost = ^uintptr(0)

	smCXScreen = 0
	smCYScreen = 1

	idcArrow = 32512

	dtCenter    = 0x0001
	dtWordBreak = 0x0010
	dtCalcRect  = 0x0400
	dtNoPrefix  = 0x0800

	transparentBk    = 1
	defaultCharset   = 1
	cleartypeQuality = 5
	fwSemibold       = 600

	timerWatchdog = 1
	timerWarning  = 2
)

var (
	user32   = windows.NewLazyDLL("user32.dll")
	gdi32    = windows.NewLazyDLL("gdi32.dll")
	kernel32 = windows.NewLazyDLL("kernel32.dll")

	pRegisterClassExW = user32.NewProc("RegisterClassExW")
	pCreateWindowExW  = user32.NewProc("CreateWindowExW")
	pDefWindowProcW   = user32.NewProc("DefWindowProcW")
	pGetMessageW      = user32.NewProc("GetMessageW")
	pTranslateMessage = user32.NewProc("TranslateMessage")
	pDispatchMessage  = user32.NewProc("DispatchMessageW")
	pPostQuitMessage  = user32.NewProc("PostQuitMessage")
	pPostMessageW     = user32.NewProc("PostMessageW")
	pShowWindow       = user32.NewProc("ShowWindow")
	pSetWindowPos     = user32.NewProc("SetWindowPos")
	pGetWindowLongPtr = user32.NewProc("GetWindowLongPtrW")
	pSetWindowLongPtr = user32.NewProc("SetWindowLongPtrW")
	pInvalidateRect   = user32.NewProc("InvalidateRect")
	pUpdateWindow     = user32.NewProc("UpdateWindow")
	pBeginPaint       = user32.NewProc("BeginPaint")
	pEndPaint         = user32.NewProc("EndPaint")
	pGetClientRect    = user32.NewProc("GetClientRect")
	pDrawTextW        = user32.NewProc("DrawTextW")
	pFillRect         = user32.NewProc("FillRect")
	pSetTimer         = user32.NewProc("SetTimer")
	pKillTimer        = user32.NewProc("KillTimer")
	pGetSystemMetrics = user32.NewProc("GetSystemMetrics")
	pBlockInput       = user32.NewProc("BlockInput")
	pLoadCursorW      = user32.NewProc("LoadCursorW")

	pCreateSolidBrush = gdi32.NewProc("CreateSolidBrush")
	pDeleteObject     = gdi32.NewProc("DeleteObject")
	pSetBkMode        = gdi32.NewProc("SetBkMode")
	pSetTextColor     = gdi32.NewProc("SetTextColor")
	pSelectObject     = gdi32.NewProc("SelectObject")
	pCreateFontW      = gdi32.NewProc("CreateFontW")

	pGetModuleHandleW = kernel32.NewProc("GetModuleHandleW")
)

type wndClassExW struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   windows.Handle
	Icon       windows.Handle
	Cursor     windows.Handle
	Background windows.Handle
	MenuName   *uint16
	ClassName  *uint16
	IconSm     windows.Handle
}

type pointW struct {
	X int32
	Y int32
}

type msgW struct {
	Hwnd     windows.Handle
	Message  uint32
	WParam   uintptr
	LParam   uintptr
	Time     uint32
	Pt       pointW
	LPrivate uint32
}

type rectW struct {
	Left   int32
	Top    int32
	Right  int32
	Bottom int32
}

type paintStructW struct {
	Hdc         windows.Handle
	FErase      int32
	RcPaint     rectW
	FRestore    int32
	FIncUpdate  int32
	RgbReserved [32]byte
}

type overlayRequestKind int

const (
	requestLock overlayRequestKind = iota
	requestWarning
	requestHide
)

type overlayRequest struct {
	kind    overlayRequestKind
	text    string
	seconds int
	done    chan error
}

// Overlay owns a dedicated Win32 window thread that paints the lock and
// warning surfaces and reasserts BlockInput while locked.
type Overlay struct {
	ready     chan struct{}
	readyOnce sync.Once
	initErr   error
	hwnd      windows.Handle
	reqs      chan overlayRequest
	logger    *slog.Logger

	mu          sync.RWMutex
	state       string
	locked      bool
	warning     bool
	warningText string
	blocked     bool // overlay thread only

	brushBlack windows.Handle
	brushDark  windows.Handle
	fontLock   windows.Handle
	fontWarn   windows.Handle
}

// NewOverlay starts the overlay thread. The window stays hidden until a
// command shows it.
func NewOverlay(logger *slog.Logger) *Overlay {
	o := &Overlay{
		ready:  make(chan struct{}),
		reqs:   make(chan overlayRequest, 16),
		state:  protocol.StateIdle,
		logger: logger,
	}
	go o.thread()
	return o
}

// ShowLock displays the opaque lock surface, blocks input and starts the 2s
// watchdog on the overlay thread.
func (o *Overlay) ShowLock() error {
	return o.call(requestLock, "", 0)
}

// ShowWarning displays a non-blocking warning that dismisses itself.
func (o *Overlay) ShowWarning(text string, seconds int) error {
	return o.call(requestWarning, text, seconds)
}

// Hide removes the overlay and releases BlockInput.
func (o *Overlay) Hide() error {
	return o.call(requestHide, "", 0)
}

// Snapshot returns the current overlay state for the heartbeat.
func (o *Overlay) Snapshot() protocol.OverlaySnapshot {
	o.mu.RLock()
	defer o.mu.RUnlock()
	state := o.state
	if state == "" {
		state = protocol.StateIdle
	}
	return protocol.OverlaySnapshot{State: state, Locked: o.locked}
}

// MarkRebooting reports the rebooting state until the machine goes down.
func (o *Overlay) MarkRebooting() {
	o.mu.Lock()
	o.state = protocol.StateRebooting
	o.mu.Unlock()
}

func (o *Overlay) call(kind overlayRequestKind, text string, seconds int) error {
	select {
	case <-o.ready:
	case <-time.After(overlayCallTimeout):
		return errors.New("overlay did not initialize in time")
	}
	if o.initErr != nil {
		return o.initErr
	}
	req := overlayRequest{
		kind:    kind,
		text:    text,
		seconds: seconds,
		done:    make(chan error, 1),
	}
	select {
	case o.reqs <- req:
	case <-time.After(overlayCallTimeout):
		return errors.New("overlay command queue is full")
	}
	if ret, _, err := pPostMessageW.Call(uintptr(o.hwnd), wmAppCommand, 0, 0); ret == 0 {
		return fmt.Errorf("PostMessageW: %w", err)
	}
	select {
	case err := <-req.done:
		return err
	case <-time.After(overlayCallTimeout):
		return errors.New("overlay command timed out")
	}
}

func (o *Overlay) thread() {
	runtime.LockOSThread()

	defer func() {
		if o.blocked {
			_, _ = o.blockInput(false)
			o.blocked = false
		}
		if r := recover(); r != nil {
			if o.logger != nil {
				o.logger.Error("overlay thread panic", "error", r)
			}
			if o.initErr == nil {
				o.initErr = fmt.Errorf("overlay panic: %v", r)
			}
		}
		o.readyOnce.Do(func() { close(o.ready) })
	}()

	if err := o.init(); err != nil {
		o.initErr = err
		return
	}
	o.readyOnce.Do(func() { close(o.ready) })
	o.messageLoop()
}

func (o *Overlay) init() error {
	instance, _, _ := pGetModuleHandleW.Call(0)
	if instance == 0 {
		return errors.New("GetModuleHandleW returned NULL")
	}

	className, err := windows.UTF16PtrFromString(overlayClassName)
	if err != nil {
		return fmt.Errorf("class name: %w", err)
	}
	empty, err := windows.UTF16PtrFromString("")
	if err != nil {
		return fmt.Errorf("window title: %w", err)
	}
	cursor, _, _ := pLoadCursorW.Call(0, uintptr(idcArrow))

	o.brushBlack = createSolidBrush(0x00000000) // COLORREF black
	o.brushDark = createSolidBrush(0x00181210)
	o.fontLock = createFont(-64, fwSemibold)
	o.fontWarn = createFont(-44, fwSemibold)

	class := wndClassExW{
		Style:      csHRedraw | csVRedraw,
		WndProc:    windows.NewCallback(o.wndProc),
		Instance:   windows.Handle(instance),
		Cursor:     windows.Handle(cursor),
		Background: o.brushBlack,
		ClassName:  className,
	}
	class.Size = uint32(unsafe.Sizeof(class))
	if ret, _, callErr := pRegisterClassExW.Call(uintptr(unsafe.Pointer(&class))); ret == 0 {
		return fmt.Errorf("RegisterClassExW: %w", callErr)
	}

	width := getSystemMetric(smCXScreen)
	height := getSystemMetric(smCYScreen)
	exStyle := uint32(wsExTopmost | wsExTransparent | wsExToolWindow | wsExNoActivate)
	hwnd, _, callErr := pCreateWindowExW.Call(
		uintptr(exStyle),
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(empty)),
		uintptr(wsPopup),
		0, 0, uintptr(width), uintptr(height),
		0, 0, instance, 0,
	)
	if hwnd == 0 {
		return fmt.Errorf("CreateWindowExW: %w", callErr)
	}
	o.hwnd = windows.Handle(hwnd)

	o.mu.Lock()
	o.state = protocol.StateIdle
	o.locked = false
	o.warning = false
	o.mu.Unlock()
	return nil
}

func (o *Overlay) messageLoop() {
	var msg msgW
	for {
		ret, _, err := pGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		switch int32(ret) {
		case -1:
			if o.logger != nil {
				o.logger.Error("GetMessageW failed", "error", err)
			}
			o.releaseInput()
			return
		case 0:
			o.releaseInput()
			return
		default:
			pTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
			pDispatchMessage.Call(uintptr(unsafe.Pointer(&msg)))
		}
	}
}

func (o *Overlay) wndProc(hwnd windows.Handle, msg uint32, wParam, lParam uintptr) uintptr {
	switch msg {
	case wmClose:
		// Ignore Alt+F4 and any external close request. Hide is the only exit.
		return 0
	case wmDestroy:
		pPostQuitMessage.Call(0)
		return 0
	case wmEraseBkgnd:
		return 1
	case wmPaint:
		o.paint(hwnd)
		return 0
	case wmTimer:
		o.onTimer(uintptr(wParam))
		return 0
	case wmAppCommand:
		o.drainRequests()
		return 0
	default:
		ret, _, _ := pDefWindowProcW.Call(uintptr(hwnd), uintptr(msg), wParam, lParam)
		return ret
	}
}

func (o *Overlay) drainRequests() {
	for {
		select {
		case req := <-o.reqs:
			req.done <- o.execute(req)
		default:
			return
		}
	}
}

func (o *Overlay) execute(req overlayRequest) error {
	switch req.kind {
	case requestLock:
		return o.showLock()
	case requestWarning:
		return o.showWarning(req.text, req.seconds)
	case requestHide:
		return o.hide()
	default:
		return fmt.Errorf("unknown overlay request %d", req.kind)
	}
}

func (o *Overlay) showLock() error {
	o.mu.Lock()
	o.state = protocol.StateLocked
	o.locked = true
	o.warning = false
	o.warningText = ""
	o.mu.Unlock()

	pKillTimer.Call(uintptr(o.hwnd), timerWarning)
	o.setClickThrough(false)
	var blockErr error
	if !o.blocked {
		if ok, err := o.blockInput(true); ok {
			o.blocked = true
		} else {
			blockErr = fmt.Errorf("BlockInput(true): %w", err)
			if o.logger != nil {
				o.logger.Warn("BlockInput(true) failed", "error", err)
			}
		}
	} else {
		// Already blocked: a zero return is expected and means "already blocked".
		_, _ = o.blockInput(true)
	}
	o.showFullscreen()
	pSetTimer.Call(uintptr(o.hwnd), timerWatchdog, uintptr(watchdogInterval/time.Millisecond), 0)
	o.redraw()
	return blockErr
}

func (o *Overlay) showWarning(text string, seconds int) error {
	if seconds < 1 {
		seconds = 1
	}
	if seconds > protocol.MaxWarningSeconds {
		seconds = protocol.MaxWarningSeconds
	}

	o.mu.Lock()
	o.state = protocol.StateWarning
	o.warning = true
	o.warningText = text
	locked := o.locked
	o.mu.Unlock()

	if !locked {
		o.setClickThrough(true)
	}
	o.showFullscreen()
	pSetTimer.Call(uintptr(o.hwnd), timerWarning, uintptr(seconds*1000), 0)
	// BlockInput is intentionally untouched: the watchdog keeps it on when locked.
	o.redraw()
	return nil
}

func (o *Overlay) hide() error {
	pKillTimer.Call(uintptr(o.hwnd), timerWatchdog)
	pKillTimer.Call(uintptr(o.hwnd), timerWarning)
	pShowWindow.Call(uintptr(o.hwnd), swHide)
	o.releaseInput()

	o.mu.Lock()
	o.state = protocol.StateIdle
	o.locked = false
	o.warning = false
	o.warningText = ""
	o.mu.Unlock()
	return nil
}

func (o *Overlay) onTimer(id uintptr) {
	switch id {
	case timerWatchdog:
		o.reassertLock()
	case timerWarning:
		o.expireWarning()
	}
}

func (o *Overlay) reassertLock() {
	o.mu.RLock()
	locked := o.locked
	o.mu.RUnlock()
	if !locked {
		return
	}
	if o.blocked {
		// A zero return here is expected: input is already blocked by us.
		_, _ = o.blockInput(true)
	} else if ok, err := o.blockInput(true); ok {
		o.blocked = true
	} else if o.logger != nil {
		o.logger.Warn("watchdog BlockInput failed", "error", err)
	}
	o.showFullscreen()
}

func (o *Overlay) expireWarning() {
	pKillTimer.Call(uintptr(o.hwnd), timerWarning)

	o.mu.Lock()
	o.warning = false
	o.warningText = ""
	locked := o.locked
	switch {
	case o.state == protocol.StateRebooting:
		// Keep the rebooting state until the machine goes down.
	case locked:
		o.state = protocol.StateLocked
	default:
		o.state = protocol.StateIdle
	}
	o.mu.Unlock()

	if locked || o.Snapshot().State == protocol.StateRebooting {
		o.redraw()
		return
	}
	pShowWindow.Call(uintptr(o.hwnd), swHide)
}

func (o *Overlay) showFullscreen() {
	width := getSystemMetric(smCXScreen)
	height := getSystemMetric(smCYScreen)
	if width <= 0 || height <= 0 {
		return
	}
	pShowWindow.Call(uintptr(o.hwnd), swShowNoActivate)
	pSetWindowPos.Call(
		uintptr(o.hwnd),
		hwndTopmost,
		0, 0,
		uintptr(width), uintptr(height),
		swpNoActivate|swpShowWindow,
	)
}

func (o *Overlay) setClickThrough(enabled bool) {
	style, _, _ := pGetWindowLongPtr.Call(uintptr(o.hwnd), gwlExStyle)
	if enabled {
		style |= wsExTransparent
	} else {
		style &^= wsExTransparent
	}
	pSetWindowLongPtr.Call(uintptr(o.hwnd), gwlExStyle, style)
	pSetWindowPos.Call(
		uintptr(o.hwnd),
		0, 0, 0, 0, 0,
		swpNoMove|swpNoSize|swpNoZOrder|swpNoActivate|swpFrameChanged,
	)
}

func (o *Overlay) redraw() {
	pInvalidateRect.Call(uintptr(o.hwnd), 0, 0)
	pUpdateWindow.Call(uintptr(o.hwnd))
}

func (o *Overlay) paint(hwnd windows.Handle) {
	var ps paintStructW
	hdc, _, _ := pBeginPaint.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&ps)))
	if hdc == 0 {
		return
	}
	defer pEndPaint.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&ps)))

	var client rectW
	if ret, _, _ := pGetClientRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&client))); ret == 0 {
		return
	}

	o.mu.RLock()
	state := o.state
	text := o.warningText
	o.mu.RUnlock()

	brush := o.brushBlack
	font := o.fontLock
	switch state {
	case protocol.StateWarning:
		brush = o.brushDark
		font = o.fontWarn
		text = o.warningText
	case protocol.StateLocked, protocol.StateRebooting:
		text = LockText
	default:
		text = ""
	}

	pFillRect.Call(hdc, uintptr(unsafe.Pointer(&client)), uintptr(brush))
	if text == "" {
		return
	}

	pSelectObject.Call(hdc, uintptr(font))
	pSetBkMode.Call(hdc, transparentBk)
	pSetTextColor.Call(hdc, 0x00FFFFFF) // COLORREF white

	width := client.Right - client.Left
	height := client.Bottom - client.Top
	if width <= 0 || height <= 0 {
		return
	}
	insetX := width / 10
	insetY := height / 10
	area := rectW{
		Left:   client.Left + insetX,
		Top:    client.Top + insetY,
		Right:  client.Right - insetX,
		Bottom: client.Bottom - insetY,
	}
	drawCentered(hdc, text, area)
}

func drawCentered(hdc uintptr, text string, area rectW) {
	ptr, err := windows.UTF16PtrFromString(text)
	if err != nil {
		return
	}
	flags := uint32(dtCenter | dtWordBreak | dtNoPrefix)

	measure := area
	pDrawTextW.Call(
		hdc,
		uintptr(unsafe.Pointer(ptr)),
		^uintptr(0),
		uintptr(unsafe.Pointer(&measure)),
		uintptr(flags|dtCalcRect),
	)
	textHeight := measure.Bottom - measure.Top
	if textHeight <= 0 {
		return
	}
	top := area.Top + (area.Bottom-area.Top-textHeight)/2
	drawArea := area
	drawArea.Top = top
	drawArea.Bottom = top + textHeight

	pDrawTextW.Call(
		hdc,
		uintptr(unsafe.Pointer(ptr)),
		^uintptr(0),
		uintptr(unsafe.Pointer(&drawArea)),
		uintptr(flags),
	)
}

func (o *Overlay) blockInput(enable bool) (bool, error) {
	var value uintptr
	if enable {
		value = 1
	}
	ret, _, err := pBlockInput.Call(value)
	return ret != 0, err
}

func (o *Overlay) releaseInput() {
	if !o.blocked {
		return
	}
	if ok, err := o.blockInput(false); !ok && o.logger != nil {
		o.logger.Warn("BlockInput(false) failed", "error", err)
	}
	o.blocked = false
}

func createSolidBrush(color uintptr) windows.Handle {
	ret, _, _ := pCreateSolidBrush.Call(color)
	return windows.Handle(ret)
}

func createFont(height int32, weight int32) windows.Handle {
	face, err := windows.UTF16PtrFromString("Segoe UI")
	if err != nil {
		return 0
	}
	ret, _, _ := pCreateFontW.Call(
		uintptr(uint32(height)),
		0,
		0,
		0,
		uintptr(uint32(weight)),
		0,
		0,
		0,
		defaultCharset,
		0,
		0,
		cleartypeQuality,
		0,
		uintptr(unsafe.Pointer(face)),
	)
	return windows.Handle(ret)
}

func getSystemMetric(index int32) int32 {
	ret, _, _ := pGetSystemMetrics.Call(uintptr(uint32(index)))
	return int32(ret)
}
