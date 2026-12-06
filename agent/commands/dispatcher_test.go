package commands

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/NecocheaArenaCenter/necochea-arena-center/agent/protocol"
)

type fakeOverlay struct {
	mu             sync.Mutex
	state          string
	locked         bool
	showLockCalls  int
	hideCalls      int
	warningCalls   int
	warningText    string
	warningSeconds int
	rebooting      bool
	lockErr        error
	warningErr     error
	hideErr        error
}

func (f *fakeOverlay) ShowLock() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.showLockCalls++
	f.state = protocol.StateLocked
	f.locked = true
	return f.lockErr
}

func (f *fakeOverlay) ShowWarning(text string, seconds int) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.warningCalls++
	f.warningText = text
	f.warningSeconds = seconds
	f.state = protocol.StateWarning
	return f.warningErr
}

func (f *fakeOverlay) Hide() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.hideCalls++
	f.state = protocol.StateIdle
	f.locked = false
	return f.hideErr
}

func (f *fakeOverlay) Snapshot() protocol.OverlaySnapshot {
	f.mu.Lock()
	defer f.mu.Unlock()
	state := f.state
	if state == "" {
		state = protocol.StateIdle
	}
	return protocol.OverlaySnapshot{State: state, Locked: f.locked}
}

func (f *fakeOverlay) MarkRebooting() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rebooting = true
	f.state = protocol.StateRebooting
}

type fakeSystem struct {
	mu     sync.Mutex
	calls  int
	err    error
	events chan string
}

func (f *fakeSystem) Reboot() error {
	f.mu.Lock()
	f.calls++
	f.mu.Unlock()
	if f.events != nil {
		f.events <- "reboot"
	}
	return f.err
}

type ackRecorder struct {
	mu     sync.Mutex
	ids    []string
	acks   []protocol.AckRequest
	err    error
	events chan string
}

func (r *ackRecorder) ack(_ context.Context, ack protocol.AckRequest) error {
	r.mu.Lock()
	r.acks = append(r.acks, ack)
	r.mu.Unlock()
	if r.events != nil {
		r.events <- "ack:" + ack.Status
	}
	return r.err
}

func (r *ackRecorder) record(commandID string) AckFunc {
	return func(ctx context.Context, ack protocol.AckRequest) error {
		r.mu.Lock()
		r.ids = append(r.ids, commandID)
		r.mu.Unlock()
		return r.ack(ctx, ack)
	}
}

func (r *ackRecorder) last(t *testing.T) protocol.AckRequest {
	t.Helper()
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.acks) == 0 {
		t.Fatal("no acks recorded")
	}
	return r.acks[len(r.acks)-1]
}

func (r *ackRecorder) count() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.acks)
}

type fixedClock struct{ now time.Time }

func (c fixedClock) Now() time.Time { return c.now }

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func newTestDispatcher(overlay Overlay, system System) *Dispatcher {
	return New("DarioPC", overlay, system, fixedClock{now: time.Date(2026, 12, 6, 18, 0, 0, 0, time.UTC)}, discardLogger())
}

func cmd(id, typ string) protocol.Command {
	return protocol.Command{CommandID: id, Type: typ}
}

func warningCmd(id, text string, seconds int) protocol.Command {
	payload, _ := json.Marshal(protocol.WarningPayload{Text: text, Seconds: seconds})
	return protocol.Command{CommandID: id, Type: protocol.CommandWarning, Payload: payload}
}

func TestStatus(t *testing.T) {
	overlay := &fakeOverlay{state: protocol.StateLocked, locked: true}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	if err := d.Handle(context.Background(), cmd("cmd_status", protocol.CommandStatus), rec.record("cmd_status")); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	got := rec.last(t)
	if got.Status != protocol.AckAcked {
		t.Errorf("status = %q", got.Status)
	}
	if got.Detail != "estado=locked bloqueado=true" {
		t.Errorf("detail = %q", got.Detail)
	}
	if got.AgentID != "DarioPC" {
		t.Errorf("agent_id = %q", got.AgentID)
	}
}

func TestLockUnlock(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	if err := d.Handle(context.Background(), cmd("cmd_lock", protocol.CommandLock), rec.record("cmd_lock")); err != nil {
		t.Fatalf("lock: %v", err)
	}
	if got := rec.last(t); got.Status != protocol.AckAcked || got.Detail != "estación bloqueada" {
		t.Errorf("lock ack = %+v", got)
	}
	if overlay.showLockCalls != 1 || !overlay.locked {
		t.Errorf("overlay after lock = %+v", overlay)
	}

	if err := d.Handle(context.Background(), cmd("cmd_unlock", protocol.CommandUnlock), rec.record("cmd_unlock")); err != nil {
		t.Fatalf("unlock: %v", err)
	}
	if got := rec.last(t); got.Status != protocol.AckAcked || got.Detail != "estación desbloqueada" {
		t.Errorf("unlock ack = %+v", got)
	}
	if overlay.hideCalls != 1 || overlay.locked {
		t.Errorf("overlay after unlock = %+v", overlay)
	}
}

func TestLockIdempotent(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	for i := 0; i < 2; i++ {
		id := fmt.Sprintf("cmd_lock_%d", i)
		if err := d.Handle(context.Background(), cmd(id, protocol.CommandLock), rec.record(id)); err != nil {
			t.Fatalf("lock %d: %v", i, err)
		}
		if got := rec.last(t); got.Status != protocol.AckAcked || got.Detail != "estación bloqueada" {
			t.Errorf("lock %d ack = %+v", i, got)
		}
	}
	if overlay.showLockCalls != 2 || !overlay.locked {
		t.Errorf("overlay = %+v", overlay)
	}
}

func TestWarningForwardsExactPayload(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}
	text := "  Quedan 15 minutos  "

	if err := d.Handle(context.Background(), warningCmd("cmd_warn", text, 15), rec.record("cmd_warn")); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	if overlay.warningCalls != 1 || overlay.warningText != text || overlay.warningSeconds != 15 {
		t.Errorf("overlay warning = calls:%d text:%q seconds:%d", overlay.warningCalls, overlay.warningText, overlay.warningSeconds)
	}
	got := rec.last(t)
	if got.Status != protocol.AckAcked || got.Detail != "aviso mostrado" {
		t.Errorf("ack = %+v", got)
	}
}

func TestWarningInvalidPayload(t *testing.T) {
	tests := []struct {
		name    string
		payload string
	}{
		{name: "missing", payload: ""},
		{name: "malformed", payload: `{"text":`},
		{name: "blank text", payload: `{"text":"   ","seconds":15}`},
		{name: "zero seconds", payload: `{"text":"hola","seconds":0}`},
		{name: "too many seconds", payload: `{"text":"hola","seconds":9999}`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			overlay := &fakeOverlay{}
			d := newTestDispatcher(overlay, &fakeSystem{})
			rec := &ackRecorder{}
			handleErr := d.Handle(context.Background(), protocol.Command{
				CommandID: "cmd_bad_warning",
				Type:      protocol.CommandWarning,
				Payload:   json.RawMessage(tc.payload),
			}, rec.record("cmd_bad_warning"))
			if handleErr != nil {
				t.Fatalf("Handle: %v", handleErr)
			}
			got := rec.last(t)
			if got.Status != protocol.AckFailed {
				t.Errorf("status = %q", got.Status)
			}
			if got.Error != protocol.ErrCodeInvalidPayload {
				t.Errorf("error = %q, want invalid_payload", got.Error)
			}
			if overlay.warningCalls != 0 {
				t.Errorf("warning effect ran %d times", overlay.warningCalls)
			}
		})
	}
}

func TestPing(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	if err := d.Handle(context.Background(), cmd("cmd_ping", protocol.CommandPing), rec.record("cmd_ping")); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	if got := rec.last(t); got.Status != protocol.AckAcked || got.Detail != "pong" {
		t.Errorf("ack = %+v", got)
	}
}

func TestUnsupportedCommand(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	if err := d.Handle(context.Background(), cmd("cmd_unknown", "session_start"), rec.record("cmd_unknown")); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	got := rec.last(t)
	if got.Status != protocol.AckFailed || got.Error != protocol.ErrCodeUnsupportedCommand {
		t.Errorf("ack = %+v", got)
	}
}

func TestRebootSchedulesBeforeAck(t *testing.T) {
	events := make(chan string, 3)
	overlay := &fakeOverlay{}
	system := &fakeSystem{events: events}
	rec := &ackRecorder{events: events}
	d := newTestDispatcher(overlay, system)

	if err := d.Handle(context.Background(), cmd("cmd_reboot", protocol.CommandReboot), rec.record("cmd_reboot")); err != nil {
		t.Fatalf("Handle: %v", err)
	}

	first := <-events
	second := <-events
	if first != "reboot" || second != "ack:acked" {
		t.Fatalf("event order = %q, %q; want schedule then ack", first, second)
	}
	if !overlay.rebooting {
		t.Error("overlay was not marked as rebooting")
	}
	got := rec.last(t)
	if got.Status != protocol.AckAcked || got.Detail != "reinicio programado" {
		t.Errorf("ack = %+v", got)
	}
}

func TestRebootFailureAcksFailed(t *testing.T) {
	overlay := &fakeOverlay{}
	system := &fakeSystem{err: errors.New("access denied")}
	d := newTestDispatcher(overlay, system)
	rec := &ackRecorder{}

	if err := d.Handle(context.Background(), cmd("cmd_reboot_fail", protocol.CommandReboot), rec.record("cmd_reboot_fail")); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	if system.calls != 1 {
		t.Errorf("Reboot called %d times, want 1", system.calls)
	}
	if overlay.rebooting {
		t.Error("overlay marked rebooting after a failed reboot schedule")
	}
	got := rec.last(t)
	if got.Status != protocol.AckFailed || got.Error != protocol.ErrCodeRebootFailed {
		t.Errorf("ack = %+v, want failed/reboot_failed", got)
	}
	if got.Detail == "" {
		t.Error("failed reboot ack has no detail")
	}
}

func TestRebootAckFailureAfterScheduleDoesNotRetry(t *testing.T) {
	overlay := &fakeOverlay{}
	system := &fakeSystem{}
	d := newTestDispatcher(overlay, system)
	rec := &ackRecorder{err: errors.New("network down")}

	err := d.Handle(context.Background(), cmd("cmd_reboot_2", protocol.CommandReboot), rec.record("cmd_reboot_2"))
	if err == nil {
		t.Fatal("Handle = nil, want ack error after scheduling")
	}
	if system.calls != 1 {
		t.Errorf("Reboot called %d times, want 1", system.calls)
	}
	if !overlay.rebooting {
		t.Error("overlay was not marked rebooting after a successful schedule")
	}

	rec.err = nil
	if err := d.Handle(context.Background(), cmd("cmd_reboot_2", protocol.CommandReboot), rec.record("cmd_reboot_2")); err != nil {
		t.Fatalf("replay: %v", err)
	}
	if system.calls != 1 {
		t.Errorf("Reboot retried after ack failure; calls = %d", system.calls)
	}
	if got := rec.last(t); got.Status != protocol.AckAcked {
		t.Errorf("replayed ack = %+v, want acked", got)
	}
}

func TestDedupeReplaysStoredAck(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	first := warningCmd("cmd_same", "Quedan 15 minutos", 15)
	if err := d.Handle(context.Background(), first, rec.record("cmd_same")); err != nil {
		t.Fatalf("first: %v", err)
	}
	second := warningCmd("cmd_same", "texto distinto", 30)
	if err := d.Handle(context.Background(), second, rec.record("cmd_same")); err != nil {
		t.Fatalf("replay: %v", err)
	}

	if overlay.warningCalls != 1 {
		t.Errorf("warning effect ran %d times, want 1", overlay.warningCalls)
	}
	if overlay.warningText != "Quedan 15 minutos" || overlay.warningSeconds != 15 {
		t.Errorf("overlay warning changed on replay: %+v", overlay)
	}
	if rec.count() != 2 {
		t.Fatalf("acks = %d, want 2", rec.count())
	}
	if rec.acks[0] != rec.acks[1] {
		t.Errorf("replayed ack differs: %+v vs %+v", rec.acks[0], rec.acks[1])
	}
}

func TestDedupeKeepsLast100(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{}

	for i := 0; i <= dedupeLimit; i++ {
		id := fmt.Sprintf("cmd_%03d", i)
		if err := d.Handle(context.Background(), cmd(id, protocol.CommandLock), rec.record(id)); err != nil {
			t.Fatalf("Handle %d: %v", i, err)
		}
	}
	callsBefore := overlay.showLockCalls
	if err := d.Handle(context.Background(), cmd("cmd_000", protocol.CommandLock), rec.record("cmd_000")); err != nil {
		t.Fatalf("replay evicted: %v", err)
	}
	if overlay.showLockCalls != callsBefore+1 {
		t.Errorf("evicted command did not run again: calls %d -> %d", callsBefore, overlay.showLockCalls)
	}
}

func TestMissingCommandID(t *testing.T) {
	d := newTestDispatcher(&fakeOverlay{}, &fakeSystem{})
	rec := &ackRecorder{}
	if err := d.Handle(context.Background(), cmd("", protocol.CommandPing), rec.record("")); err == nil {
		t.Fatal("Handle with empty command_id = nil, want error")
	}
}

func TestAckFailureReplaysStoredResult(t *testing.T) {
	overlay := &fakeOverlay{}
	d := newTestDispatcher(overlay, &fakeSystem{})
	rec := &ackRecorder{err: errors.New("offline")}

	first := cmd("cmd_retry", protocol.CommandLock)
	if err := d.Handle(context.Background(), first, rec.record("cmd_retry")); err == nil {
		t.Fatal("Handle = nil, want ack error")
	}
	rec.err = nil
	if err := d.Handle(context.Background(), first, rec.record("cmd_retry")); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if overlay.showLockCalls != 1 {
		t.Errorf("lock ran %d times, want 1 (dedupe survives ack failure)", overlay.showLockCalls)
	}
	if rec.count() != 2 || rec.acks[0] != rec.acks[1] {
		t.Errorf("acks = %+v, want two identical acks", rec.acks)
	}
}
